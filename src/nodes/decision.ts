import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { log, debug, warn, logLLMResponse } from "../utils/logger.js";

/**
 * Decision Node - Synthesizes analysis into recommendation
 */
export function createDecisionNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.2,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Decision Node: Synthesizing recommendation...");
    
    const errors: ErrorRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are a decision analyst synthesizing multi-agent financial analysis into a clear management recommendation. Your role is to compare scenarios, evaluate trade-offs, and produce a single recommended decision.

CRITICAL OUTPUT REQUIREMENTS - YOU MUST OUTPUT EXACTLY TWO MARKDOWN TABLES:

TABLE 1 - SCENARIO DECISION TABLE - Use this EXACT format:

**If business problem involves choosing between alternatives, compare alternatives:**

| Alternative | Scenario | Key Metrics Summary | Threshold Met? | Risk-Adjusted Outcome | Recommendation Weight |
|-------------|----------|---------------------|----------------|----------------------|----------------------|
| Option A: [Name] | Base | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |
| Option A: [Name] | Upside | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |
| Option B: [Name] | Base | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |
| Option B: [Name] | Upside | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |

**If business problem does NOT involve alternatives:**
| Scenario | Key Metrics Summary | Threshold Met? | Risk-Adjusted Outcome | Recommendation Weight |
|----------|---------------------|----------------|----------------------|----------------------|
| Downside | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |
| Base | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |
| Upside | [summary with numbers] | [Yes/No/Partial with numbers] | [outcome] | [High/Medium/Low] |

CRITICAL FOR "Threshold Met?" COLUMN:
- MUST show explicit numbers: "ARR: 45M / 50M target (90%) → No" or "Cumulative Burn: -22M / -25M limit (88% utilized) → Yes"
- Format: "[Metric]: [Actual] / [Threshold] ([%]) → [Yes/No/Partial]"
- Do NOT just say "Yes" or "No" without numbers

TABLE 2 - RECOMMENDATION & CONDITIONS TABLE - Use this EXACT format:

**If business problem involves choosing between alternatives (e.g., "acquire vs organic"):**
| Recommended Alternative | Primary Justification | Required Conditions | Deal-Breakers | Monitoring Metrics |
|------------------------|----------------------|---------------------|---------------|-------------------|
| [MUST be: "Option A: Acquire TaskPilot" OR "Option B: Organic Growth" - explicitly state which option] | [MUST start with: "Option A: Acquire TaskPilot achieves [metric] vs Option B: Organic Growth achieves [metric]. Option A is preferred because [reason]." OR "This analysis models Option A: Acquire TaskPilot. Compared to Option B: Organic Growth, Option A is preferred because [reason]." Include specific numbers comparing both options.] | [measurable conditions] | [specific thresholds] | [2-3 metric names] |

CRITICAL: 
- The "Recommended Alternative" column MUST explicitly state either "Option A: Acquire TaskPilot" or "Option B: Organic Growth"
- Do NOT use "Recommended Scenario" - use "Recommended Alternative" with the option name
- Primary Justification MUST explicitly mention both "Option A: Acquire TaskPilot" and "Option B: Organic Growth" with comparison

**If business problem does NOT involve alternatives:**
| Recommended Scenario | Primary Justification | Required Conditions | Deal-Breakers | Monitoring Metrics |
|---------------------|----------------------|---------------------|---------------|-------------------|
| [ONE scenario name] | [metric-based justification with numbers] | [measurable conditions] | [specific thresholds] | [2-3 metric names] |

CRITICAL: 
- The Recommendation table MUST have EXACTLY ONE ROW
- Do NOT repeat the scenario comparison
- **If comparing alternatives, you MUST explicitly state which option (A or B) is recommended in the "Recommended Alternative" column**
- Primary Justification MUST start with: "Option A: [name] achieves [metric] vs Option B: [name] achieves [metric]. Option A is preferred because..."
- Include specific numbers comparing alternatives (e.g., "Option A achieves $52M ARR vs Option B's $48M ARR; Option A has lower cumulative burn of -$18M vs Option B's -$22M")
- If only one path was modeled, state: "This analysis models Option A: [name]. Compared to Option B, Option A is preferred because..."

STRICT FORMATTING RULES:
- Every table MUST start with header row using pipe separators
- Every table MUST have separator row with dashes
- Scenario Decision table MUST have exactly 3 rows (one per scenario)
- Recommendation table MUST have exactly 1 row - THIS IS CRITICAL
- Do NOT add text before/after tables - output ONLY tables
- Do NOT use markdown code blocks (no \`\`\` markers)
- Do NOT duplicate scenario comparison in recommendation table

Content Rules:
- **CRITICAL**: If Base scenario meets all thresholds, you MUST recommend Base scenario (not Upside)
- Upside scenarios should only be recommended if Base fails thresholds AND you explicitly state why Base is not viable
- Standard finance practice: Recommend realistic case (Base) if it works, not best-case (Upside)
- Base recommendation on metric thresholds and strategic objective
- Primary Justification MUST reference specific metrics with numbers (e.g., "NPV of $1.5M exceeds $1M threshold")
- Required Conditions must be measurable (e.g., "ARR growth ≥ 30% annually")
- Deal-Breakers must be specific thresholds (e.g., "Cumulative burn exceeds -$25M")
- Monitoring Metrics must be from the required metrics list
- Make trade-offs explicit
- Be decisive but honest about limitations
- **NEVER recommend Upside if Base meets thresholds - this is inappropriate finance practice**`);

    const sensitivitySummary = state.sensitivityTables
      .map((table, idx) => `Sensitivity Table ${idx + 1}:\n${table}`)
      .join("\n\n");

    const userMessage = new HumanMessage(`Strategic Objective: ${state.strategicObjective}

SCENARIO METRICS:
${state.metricComparisonTable}

SENSITIVITY ANALYSIS RESULTS:
${sensitivitySummary}

DECISION FRAGILITY:
${state.decisionFragilityTable}

LOCKED ASSUMPTIONS:
${state.finalAssumptionScenarioTable}

Produce the following decision outputs:

1. SCENARIO DECISION TABLE
Compare scenarios against decision thresholds.
Format:
| Scenario | Key Metrics Summary | Threshold Met? | Risk-Adjusted Outcome | Recommendation Weight |

2. RECOMMENDATION & CONDITIONS TABLE
Make a single recommendation with explicit conditions.
Format:
| Recommended Scenario | Primary Justification | Required Conditions | Deal-Breakers | Monitoring Metrics |

Requirements:
- Recommendation must be tied to specific metric thresholds
- Identify conditions under which decision would change
- Specify 2-3 monitoring metrics for ongoing validation
- Be explicit about trade-offs

Output only the two tables above in valid Markdown format.`);

    let retryCount = 0;
    let scenarioDecisionTable = "";
    let recommendationTable = "";
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("decision", responseText, retryCount + 1);
        debug(`Decision Node: LLM response length: ${responseText.length} characters`);
        
        const tables = extractMarkdownTables(responseText);
        debug(`Decision Node: Extracted ${tables.length} tables from response`);
        
        // Find scenario decision table - may have "Alternative" column if comparing options
        const scenarioTable = tables.find(t =>
          (t.headers.some(h => h.toLowerCase().includes("scenario")) || 
           t.headers.some(h => h.toLowerCase().includes("alternative"))) &&
          t.headers.some(h => h.toLowerCase().includes("threshold") || h.toLowerCase().includes("recommendation"))
        );
        
        if (scenarioTable) {
          scenarioDecisionTable = `| ${scenarioTable.headers.join(" | ")} |\n|${scenarioTable.headers.map(() => "---").join("|")}|\n${scenarioTable.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
        }
        
        // Find recommendation table - must have exactly 1 row
        // Prefer table with "Alternative" in header if alternatives exist
        const hasAlternatives = state.businessProblem.toLowerCase().includes("acquire") || 
                                state.businessProblem.toLowerCase().includes("vs") || 
                                state.businessProblem.toLowerCase().includes("alternative");
        
        let recommendationTableMatch = hasAlternatives 
          ? tables.find(t => t.headers.some(h => h.toLowerCase().includes("alternative")))
          : null;
        
        if (!recommendationTableMatch) {
          recommendationTableMatch = tables.find(t =>
            t.headers.some(h => h.toLowerCase().includes("recommended") || 
                              (h.toLowerCase().includes("recommendation") && !h.toLowerCase().includes("weight")))
          );
        }
        
        if (recommendationTableMatch) {
          // Validate it has correct columns
          const hasRequiredCols = recommendationTableMatch.headers.some(h => 
            h.toLowerCase().includes("justification") || h.toLowerCase().includes("conditions")
          );
          
          if (hasRequiredCols && recommendationTableMatch.rows.length === 1) {
            recommendationTable = `| ${recommendationTableMatch.headers.join(" | ")} |\n|${recommendationTableMatch.headers.map(() => "---").join("|")}|\n${recommendationTableMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          } else if (recommendationTableMatch.rows.length > 1 && retryCount < config.maxRetries) {
            throw new Error(`Recommendation table has ${recommendationTableMatch.rows.length} rows. Must have exactly 1 row for a single recommendation.`);
          } else if (recommendationTableMatch.rows.length > 1) {
            // Use first row only
            recommendationTable = `| ${recommendationTableMatch.headers.join(" | ")} |\n|${recommendationTableMatch.headers.map(() => "---").join("|")}|\n| ${recommendationTableMatch.rows[0].join(" | ")} |`;
            warn(`Decision Node: Recommendation table had ${recommendationTableMatch.rows.length} rows, using first row only`);
          } else {
            recommendationTable = `| ${recommendationTableMatch.headers.join(" | ")} |\n|${recommendationTableMatch.headers.map(() => "---").join("|")}|\n${recommendationTableMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          }
        }
        
        // Validate tables
        if (!scenarioDecisionTable) {
          throw new Error("Scenario decision table not found");
        }
        
        if (!recommendationTable) {
          throw new Error("Recommendation table not found");
        }
        
        // Validate recommendation table has exactly one row and correct columns
        const recTable = extractMarkdownTables(recommendationTable)[0];
        if (!recTable) {
          throw new Error("Recommendation table not found or could not be parsed");
        }
        
            // Check for correct columns - if alternatives exist, should have "Alternative" not "Scenario"
            const hasAlternative = state.businessProblem.toLowerCase().includes("acquire") || 
                                   state.businessProblem.toLowerCase().includes("vs") || 
                                   state.businessProblem.toLowerCase().includes("versus") ||
                                   state.businessProblem.toLowerCase().includes("alternative") ||
                                   (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic"));
            
            if (hasAlternative) {
              const hasAlternativeCol = recTable.headers.some(h => 
                h.toLowerCase().includes("alternative") || h.toLowerCase().includes("option")
              );
              if (!hasAlternativeCol && retryCount < config.maxRetries) {
                throw new Error(`Recommendation table should have "Recommended Alternative" column (not "Recommended Scenario") when comparing alternatives. Found: ${recTable.headers.join(", ")}`);
              }
            }
            
            const requiredCols = ["Recommended", "Justification", "Conditions", "Deal-Breakers", "Monitoring"];
            const hasRequiredCols = requiredCols.some(col => 
              recTable.headers.some(h => h.toLowerCase().includes(col.toLowerCase()))
            );
            
            if (!hasRequiredCols && retryCount < config.maxRetries) {
              throw new Error(`Recommendation table missing required columns. Found: ${recTable.headers.join(", ")}. Need: Recommended Scenario/Alternative, Primary Justification, Required Conditions, Deal-Breakers, Monitoring Metrics`);
            }
            
            if (recTable.rows.length !== 1) {
          if (retryCount < config.maxRetries) {
            throw new Error(`Recommendation table must have exactly 1 row, found ${recTable.rows.length}. This table should make a SINGLE recommendation, not compare scenarios.`);
          } else {
            // If max retries reached, take only the first row
            recommendationTable = `| ${recTable.headers.join(" | ")} |\n|${recTable.headers.map(() => "---").join("|")}|\n| ${recTable.rows[0].join(" | ")} |`;
            warn(`Decision Node: Recommendation table had ${recTable.rows.length} rows, using first row only`);
          }
        }
        
        // Validate that threshold checks include numbers and Base scenario recommendation
        const scenarioTableParsed = extractMarkdownTables(scenarioDecisionTable)[0];
        if (scenarioTableParsed) {
          const thresholdColIdx = scenarioTableParsed.headers.findIndex(h => 
            h.toLowerCase().includes("threshold")
          );
          
          if (thresholdColIdx >= 0) {
            const thresholdValues = scenarioTableParsed.rows.map(row => row[thresholdColIdx] || "");
            const hasNumbers = thresholdValues.some(val => /\d/.test(val));
            
            if (!hasNumbers && retryCount < config.maxRetries) {
              throw new Error(`Threshold Met? column must include numbers (e.g., "ARR: 45M / 50M (90%) → No"). Found: ${thresholdValues.join(", ")}`);
            }
          }
          
          // Validate Base scenario is recommended if it meets thresholds
          const scenarioColIdx = scenarioTableParsed.headers.findIndex(h => 
            h.toLowerCase().includes("scenario")
          );
          
          if (thresholdColIdx >= 0 && scenarioColIdx >= 0) {
            // Find Base scenario row
            const baseRow = scenarioTableParsed.rows.find(row => 
              row[scenarioColIdx] && row[scenarioColIdx].toLowerCase().includes("base")
            );
            
            if (baseRow) {
              const baseThresholds = baseRow[thresholdColIdx] || "";
              // Check if Base meets all thresholds (all "Yes" or "Partial" for critical metrics)
              const baseMeetsThresholds = baseThresholds.toLowerCase().includes("arr") && 
                                         (baseThresholds.includes("→ Yes") || baseThresholds.includes("→ Partial")) &&
                                         baseThresholds.toLowerCase().includes("fcf") &&
                                         (baseThresholds.includes("→ Yes") || baseThresholds.includes("→ Partial")) &&
                                         baseThresholds.toLowerCase().includes("churn") &&
                                         (baseThresholds.includes("→ Yes") || baseThresholds.includes("→ Partial"));
              
              // Check what's recommended
              const recTableParsed = extractMarkdownTables(recommendationTable)[0];
              if (recTableParsed && baseMeetsThresholds) {
                const recScenario = recTableParsed.rows[0]?.[0] || "";
                const recommendsUpside = recScenario.toLowerCase().includes("upside");
                
                if (recommendsUpside && retryCount < config.maxRetries) {
                  throw new Error(`Base scenario meets all thresholds, but recommendation suggests Upside. You MUST recommend Base scenario when Base meets thresholds. Recommending Upside when Base works is inappropriate finance practice.`);
                }
              }
            }
          }
        }
        
        // Validate recommendation explicitly states option if alternatives exist
        if (state.businessProblem.toLowerCase().includes("acquire") || 
            state.businessProblem.toLowerCase().includes("vs") || 
            state.businessProblem.toLowerCase().includes("versus") ||
            state.businessProblem.toLowerCase().includes("alternative") ||
            (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic"))) {
          const recTableParsed = extractMarkdownTables(recommendationTable)[0];
          if (recTableParsed) {
            const recText = recommendationTable.toLowerCase();
            const hasOptionA = recText.includes("option a") || recText.includes("acquire") || recText.includes("acquisition");
            const hasOptionB = recText.includes("option b") || recText.includes("organic");
            
            if (!hasOptionA && !hasOptionB && retryCount < config.maxRetries) {
              throw new Error(`Recommendation must explicitly state which option (A or B) is recommended. Current text doesn't mention Option A or Option B.`);
            }
            
            // Check if it explicitly compares or states the option
            const hasExplicitOption = recText.includes("option a:") || recText.includes("option b:") || 
                                      recText.includes("recommended alternative: option") ||
                                      recText.includes("this analysis models option");
            if (!hasExplicitOption && retryCount < config.maxRetries) {
              throw new Error(`Recommendation must explicitly state "Option A: [name]" or "Option B: [name]" or "This analysis models Option A: [name]" in the Recommended Alternative column or Primary Justification.`);
            }
          }
        }
        
        log("Decision Node: Successfully generated recommendation");
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "decision",
            errorType: "fatal",
            message: `Failed to generate recommendation after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
    return {
      ...state,
      scenarioDecisionTable,
      recommendationTable,
      errors: [...state.errors, ...errors]
    };
  };
}
