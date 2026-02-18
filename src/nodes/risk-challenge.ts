import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord, WarningRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { log, warn, debug, logLLMResponse } from "../utils/logger.js";

/**
 * Risk Node - Assumption Challenge Phase
 */
export function createRiskChallengeNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.4,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Risk Node (Challenge): Analyzing assumption risks...");
    
    const errors: ErrorRecord[] = [];
    const warnings: WarningRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are a risk analyst specializing in corporate finance. Your role is to challenge optimistic assumptions and identify hidden risks before they enter financial models.

CRITICAL OUTPUT REQUIREMENTS - YOU MUST FOLLOW THESE EXACTLY:

You MUST output exactly three Markdown tables in this EXACT format:

TABLE 1 - RISK-ADJUSTED ASSUMPTION RANGE TABLE:
| Variable | Original Range | Risk Factor | Adjusted Range (Downside/Base/Upside) | Adjustment Rationale |
|----------|----------------|-------------|----------------------------------------|---------------------|
| [Var] | [range] | [risk] | [down/base/up] | [rationale] |

TABLE 2 - RISK-TO-VARIABLE MAPPING TABLE:
| Risk Category | Affected Variables | Probability Assessment | Impact Magnitude | Mitigation Available |
|---------------|-------------------|------------------------|------------------|---------------------|
| [Category] | [variables] | [prob] | [impact] | [yes/no] |

TABLE 3 - STRESS SCENARIO DEFINITION TABLE:
| Scenario Name | Triggering Conditions | Affected Variables | Magnitude | Probability |
|---------------|----------------------|-------------------|-----------|-------------|
| [Name] | [conditions] | [variables] | [magnitude] | [prob] |

STRICT FORMATTING RULES:
- Every table MUST start with header row: | Column1 | Column2 |
- Every table MUST have separator row: |------|------|
- Every table MUST have at least 2 data rows
- Use EXACT column names as shown above
- Do NOT add text before/after tables - output ONLY tables
- Do NOT use markdown code blocks (no \`\`\` markers)
- Challenge point estimates and narrow ranges
- Widen ranges where uncertainty is high
- If Strategy's assumptions seem optimistic, adjust downside scenarios to be more conservative
- If Strategy's assumptions seem too conservative, adjust upside scenarios to be more realistic
- You MUST make actual adjustments - do not simply copy Strategy's ranges
- Document specific risk factors that justify each adjustment`);

    const userMessage = new HumanMessage(`Business Problem: ${state.businessProblem}
Strategic Objective: ${state.strategicObjective}

DRAFT ASSUMPTIONS (from Strategy team):
${state.draftAssumptionTable}

REQUIRED METRICS:
${state.requiredMetrics.map(m => `- ${m.metricName}: ${m.description} (${m.unit})`).join("\n")}

YOU MUST OUTPUT EXACTLY THREE MARKDOWN TABLES:

1. RISK-ADJUSTED ASSUMPTION RANGE TABLE - Use this EXACT format:
| Variable | Original Range | Risk Factor | Adjusted Range (Downside/Base/Upside) | Adjustment Rationale |
|----------|----------------|-------------|----------------------------------------|---------------------|
| [Var] | [range] | [risk] | [down/base/up] | [rationale] |

2. RISK-TO-VARIABLE MAPPING TABLE - Use this EXACT format:
| Risk Category | Affected Variables | Probability Assessment | Impact Magnitude | Mitigation Available |
|---------------|-------------------|------------------------|------------------|---------------------|
| [Category] | [variables] | [prob] | [impact] | [yes/no] |

3. STRESS SCENARIO DEFINITION TABLE - Use this EXACT format:
| Scenario Name | Triggering Conditions | Affected Variables | Magnitude | Probability |
|---------------|----------------------|-------------------|-----------|-------------|
| [Name] | [conditions] | [variables] | [magnitude] | [prob] |

REMEMBER:
- Start each table with | Column1 | Column2 |
- Include separator row: |------|------|
- Output ONLY the tables, no explanations
- Minimum 2 rows of data per table`);

    let retryCount = 0;
    let riskAdjustedAssumptionTable = "";
    let riskToVariableMapping = "";
    let stressScenarioDefinitions = "";
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("risk_challenge", responseText, retryCount + 1);
        debug(`Risk Challenge Node: LLM response length: ${responseText.length} characters`);
        
        const tables = extractMarkdownTables(responseText);
        debug(`Risk Challenge Node: Extracted ${tables.length} tables from response`);
        
        // Find risk-adjusted assumption table - look for table with "Variable" and "Adjusted Range" or "Risk Factor"
        let riskAdjustedMatch = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("variable")) &&
          (t.headers.some(h => h.toLowerCase().includes("adjusted range")) ||
           t.headers.some(h => h.toLowerCase().includes("risk factor")) ||
           t.headers.some(h => h.toLowerCase().includes("adjustment")))
        );
        
        // Fallback: first table with "Variable" and multiple columns
        if (!riskAdjustedMatch) {
          riskAdjustedMatch = tables.find(t =>
            t.headers.some(h => h.toLowerCase().includes("variable")) &&
            t.headers.length >= 4
          );
        }
        
        if (riskAdjustedMatch) {
          riskAdjustedAssumptionTable = `| ${riskAdjustedMatch.headers.join(" | ")} |\n|${riskAdjustedMatch.headers.map(() => "---").join("|")}|\n${riskAdjustedMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          debug(`Risk Challenge Node: Found risk-adjusted table with ${riskAdjustedMatch.rows.length} rows`);
        } else {
          debug(`Risk Challenge Node: No risk-adjusted table found. Available tables: ${tables.map(t => t.headers.join(", ")).join("; ")}`);
        }
        
        // Find risk-to-variable mapping table - look for "Risk Category" or "Affected Variables"
        let riskMappingMatch = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("risk category")) ||
          (t.headers.some(h => h.toLowerCase().includes("risk")) && 
           t.headers.some(h => h.toLowerCase().includes("affected variable")))
        );
        
        // Fallback: table with "Risk" and "Variable" in headers
        if (!riskMappingMatch) {
          riskMappingMatch = tables.find(t =>
            t.headers.some(h => h.toLowerCase().includes("risk")) &&
            t.headers.some(h => h.toLowerCase().includes("variable"))
          );
        }
        
        if (riskMappingMatch) {
          riskToVariableMapping = `| ${riskMappingMatch.headers.join(" | ")} |\n|${riskMappingMatch.headers.map(() => "---").join("|")}|\n${riskMappingMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          debug(`Risk Challenge Node: Found risk mapping table with ${riskMappingMatch.rows.length} rows`);
        } else {
          debug(`Risk Challenge Node: No risk mapping table found. Available tables: ${tables.map(t => t.headers.join(", ")).join("; ")}`);
        }
        
        // Find stress scenario table - look for "Scenario Name" or "Triggering Conditions"
        let stressScenarioMatch = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("scenario name")) ||
          t.headers.some(h => h.toLowerCase().includes("triggering conditions"))
        );
        
        // Fallback: table with "Scenario" in header
        if (!stressScenarioMatch) {
          stressScenarioMatch = tables.find(t =>
            t.headers.some(h => h.toLowerCase().includes("scenario"))
          );
        }
        
        if (stressScenarioMatch) {
          stressScenarioDefinitions = `| ${stressScenarioMatch.headers.join(" | ")} |\n|${stressScenarioMatch.headers.map(() => "---").join("|")}|\n${stressScenarioMatch.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          debug(`Risk Challenge Node: Found stress scenario table with ${stressScenarioMatch.rows.length} rows`);
        } else {
          debug(`Risk Challenge Node: No stress scenario table found. Available tables: ${tables.map(t => t.headers.join(", ")).join("; ")}`);
        }
        
        // Validate tables - make risk-adjusted table required, others can be warnings
        if (!riskAdjustedAssumptionTable) {
          if (retryCount < config.maxRetries) {
            throw new Error("Risk-adjusted assumption table not found. Table must have 'Variable' column and 'Adjusted Range' or 'Risk Factor' column.");
          } else {
            warnings.push({
              nodeId: "risk_challenge",
              message: "Risk-adjusted assumption table not found - proceeding without it",
              timestamp: new Date().toISOString()
            });
          }
        }
        
        if (!riskToVariableMapping) {
          warnings.push({
            nodeId: "risk_challenge",
            message: "Risk-to-variable mapping table not found - proceeding without it",
            timestamp: new Date().toISOString()
          });
        }
        
        if (!stressScenarioDefinitions) {
          warnings.push({
            nodeId: "risk_challenge",
            message: "Stress scenario definitions table not found - proceeding with warning",
            timestamp: new Date().toISOString()
          });
        }
        
        log("Risk Node (Challenge): Successfully generated risk-adjusted assumptions");
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "risk_challenge",
            errorType: "validation",
            message: `Failed after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          warn(`Risk Node (Challenge): Retry ${retryCount}/${config.maxRetries}`);
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
    return {
      ...state,
      riskAdjustedAssumptionTable,
      riskToVariableMapping,
      stressScenarioDefinitions,
      errors: [...state.errors, ...errors],
      warnings: [...state.warnings, ...warnings]
    };
  };
}
