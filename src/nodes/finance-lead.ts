import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { validateMarkdownTable } from "../utils/validators.js";
import { log, debug, logLLMResponse } from "../utils/logger.js";

/**
 * Finance Lead Node - Locks final assumption set
 */
export function createFinanceLeadNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.2,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Finance Lead Node: Locking final assumptions...");
    
    const errors: ErrorRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are the Finance Lead responsible for locking the final assumption set. You have reviewed both the Strategy team's initial assumptions and the Risk team's challenges.

CRITICAL OUTPUT REQUIREMENT - YOU MUST OUTPUT ONE MARKDOWN TABLE:

FINAL ASSUMPTION & SCENARIO TABLE - Use this EXACT format:
| Variable | Unit | Downside Scenario | Base Scenario | Upside Scenario | Locked By | Conflict Resolution Notes |
|----------|------|------------------|---------------|-----------------|-----------|---------------------------|
| [Var] | [unit] | [value] | [value] | [value] | [Strategy/Risk/Finance Lead] | [notes] |

CRITICAL: If the business problem involves choosing between alternatives (e.g., "acquire vs organic growth"), you MUST create assumptions that allow modeling BOTH paths. You can either:
1. Include variables for both paths in one table (label them clearly: "Acquisition Price (Path A)", "Organic Sales Capacity (Path B)")
2. OR create separate assumption sets for each path

The assumptions must enable calculation of metrics for BOTH alternatives so they can be compared.

STRICT FORMATTING RULES:
- Table MUST start with header row: | Variable | Unit | Downside Scenario | Base Scenario | Upside Scenario | Locked By | Conflict Resolution Notes |
- Table MUST have separator row: |------|------|------------------|---------------|-----------------|-----------|---------------------------|
- Table MUST have at least 3 data rows
- Do NOT add text before/after table - output ONLY the table
- Do NOT use markdown code blocks (no \`\`\` markers)

Content Rules:
- Resolve all conflicts between Strategy and Risk inputs
- If Risk adjusted a variable, you must choose: use Risk's adjustment OR Strategy's original OR a compromise
- "Locked By" column should show: "Strategy" if using original, "Risk Team" if using risk-adjusted, "Finance Lead" if compromising
- "Conflict Resolution Notes" must explain WHY you chose Strategy vs Risk when they differ
- If no conflicts exist, note "No conflict - ranges aligned" but this should be rare
- Ensure scenarios are internally consistent
- Every assumption must map to at least one required metric
- This is the FINAL table - be decisive`);

    const userMessage = new HumanMessage(`Business Problem: ${state.businessProblem}

STRATEGY TEAM'S DRAFT ASSUMPTIONS:
${state.draftAssumptionTable}

RISK TEAM'S CHALLENGED ASSUMPTIONS:
${state.riskAdjustedAssumptionTable}

REQUIRED METRICS (must be calculable from assumptions):
${state.requiredMetrics.map(m => `- ${m.metricName}: ${m.description} (${m.unit})`).join("\n")}

Produce the FINAL ASSUMPTION & SCENARIO TABLE:

Format:
| Variable | Unit | Downside Scenario | Base Scenario | Upside Scenario | Locked By | Conflict Resolution Notes |

Requirements:
- Resolve all conflicts between Strategy and Risk inputs
- Ensure scenarios are coherent (not mixing best/worst across variables)
- Verify all required metrics can be calculated from these assumptions
- Document your reasoning in "Conflict Resolution Notes" column

This table is FINAL and will be used in all modeling.`);

    let retryCount = 0;
    let finalAssumptionScenarioTable = "";
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("finance_lead", responseText, retryCount + 1);
        debug(`Finance Lead Node: LLM response length: ${responseText.length} characters`);
        
        const tables = extractMarkdownTables(responseText);
        debug(`Finance Lead Node: Extracted ${tables.length} tables from response`);
        const finalTable = tables.find(t =>
          t.headers.some(h => h.toLowerCase().includes("variable")) &&
          t.headers.some(h => h.toLowerCase().includes("scenario"))
        ) || tables[0];
        
        if (finalTable) {
          finalAssumptionScenarioTable = `| ${finalTable.headers.join(" | ")} |\n|${finalTable.headers.map(() => "---").join("|")}|\n${finalTable.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
        }
        
        // Validate table
        const validation = validateMarkdownTable(
          finalAssumptionScenarioTable,
          ["Variable", "Unit"],
          3
        );
        
        if (!validation.valid) {
          throw new Error(`Table validation failed: ${validation.errors.join(", ")}`);
        }
        
        // Check that all required metrics can be supported
        // This is a simplified check - in production, you'd have a more sophisticated mapping
        if (finalTable.rows.length < 3) {
          throw new Error("Final assumption table must have at least 3 variables");
        }
        
        log("Finance Lead Node: Successfully locked final assumptions");
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "finance_lead",
            errorType: "fatal",
            message: `Failed to lock assumptions after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
    return {
      ...state,
      finalAssumptionScenarioTable,
      errors: [...state.errors, ...errors]
    };
  };
}
