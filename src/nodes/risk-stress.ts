import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord, WarningRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { log, warn, debug, logLLMResponse } from "../utils/logger.js";
import { validateSensitivityVariables } from "../utils/validators.js";

/**
 * Risk Node - Stress Testing Phase
 */
export function createRiskStressNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.3,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Risk Node (Stress Testing): Performing sensitivity analysis...");
    
    const errors: ErrorRecord[] = [];
    const warnings: WarningRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are a risk analyst performing stress-testing and sensitivity analysis on financial models. Your job is to identify which variables truly drive the decision and where the decision breaks down.

CRITICAL OUTPUT REQUIREMENTS - YOU MUST OUTPUT MULTIPLE MARKDOWN TABLES:

1. SENSITIVITY ANALYSIS TABLES (one per key variable) - Use this EXACT format:

**Variable Name: [Variable Name from Assumptions Table]**

| Variable Change (%) | NPV Impact | IRR Impact | Payback Impact | Scenario Viability |
|---------------------|------------|------------|----------------|-------------------|
| [change] | [impact] | [impact] | [impact] | [Yes/No/Marginal] |

CRITICAL REQUIREMENTS - READ CAREFULLY:
- You MUST generate 6-8 SEPARATE tables, each testing a DIFFERENT variable
- **DO NOT create multiple tables for the same variable - each variable gets ONE table only**
- **DO NOT use placeholders like [impact] - calculate actual numeric values**
- **Priority list (test these in order, one table each - generate ALL 6-8 tables):**
  1. Acquisition Price (Option A)
  2. Current ARR Baseline
  3. Integration Costs (Option A)
  4. Organic ARR Growth Rate (Option B)
  5. Churn Rate (Base Case)
  6. Customer Retention Risk (Option A)
  7. ARR per Customer
  8. Customer Acquisition Cost (CAC)
  
**You MUST generate at least 6 complete tables with actual calculated values. Do not stop after 1-2 tables.**
  
- Variable Name MUST match EXACTLY a variable from the Final Assumption Scenario Table
- Include the variable name as a heading using EXACT format: **Variable Name: [exact variable name]**
- Test at least 5 values: -30%, -15%, 0%, +15%, +30% or similar range
- At 0% change, NPV Impact should match the Base NPV from the Metric Comparison Table
- Output format: Start with "**Variable Name: [name]**" then the table, then blank line, then next variable
- Example structure:
  **Variable Name: Acquisition Price (Option A)**
  [table]
  
  **Variable Name: Current ARR Baseline**
  [table]
  
  **Variable Name: Integration Costs (Option A)**
  [table]
  
- DO NOT repeat any variable name - each must be unique

2. DECISION FRAGILITY TABLE - Use this EXACT format:
| Variable | Break-even Point | Downside Tolerance | Upside Leverage | Decision Sensitivity Ranking |
|----------|------------------|-------------------|-----------------|----------------------------|
| [Var] | [point] | [tolerance] | [leverage] | [rank] |

CRITICAL FOR BREAK-EVEN POINTS:
- Break-even Point is the value where NPV = $0 or decision changes
- It should be DIFFERENT from the base assumption value (unless base is exactly at break-even)
- Format: "$23M (+28% from base $18M)" - show actual value AND % change from base
- Do NOT show "0% from base" for all variables - this is statistically impossible
- Calculate actual break-even: "At what value does NPV become zero?"
- Example: If base Acquisition Price = $18M and NPV = $5M, break-even might be $23M (where NPV = $0)

STRICT FORMATTING RULES:
- Every table MUST start with header row using pipe separators
- Every table MUST have separator row with dashes
- Sensitivity tables MUST have at least 5 data rows
- Decision fragility table MUST have at least 4 data rows
- Do NOT add text before/after tables - output ONLY tables
- Do NOT use markdown code blocks (no \`\`\` markers)

Content Rules:
- Test variables within configured ranges
- **CRITICAL**: You MUST calculate actual numeric values for impacts, NOT placeholders like [impact]
- For NPV Impact: Calculate actual dollar change (e.g., "-$5.2M" not "[impact]")
- For IRR Impact: Calculate actual percentage point change (e.g., "-3.5%" not "[impact]")
- For Payback Impact: Calculate actual time change (e.g., "+1.2 years" not "[impact]")
- Identify break-even points and failure thresholds with actual numbers
- Rank variables by decision impact
- Scenario Viability must be Yes/No/Marginal based on actual calculations`);

    const sensitivityRangesText = Object.entries(config.sensitivityRanges)
      .map(([varName, range]) => `- ${varName}: ${range[0]}% to ${range[1]}%`)
      .join("\n");

    const userMessage = new HumanMessage(`LOCKED ASSUMPTIONS:
${state.finalAssumptionScenarioTable}

SCENARIO METRICS:
${state.metricComparisonTable}

STRESS SCENARIOS DEFINED:
${state.stressScenarioDefinitions || "None specified"}

CONFIGURED SENSITIVITY RANGES:
${sensitivityRangesText}

Perform the following analysis:

1. SENSITIVITY ANALYSIS TABLES
You MUST create 6-8 SEPARATE tables, each testing a DIFFERENT variable. DO NOT create multiple tables for the same variable.

**Required variables to test (one table each, in this order):**
1. Acquisition Price (Option A)
2. Current ARR Baseline
3. Integration Costs (Option A)
4. Organic ARR Growth Rate (Option B)
5. Churn Rate (Base Case)
6. Customer Retention Risk (Option A)
7. ARR per Customer
8. Customer Acquisition Cost (CAC)

**Format for EACH variable:**
**Variable Name: [exact variable name from assumptions table]**

| Variable Change (%) | NPV Impact | IRR Impact | Payback Impact | Scenario Viability |

CRITICAL: 
- Generate exactly ONE table per variable from the list above
- Use EXACT variable names from the assumptions table
- Format heading as: **Variable Name: [exact name]**
- Each table must be separated by a blank line
- DO NOT duplicate any variable - each gets only ONE table

Test changes within the configured ranges.

2. DECISION FRAGILITY TABLE
Identify break-even points and rank variables by decision sensitivity for 8-10 key variables.
Format:
| Variable | Break-even Point | Downside Tolerance | Upside Leverage | Decision Sensitivity Ranking |

Requirements:
- Include 8-10 variables (same priority list as sensitivity analysis)
- Focus on decision-changing thresholds, not just metric changes
- Identify variables where small changes flip the decision
- Break-even Point should show actual value and % change from base (e.g., "$18M (-22% from base $23M)")
- Downside Tolerance should be quantitative when possible (e.g., "-4.8% from base")
- Rank by impact on strategic objective

Output all tables in valid Markdown format.`);

    let retryCount = 0;
    const sensitivityTables: string[] = [];
    let decisionFragilityTable = "";
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("risk_stress", responseText, retryCount + 1);
        debug(`Risk Stress Node: LLM response length: ${responseText.length} characters`);
        
        const tables = extractMarkdownTables(responseText);
        debug(`Risk Stress Node: Extracted ${tables.length} tables from response`);
        
        // Extract sensitivity tables (one per variable) and their variable names
        // Look for tables with "Variable Change" in headers
        const sensitivityTableMatches = tables.filter(t =>
          t.headers.some(h => h.toLowerCase().includes("variable change") || h.toLowerCase().includes("change"))
        );
        
        // Extract variable names from raw response - split by variable name patterns first
        const variableSections = responseText.split(/\*\*Variable Name:\s*/i);
        const seenVariables = new Set<string>();
        
        for (let i = 0; i < sensitivityTableMatches.length; i++) {
          const table = sensitivityTableMatches[i];
          const tableMarkdown = `| ${table.headers.join(" | ")} |\n|${table.headers.map(() => "---").join("|")}|\n${table.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          
          // Find variable name - look in the section that contains this table
          let varName = `Variable ${i + 1}`;
          let bestMatch = "";
          
          // Try to find which variable section contains this table
          for (let j = 1; j < variableSections.length; j++) {
            const section = variableSections[j];
            // Extract variable name from section start
            const nameMatch = section.match(/^([^*\n|]+)/);
            if (nameMatch) {
              const candidateName = nameMatch[1].trim();
              // Check if this section contains our table
              if (section.includes(tableMarkdown.split('\n')[0]) || 
                  section.includes(table.headers[0])) {
                // Use this variable name if we haven't seen it yet, or if it's the best match
                if (!seenVariables.has(candidateName) || bestMatch === "") {
                  bestMatch = candidateName;
                  varName = candidateName;
                }
              }
            }
          }
          
          // If we found a variable name, mark it as seen
          if (varName !== `Variable ${i + 1}`) {
            seenVariables.add(varName);
          }
          
          // Fallback: search backwards from table in raw response
          if (varName === `Variable ${i + 1}`) {
            const tableStart = responseText.indexOf(tableMarkdown.split('\n')[0]);
            if (tableStart > 0) {
              const beforeTable = responseText.substring(Math.max(0, tableStart - 500), tableStart);
              const namePatterns = [
                /\*\*Variable Name:\s*([^*]+)\*\*/i,
                /Variable Name:\s*([^\n|]+)/i
              ];
              
              for (const pattern of namePatterns) {
                const matches = beforeTable.matchAll(new RegExp(pattern.source, 'gi'));
                // Get the last match (closest to table)
                let lastMatch = null;
                for (const match of matches) {
                  lastMatch = match;
                }
                if (lastMatch && lastMatch[1] && !seenVariables.has(lastMatch[1].trim())) {
                  varName = lastMatch[1].trim();
                  seenVariables.add(varName);
                  break;
                }
              }
            }
          }
          
          // Store table with its variable name as a heading
          const tableWithHeading = `**Variable Name: ${varName}**\n\n${tableMarkdown}`;
          sensitivityTables.push(tableWithHeading);
        }
        
        // Validate we have different variables (deduplicate if needed)
        const variableNames: string[] = [];
        const uniqueTables: string[] = [];
        const seenVariableNames = new Set<string>();
        
        for (const table of sensitivityTables) {
          const match = table.match(/\*\*Variable Name:\s*([^*]+)\*\*/i);
          const varName = match ? match[1].trim() : '';
          
          if (varName && !seenVariableNames.has(varName)) {
            seenVariableNames.add(varName);
            uniqueTables.push(table);
            variableNames.push(varName);
          } else if (!varName) {
            // Keep tables without variable names (shouldn't happen but handle gracefully)
            uniqueTables.push(table);
          }
          // Skip duplicate variable names
        }
        
        // Replace sensitivity tables with deduplicated version
        sensitivityTables.length = 0;
        sensitivityTables.push(...uniqueTables);
        
        if (seenVariableNames.size < uniqueTables.length && retryCount < config.maxRetries) {
          throw new Error(`Sensitivity tables have duplicate variable names. Found ${seenVariableNames.size} unique variables (${Array.from(seenVariableNames).join(", ")}) but ${uniqueTables.length} tables. Each table must test a DIFFERENT variable. Generate tables for: Acquisition Price, Current ARR Baseline, Integration Costs, Churn Rate, etc.`);
        }
        
        // Find decision fragility table
        const fragilityTable = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("fragility") || h.toLowerCase().includes("sensitivity ranking"))
        );
        
        if (fragilityTable) {
          decisionFragilityTable = `| ${fragilityTable.headers.join(" | ")} |\n|${fragilityTable.headers.map(() => "---").join("|")}|\n${fragilityTable.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
        }
        
        // Validate that sensitivity variables exist in assumptions
        const varValidation = validateSensitivityVariables(
          sensitivityTables,
          state.finalAssumptionScenarioTable
        );
        if (!varValidation.valid && retryCount < config.maxRetries) {
          throw new Error(`Sensitivity variables don't match assumptions: ${varValidation.errors.join(", ")}`);
        } else if (!varValidation.valid) {
          warnings.push({
            nodeId: "risk_stress",
            message: `Sensitivity variables may not match assumptions: ${varValidation.errors.join(", ")}`,
            timestamp: new Date().toISOString()
          });
        }
        
        // Validate minimum requirements - expect 6-8 tables minimum
        if (sensitivityTables.length < 6) {
          if (retryCount < config.maxRetries) {
            throw new Error(`Only found ${sensitivityTables.length} sensitivity tables, need at least 6-8 for comprehensive analysis. You MUST generate tables for: 1) Acquisition Price, 2) Current ARR Baseline, 3) Integration Costs, 4) Organic ARR Growth Rate, 5) Churn Rate, 6) Customer Retention Risk. Generate ALL 6 tables with complete calculated values, not placeholders.`);
          } else {
            warnings.push({
              nodeId: "risk_stress",
              message: `Only ${sensitivityTables.length} sensitivity tables generated (expected 6-8 for comprehensive analysis)`,
              timestamp: new Date().toISOString()
            });
          }
        }
        
        // Check for placeholder values in sensitivity tables
        const hasPlaceholders = sensitivityTables.some(table => 
          table.includes("[impact]") || table.includes("[value]") || table.includes("[calc]")
        );
        if (hasPlaceholders && retryCount < config.maxRetries) {
          throw new Error(`Sensitivity tables contain placeholder values like [impact]. You MUST calculate actual numeric values for all impacts. Calculate NPV, IRR, and Payback changes based on variable changes.`);
        }
        
        // Validate decision fragility has enough rows and break-even points are correct
        if (decisionFragilityTable) {
          const fragilityTableParsed = extractMarkdownTables(decisionFragilityTable)[0];
          if (fragilityTableParsed && fragilityTableParsed.rows.length < 6 && retryCount < config.maxRetries) {
            throw new Error(`Decision fragility table has only ${fragilityTableParsed.rows.length} rows. Expected 6-8 variables for comprehensive analysis.`);
          }
          
          // Validate break-even points are not all "0% from base"
          if (fragilityTableParsed) {
            const breakEvenColIdx = fragilityTableParsed.headers.findIndex(h => 
              h.toLowerCase().includes("break-even")
            );
            if (breakEvenColIdx >= 0) {
              const allZeroPercent = fragilityTableParsed.rows.every(row => {
                const breakEven = row[breakEvenColIdx] || "";
                return breakEven.includes("0% from base") || breakEven.includes("(0%");
              });
              
              if (allZeroPercent && retryCount < config.maxRetries) {
                throw new Error(`All break-even points show "0% from base" which is statistically impossible. Break-even points should be DIFFERENT from base values. Calculate actual break-even values where NPV = $0.`);
              }
            }
          }
        } else {
          if (retryCount < config.maxRetries) {
            throw new Error("Decision fragility table not found");
          } else {
            warnings.push({
              nodeId: "risk_stress",
              message: "Decision fragility table not found",
              timestamp: new Date().toISOString()
            });
          }
        }
        
        log(`Risk Node (Stress Testing): Generated ${sensitivityTables.length} sensitivity tables`);
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "risk_stress",
            errorType: "validation",
            message: `Failed after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          warn(`Risk Node (Stress Testing): Retry ${retryCount}/${config.maxRetries}`);
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
    return {
      ...state,
      sensitivityTables: [...(state.sensitivityTables || []), ...sensitivityTables],
      decisionFragilityTable,
      errors: [...state.errors, ...errors],
      warnings: [...state.warnings, ...warnings]
    };
  };
}
