import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord, WarningRecord, MetricDefinition } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { validateMarkdownTable, validateAssumptionsForBusinessProblem } from "../utils/validators.js";
import { log, warn, debug, logLLMResponse } from "../utils/logger.js";

/**
 * Strategy Node - Identifies value drivers and creates draft assumptions
 */
export function createStrategyNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.3,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Strategy Node: Analyzing fundamentals...");
    
    const errors: ErrorRecord[] = [];
    const warnings: WarningRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are a strategic finance consultant specializing in value driver analysis and financial planning. Your expertise is in identifying the core economic factors that determine business success and defining decision-relevant metrics.

CRITICAL OUTPUT REQUIREMENTS - YOU MUST FOLLOW THESE EXACTLY:

1. You MUST output exactly two Markdown tables in the following format:

TABLE 1 - VALUE DRIVER TABLE:
| Value Driver | Economic Impact | Measurability | Priority |
|-------------|-----------------|---------------|----------|
| [Driver 1]  | [High/Medium/Low] | [High/Medium/Low] | [1-7] |
| [Driver 2]  | [High/Medium/Low] | [High/Medium/Low] | [1-7] |
| [Driver 3]  | [High/Medium/Low] | [High/Medium/Low] | [1-7] |

TABLE 2 - DRAFT ASSUMPTION RANGE TABLE:
| Variable | Unit | Downside | Base Case | Upside | Source/Rationale |
|----------|------|----------|-----------|--------|------------------|
| [Var 1]  | [unit] | [value] | [value] | [value] | [rationale] |
| [Var 2]  | [unit] | [value] | [value] | [value] | [rationale] |
| [Var 3]  | [unit] | [value] | [value] | [value] | [rationale] |

2. REQUIRED METRICS SECTION:
List 4-8 metrics in this format:
- Metric Name: [Name]
  Description: [Description]
  Unit: [Unit]
  Decision Threshold: [Threshold]

STRICT FORMATTING RULES:
- Every table MUST start with a header row using pipe separators: | Column1 | Column2 |
- Every table MUST have a separator row with dashes: |------|------|
- Every table MUST have at least 3 data rows
- Use EXACT column names as shown above
- Do NOT add any text before or after tables - output ONLY the tables
- Do NOT use markdown code blocks (no \`\`\` markers)
- Do NOT add explanations or narrative - ONLY tables

Content Rules:
- Focus on economic drivers that directly affect profitability or cash flow
- **CRITICAL**: If the business problem involves choosing between alternatives (e.g., "acquire vs organic growth"), value drivers MUST distinguish between the alternatives:
  * Include acquisition-specific drivers: integration risk, customer retention post-acquisition, synergy realization, acquisition cost efficiency
  * Include organic-specific drivers: sales capacity scaling, product-led growth conversion, organic churn reduction, organic growth rate
  * Include comparison drivers: speed to market, capital efficiency, execution risk
- Propose wide assumption ranges initially (they will be refined by risk analysis)
- Include only metrics that inform the strategic decision
- Minimum 3 value drivers, minimum 5 assumption variables

If you cannot identify sufficient value drivers or assumptions, state this clearly rather than fabricating data.`);

    const userMessage = new HumanMessage(`Business Problem: ${state.businessProblem}
Strategic Objective: ${state.strategicObjective}
Number of Scenarios to Create: ${state.runMetadata.scenarioCount}

YOU MUST OUTPUT EXACTLY TWO MARKDOWN TABLES:

1. VALUE DRIVER TABLE
Identify 3-7 key economic drivers. Use this EXACT format:
| Value Driver | Economic Impact | Measurability | Priority |
|-------------|-----------------|---------------|----------|
| [Name] | [High/Medium/Low] | [High/Medium/Low] | [Number] |

2. DRAFT ASSUMPTION RANGE TABLE
Propose initial ranges for key variables across ${state.runMetadata.scenarioCount} scenarios. 

CRITICAL: If the business problem involves choosing between alternatives (e.g., "acquire vs organic growth"), you MUST structure assumptions to model BOTH paths:

**Option A (Acquisition Path):**
- Acquisition price (purchase price)
- Integration costs (one-time)
- Integration timeline (months)
- Customer retention risk (churn spike during integration)
- Synergy savings (monthly, post-integration)
- Cross-sell revenue lift (%)
- Integration distraction impact on organic growth (%)

**Option B (Organic Growth Path):**
- Sales capacity expansion (FTE/month)
- Product development costs (monthly)
- Marketing spend (monthly)
- Organic ARR growth rate (%)
- Product-led growth conversion lift (%)
- Churn reduction from product improvements (%)

**Common Variables (Both Paths):**
- Current ARR baseline
- ARR per customer
- Customer acquisition cost (CAC)
- Operating expenses
- Churn rate (base case)

Use this EXACT format:
| Variable | Unit | Downside | Base Case | Upside | Source/Rationale |
|----------|------|----------|-----------|--------|------------------|
| [Name] | [unit] | [value] | [value] | [value] | [text] |

Minimum 8-12 variables required. Clearly label which variables apply to which path (e.g., "Acquisition Price (Option A)" or "Organic Sales Capacity (Option B)").

3. REQUIRED METRICS
List 6-10 metrics that directly measure the strategic objective. 

CRITICAL: You MUST include metrics that match the strategic objective:
- If objective mentions "ARR" or "revenue", include ARR @ Month 24 or similar
- If objective mentions "FCF" or "cash flow", include FCF or Cumulative FCF
- If objective mentions "burn" or "cash burn", include Cumulative Cash Burn
- If objective mentions "churn", include Churn Rate @ Month 24

Format:
- Metric Name: [Name]
  Description: [Description]
  Unit: [Unit]
  Decision Threshold: [Threshold with specific number]

REMEMBER:
- Start each table with | Column1 | Column2 |
- Include separator row: |------|------|
- Output ONLY the tables, no explanations
- Minimum 3 rows of data per table
- Minimum 5 variables in assumption table`);

    let retryCount = 0;
    let valueDriverTable = "";
    let draftAssumptionTable = "";
    let requiredMetrics: MetricDefinition[] = [];
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("strategy", responseText, retryCount + 1);
        debug(`Strategy Node: LLM response length: ${responseText.length} characters`);
        debug(`Strategy Node: LLM response preview: ${responseText.substring(0, 500)}...`);
        
        // Log full response if no tables found
        if (responseText.length > 0) {
          console.log(`[DEBUG] Strategy Node: Full LLM response:\n${responseText}\n---END RESPONSE---`);
        }
        
        // Extract tables
        const tables = extractMarkdownTables(responseText);
        debug(`Strategy Node: Extracted ${tables.length} tables from response`);
        
        if (tables.length === 0) {
          console.log(`[DEBUG] Strategy Node: No tables extracted. Response text:\n${responseText.substring(0, 1000)}`);
        } else {
          tables.forEach((table, idx) => {
            console.log(`[DEBUG] Strategy Node: Table ${idx + 1} headers: ${table.headers.join(", ")}`);
            console.log(`[DEBUG] Strategy Node: Table ${idx + 1} rows: ${table.rows.length}`);
          });
        }
        
        // Find value driver table - try multiple patterns
        let valueDriverTableMatch = tables.find(t => 
          t.headers.some(h => h.toLowerCase().includes("value driver"))
        );
        
        // Fallback: look for table with "driver" or "economic impact"
        if (!valueDriverTableMatch) {
          valueDriverTableMatch = tables.find(t =>
            t.headers.some(h => h.toLowerCase().includes("driver") || h.toLowerCase().includes("economic impact"))
          );
        }
        
        // Fallback: use first table if only one exists
        if (!valueDriverTableMatch && tables.length === 1) {
          valueDriverTableMatch = tables[0];
        }
        
        if (valueDriverTableMatch) {
          valueDriverTable = `| ${valueDriverTableMatch.headers.join(" | ")} |\n|${valueDriverTableMatch.headers.map(() => "---").join("|")}|\n${valueDriverTableMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          debug(`Strategy Node: Found value driver table with ${valueDriverTableMatch.rows.length} rows`);
        } else {
          debug(`Strategy Node: No value driver table found. Available tables: ${tables.map(t => t.headers.join(", ")).join("; ")}`);
        }
        
        // Find draft assumption table - try multiple patterns
        let assumptionTableMatch = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("variable"))
        );
        
        // Fallback: look for table with "downside" or "base case" or "upside"
        if (!assumptionTableMatch) {
          assumptionTableMatch = tables.find(t =>
            t.headers.some(h => 
              h.toLowerCase().includes("downside") || 
              h.toLowerCase().includes("base case") || 
              h.toLowerCase().includes("upside")
            )
          );
        }
        
        // Fallback: use second table if two exist
        if (!assumptionTableMatch && tables.length >= 2) {
          assumptionTableMatch = tables[1];
        }
        
        if (assumptionTableMatch) {
          draftAssumptionTable = `| ${assumptionTableMatch.headers.join(" | ")} |\n|${assumptionTableMatch.headers.map(() => "---").join("|")}|\n${assumptionTableMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          debug(`Strategy Node: Found assumption table with ${assumptionTableMatch.rows.length} rows`);
        } else {
          debug(`Strategy Node: No assumption table found. Available tables: ${tables.map(t => t.headers.join(", ")).join("; ")}`);
        }
        
        // Parse required metrics from text
        const metricsMatch = responseText.match(/REQUIRED METRICS[\s\S]*?(?=\n\n|\n##|$)/i);
        if (metricsMatch) {
          // Try to extract metrics from structured text
          const metricsText = metricsMatch[0];
          
          // Simple parsing - look for metric patterns
          const metricPattern = /(?:-|\d+\.)\s*(.+?):\s*(.+?)(?:\n|$)/g;
          let match;
          while ((match = metricPattern.exec(metricsText)) !== null && requiredMetrics.length < 8) {
            const name = match[1].trim();
            const rest = match[2].trim();
            
            // Try to extract unit and threshold
            const unitMatch = rest.match(/unit[:\s]+([^,]+)/i);
            const thresholdMatch = rest.match(/threshold[:\s]+([^,]+)/i);
            
            requiredMetrics.push({
              metricName: name,
              description: rest,
              unit: unitMatch ? unitMatch[1].trim() : "N/A",
              decisionThreshold: thresholdMatch ? thresholdMatch[1].trim() : "TBD"
            });
          }
        }
        
        // Validate tables
        const valueDriverValidation = validateMarkdownTable(
          valueDriverTable,
          ["Value Driver", "Economic Impact", "Measurability", "Priority"],
          3
        );
        
        const assumptionValidation = validateMarkdownTable(
          draftAssumptionTable,
          ["Variable", "Unit"],
          3
        );
        
        if (!valueDriverValidation.valid) {
          throw new Error(`Value Driver Table validation failed: ${valueDriverValidation.errors.join(", ")}`);
        }
        
        if (!assumptionValidation.valid) {
          throw new Error(`Assumption Table validation failed: ${assumptionValidation.errors.join(", ")}`);
        }
        
        // Validate assumptions address business problem
        const problemValidation = validateAssumptionsForBusinessProblem(
          draftAssumptionTable,
          state.businessProblem
        );
        if (!problemValidation.valid && retryCount < config.maxRetries) {
          throw new Error(`Assumptions don't address business problem: ${problemValidation.errors.join(", ")}`);
        } else if (!problemValidation.valid) {
          warnings.push({
            nodeId: "strategy",
            message: `Assumptions may not fully address business problem: ${problemValidation.errors.join(", ")}`,
            timestamp: new Date().toISOString()
          });
        }
        
        if (requiredMetrics.length < 4) {
          // Try to extract from config if parsing failed
          if (config.requiredMetricsList.length >= 4) {
            requiredMetrics = config.requiredMetricsList.map(name => ({
              metricName: name,
              description: `Standard finance metric: ${name}`,
              unit: name.includes("NPV") || name.includes("ROI") ? "$" : name.includes("IRR") ? "%" : "years",
              decisionThreshold: "TBD"
            }));
          } else {
            throw new Error("Could not extract at least 4 required metrics");
          }
        }
        
        // Success
        log("Strategy Node: Successfully generated value drivers and assumptions");
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "strategy",
            errorType: "fatal",
            message: `Failed after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          warn(`Strategy Node: Retry ${retryCount}/${config.maxRetries} - ${errorMessage}`);
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
    return {
      ...state,
      valueDriverTable,
      draftAssumptionTable,
      requiredMetrics,
      errors: [...state.errors, ...errors],
      warnings: [...state.warnings, ...warnings]
    };
  };
}
