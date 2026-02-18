import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { CorporateFinanceState, ErrorRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { extractMarkdownTables } from "../utils/table-parser.js";
import { log, debug, logLLMResponse, warn } from "../utils/logger.js";
import type { WarningRecord } from "../types.js";
import { validateCashFlowTrends } from "../utils/validators.js";

/**
 * Financial Modeling Node - Computes metrics from locked assumptions
 */
export function createModelingNode(config: FinanceAnalysisConfig) {
  const llm = new ChatOpenAI({
    modelName: config.openaiDefaultModel,
    temperature: 0.1,
    maxTokens: config.maxTokens
  });
  
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Modeling Node: Computing financial metrics...");
    
    const errors: ErrorRecord[] = [];
    
    const systemMessage = new SystemMessage(`You are a financial modeling analyst. Given locked assumptions and required metrics, you build scenario-based projections and compute metrics precisely.

CRITICAL OUTPUT REQUIREMENTS - YOU MUST OUTPUT EXACTLY TWO MARKDOWN TABLES:

TABLE 1 - METRIC COMPARISON TABLE - Use this EXACT format:

**If business problem involves choosing between alternatives (e.g., "acquire vs organic"), create TWO tables - one for each alternative:**

**Option A: [Alternative Name, e.g., "Acquire TaskPilot"]**
| Metric | Unit | Downside Result | Base Result | Upside Result | Variance (Down-Base) | Variance (Up-Base) |
|--------|------|----------------|-------------|---------------|---------------------|-------------------|
| [Metric] | [Unit] | [value] | [value] | [value] | [calc] | [calc] |

**Option B: [Alternative Name, e.g., "Organic Growth"]**
| Metric | Unit | Downside Result | Base Result | Upside Result | Variance (Down-Base) | Variance (Up-Base) |
|--------|------|----------------|-------------|---------------|---------------------|-------------------|
| [Metric] | [Unit] | [value] | [value] | [value] | [calc] | [calc] |

**If business problem does NOT involve alternatives, use single table:**
| Metric | Unit | Downside Result | Base Result | Upside Result | Variance (Down-Base) | Variance (Up-Base) |
|--------|------|----------------|-------------|---------------|---------------------|-------------------|
| [Metric] | [Unit] | [value] | [value] | [value] | [calc] | [calc] |

CRITICAL: 
- You MUST include ALL metrics from the requiredMetrics list
- If strategic objective mentions ARR, include ARR @ Month 24
- If strategic objective mentions FCF or burn, include Cumulative FCF or Cumulative Cash Burn
- If strategic objective mentions churn, include Churn Rate @ Month 24
- Show actual calculated values, not placeholders
- For alternatives: Model each path separately using appropriate assumptions

TABLE 2 - CASH FLOW SUMMARY TABLE - Use this EXACT format:

**If business problem involves choosing between alternatives, create TWO tables:**

**Option A: [Alternative Name]**
| Period/Month | Downside Cash Flow | Base Cash Flow | Upside Cash Flow | Cumulative FCF (Base) |
|-------------|-------------------|----------------|------------------|---------------------|
| Month 0 | [value, likely negative] | [value, likely negative] | [value, likely negative] | [value] |
| Month 6 | [value] | [value] | [value] | [value] |
| Month 12 | [value] | [value] | [value] | [value] |
| Month 18 | [value] | [value] | [value] | [value] |
| Month 24 | [value] | [value] | [value] | [value] |

**Option B: [Alternative Name]**
| Period/Month | Downside Cash Flow | Base Cash Flow | Upside Cash Flow | Cumulative FCF (Base) |
|-------------|-------------------|----------------|------------------|---------------------|
| Month 0 | [value, likely negative] | [value, likely negative] | [value, likely negative] | [value] |
| Month 6 | [value] | [value] | [value] | [value] |
| Month 12 | [value] | [value] | [value] | [value] |
| Month 18 | [value] | [value] | [value] | [value] |
| Month 24 | [value] | [value] | [value] | [value] |

**If business problem does NOT involve alternatives, use single table:**
| Period/Month | Downside Cash Flow | Base Cash Flow | Upside Cash Flow | Cumulative FCF (Base) |
|-------------|-------------------|----------------|------------------|---------------------|
| Month 0 | [value, likely negative] | [value, likely negative] | [value, likely negative] | [value] |
| Month 6 | [value] | [value] | [value] | [value] |
| Month 12 | [value] | [value] | [value] | [value] |
| Month 18 | [value] | [value] | [value] | [value] |
| Month 24 | [value] | [value] | [value] | [value] |

CRITICAL: 
- Use monthly or quarterly periods for 24-month analysis (not annual)
- Cash flows MUST start negative (investment phase) and trend toward positive by Month 24
- If acquisition path: Month 0 MUST show large negative cash flow (acquisition cost + integration costs)
- If organic path: Month 0 may show smaller negative (initial investment in sales/product)
- Cumulative FCF should show burn accumulating (negative), then recovering toward positive by Month 24
- Base case cumulative FCF at Month 24 should be positive or near-zero (per strategic objective)

STRICT FORMATTING RULES:
- Every table MUST start with header row using pipe separators
- Every table MUST have separator row with dashes
- Every table MUST have at least 3 data rows
- Do NOT add text before/after tables - output ONLY tables
- Do NOT use markdown code blocks (no \`\`\` markers)

Content Rules:
- Compute ONLY the required metrics (no extras)
- Use exact assumption values from locked table
- **CRITICAL**: You MUST calculate actual numeric values, NOT placeholders like [value] or [calc]
- **BASE SCENARIO MUST MEET ALL STRATEGIC OBJECTIVES:**
  * ARR @ Month 24 MUST reach or exceed the target (e.g., $50M) - adjust growth rates if needed
  * Churn Rate @ Month 24 MUST be at or below the limit (e.g., 18%) - adjust churn assumptions if needed
  * Cumulative FCF MUST stay within burn limits (e.g., not worse than -$25M)
- If Base scenario doesn't meet objectives, ADJUST assumptions (increase growth rates, reduce churn, optimize costs) until Base meets all thresholds
- For ARR @ Month 24: Start with Current ARR Baseline, apply growth rates, account for churn
- For Cumulative FCF: Sum monthly cash flows (revenue - costs - one-time costs)
- **CRITICAL**: Cumulative FCF in Cash Flow Summary table MUST match Cumulative FCF in Metric Comparison table
- If Cash Flow Summary shows cumulative at Month 24, that value MUST equal the Cumulative FCF metric
- For NPV: Discount cash flows using appropriate discount rate
- For IRR: Calculate internal rate of return
- **For ROI: Calculate as RATIO (NPV / Initial Investment) as "2.3x" or "23%" - NEVER as "$M"**
- Show variance calculations (actual numbers, not [calc])
- No interpretation, recommendation, or narrative
- If you cannot calculate a metric, explain why clearly`);

    const userMessage = new HumanMessage(`Business Problem: ${state.businessProblem}
Strategic Objective: ${state.strategicObjective}

FINAL LOCKED ASSUMPTIONS:
${state.finalAssumptionScenarioTable}

REQUIRED METRICS TO CALCULATE:
${state.requiredMetrics.map(m => `- ${m.metricName}: ${m.description} (${m.unit}) - Threshold: ${m.decisionThreshold}`).join("\n")}

Build financial projections and compute the following:

1. METRIC COMPARISON TABLE
${state.businessProblem.toLowerCase().includes("acquire") || state.businessProblem.toLowerCase().includes("vs") || state.businessProblem.toLowerCase().includes("versus") || state.businessProblem.toLowerCase().includes("alternative") || (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic")) ? 
`**CRITICAL**: The business problem involves choosing between alternatives. You MUST create separate metric tables for EACH alternative (Option A and Option B), OR clearly label which metrics apply to which alternative.

If assumptions include variables for both paths (e.g., "Acquisition Price" and "Organic Sales Capacity"), model them separately.` : 
`Calculate each required metric for each scenario (Downside, Base, Upside).`}

Format:
| Metric | Unit | Downside Result | Base Result | Upside Result | Variance (Down-Base) | Variance (Up-Base) |

2. CASH FLOW/PERFORMANCE SUMMARY TABLE
${state.businessProblem.toLowerCase().includes("acquire") || state.businessProblem.toLowerCase().includes("vs") || state.businessProblem.toLowerCase().includes("versus") || state.businessProblem.toLowerCase().includes("alternative") || (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic")) ? 
`**CRITICAL**: Create separate cash flow tables for EACH alternative.` : 
`Show period-by-period cash flows.`}

Format:
| Period/Month | Downside Cash Flow | Base Cash Flow | Upside Cash Flow | Cumulative FCF (Base) |

CRITICAL REQUIREMENTS:
- Use exact assumption values from the locked table
- **BASE SCENARIO MUST MEET ALL STRATEGIC OBJECTIVES:**
  * ARR @ Month 24 MUST reach or exceed the target (e.g., $50M)
  * Churn Rate @ Month 24 MUST be at or below the limit (e.g., 18%)
  * Cumulative FCF MUST stay within burn limits (e.g., not worse than -$25M)
- If Base scenario doesn't meet objectives, ADJUST assumptions (increase growth rates, reduce churn, optimize costs) until Base meets all thresholds
- Cash flows MUST start negative (Month 0) and trend toward positive by Month 24
- If acquisition path: Month 0 must show large negative (acquisition + integration costs)
- Cumulative FCF should show burn accumulating, then recovering
- Show variance calculations
- Ensure ALL required metrics appear (including ARR @ Month 24, Cumulative FCF, etc.)
- Use monthly periods: Month 0, 6, 12, 18, 24

Output only the tables above in valid Markdown format.`);

    let retryCount = 0;
    let metricComparisonTable = "";
    let cashFlowSummaryTable = "";
    const warnings: WarningRecord[] = [];
    
    while (retryCount <= config.maxRetries) {
      try {
        const response = await llm.invoke([systemMessage, userMessage]);
        const responseText = response.content as string;
        
        // Debug logging
        await logLLMResponse("modeling", responseText, retryCount + 1);
        debug(`Modeling Node: LLM response length: ${responseText.length} characters`);
        
        const tables = extractMarkdownTables(responseText);
        debug(`Modeling Node: Extracted ${tables.length} tables from response`);
        
        // Find metric comparison table(s) - may be multiple if alternatives
        const metricTables = tables.filter(t =>
          t.headers.some(h => h.toLowerCase().includes("metric")) &&
          t.headers.some(h => h.toLowerCase().includes("scenario") || h.toLowerCase().includes("result"))
        );
        
        if (metricTables.length > 0) {
          // If multiple tables (alternatives), combine them with labels
          if (metricTables.length > 1) {
            metricComparisonTable = metricTables.map((table, idx) => {
              const label = idx === 0 ? "Option A" : idx === 1 ? "Option B" : `Option ${String.fromCharCode(67 + idx)}`;
              return `**${label}**\n\n| ${table.headers.join(" | ")} |\n|${table.headers.map(() => "---").join("|")}|\n${table.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
            }).join("\n\n");
          } else {
            metricComparisonTable = `| ${metricTables[0].headers.join(" | ")} |\n|${metricTables[0].headers.map(() => "---").join("|")}|\n${metricTables[0].rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          }
        }
        
        // Find cash flow summary table(s) - may be multiple if alternatives
        const cashFlowTables = tables.filter(t =>
          t.headers.some(h => h.toLowerCase().includes("cash flow") || h.toLowerCase().includes("period"))
        );
        
        if (cashFlowTables.length > 0) {
          // If multiple tables (alternatives), combine them with labels
          if (cashFlowTables.length > 1) {
            cashFlowSummaryTable = cashFlowTables.map((table, idx) => {
              const label = idx === 0 ? "Option A" : idx === 1 ? "Option B" : `Option ${String.fromCharCode(67 + idx)}`;
              return `**${label}**\n\n| ${table.headers.join(" | ")} |\n|${table.headers.map(() => "---").join("|")}|\n${table.rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
            }).join("\n\n");
          } else {
            cashFlowSummaryTable = `| ${cashFlowTables[0].headers.join(" | ")} |\n|${cashFlowTables[0].headers.map(() => "---").join("|")}|\n${cashFlowTables[0].rows.map(r => `| ${r.join(" | ")} |`).join("\n")}`;
          }
        }
        
        // Validate that all required metrics are present
        if (!metricComparisonTable) {
          throw new Error("Metric comparison table not found");
        }
        
        // Check that all required metrics appear in the table
        const metricNames = state.requiredMetrics.map(m => m.metricName.toLowerCase());
        const tableText = metricComparisonTable.toLowerCase();
        const missingMetrics = metricNames.filter(name => !tableText.includes(name));
        
        if (missingMetrics.length > 0 && retryCount < config.maxRetries) {
          throw new Error(`Missing required metrics: ${missingMetrics.join(", ")}`);
        }
        
        // Check for placeholder values
        const hasPlaceholders = metricComparisonTable.includes("[value]") || 
                               metricComparisonTable.includes("[calc]") ||
                               metricComparisonTable.includes("[impact]");
        
        if (hasPlaceholders && retryCount < config.maxRetries) {
          throw new Error("Metric table contains placeholder values like [value] or [calc]. You MUST calculate actual numeric values using the assumptions provided.");
        }
        
        // Extract metric table for validation (used later for Base scenario validation)
        let metricTable = extractMarkdownTables(metricComparisonTable)[0];
        
        // Validate ROI format if present
        const roiRow = metricTable?.rows.find(row => 
          row[0] && row[0].toLowerCase().includes("roi")
        );
        if (roiRow) {
          const roiUnit = roiRow[1] || "";
          const roiBase = roiRow[3] || "";
          // Check if ROI is in dollar format (should be ratio)
          if (roiUnit.toLowerCase().includes("$") && !roiBase.includes("x") && !roiBase.includes("%")) {
            if (retryCount < config.maxRetries) {
              throw new Error(`ROI metric is shown as absolute dollar amount (${roiBase}). ROI must be calculated as a RATIO (e.g., "2.3x" or "230%"). Calculate: ROI = (NPV / Initial Investment). If investment amount is unclear, rename metric to "Total Return".`);
            } else {
              warnings.push({
                nodeId: "modeling",
                message: `ROI metric shown as dollar amount (${roiBase}) instead of ratio. Should be calculated as (NPV / Initial Investment) as multiple or percentage.`,
                timestamp: new Date().toISOString()
              });
            }
          }
        }
        
        if (!cashFlowSummaryTable) {
          throw new Error("Cash flow summary table not found");
        }
        
        // Check cash flow for placeholders
        const cashFlowHasPlaceholders = cashFlowSummaryTable.includes("[value]");
        if (cashFlowHasPlaceholders && retryCount < config.maxRetries) {
          throw new Error("Cash flow table contains placeholder values. You MUST calculate actual cash flow values using the assumptions provided.");
        }
        
        // Validate Cumulative FCF consistency between tables
        const cumulativeFcfMatch = metricComparisonTable.match(/Cumulative FCF[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|([^|]+)/i);
        const cashFlowCumulativeMatch = cashFlowSummaryTable.match(/Month 24[^|]*\|[^|]*\|[^|]*\|[^|]*\|([^|]+)/i);
        
        if (cumulativeFcfMatch && cashFlowCumulativeMatch) {
          const metricFcf = parseFloat(cumulativeFcfMatch[1].replace(/[^0-9.-]/g, ""));
          const cashFlowFcf = parseFloat(cashFlowCumulativeMatch[1].replace(/[^0-9.-]/g, ""));
          
          if (!isNaN(metricFcf) && !isNaN(cashFlowFcf) && Math.abs(metricFcf - cashFlowFcf) > 0.5) {
            if (retryCount < config.maxRetries) {
              throw new Error(`Cumulative FCF inconsistency: Metric Comparison shows ${metricFcf} but Cash Flow Summary shows ${cashFlowFcf}. These MUST match.`);
            } else {
              warn(`Modeling Node: Cumulative FCF mismatch - Metric: ${metricFcf}, Cash Flow: ${cashFlowFcf}`);
            }
          }
        }
        
        // CRITICAL: Validate Base scenario meets strategic objectives
        if (!metricTable) {
          metricTable = extractMarkdownTables(metricComparisonTable)[0];
        }
        if (metricTable) {
          // Find ARR @ Month 24 row
          const arrRow = metricTable.rows.find(row => 
            row[0] && row[0].toLowerCase().includes("arr") && row[0].toLowerCase().includes("month 24")
          );
          // Find Churn Rate @ Month 24 row
          const churnRow = metricTable.rows.find(row => 
            row[0] && row[0].toLowerCase().includes("churn") && row[0].toLowerCase().includes("month 24")
          );
          // Find Cumulative FCF row
          const fcfRow = metricTable.rows.find(row => 
            row[0] && row[0].toLowerCase().includes("cumulative fcf") || row[0].toLowerCase().includes("cumulative cash burn")
          );
          
          // Extract Base values (typically column index 3, 0-indexed: 0=metric, 1=unit, 2=downside, 3=base, 4=upside)
          const baseArr = arrRow ? parseFloat(arrRow[3]?.replace(/[^0-9.-]/g, "") || "0") : NaN;
          const baseChurn = churnRow ? parseFloat(churnRow[3]?.replace(/[^0-9.-]/g, "") || "0") : NaN;
          const baseFcf = fcfRow ? parseFloat(fcfRow[3]?.replace(/[^0-9.-]/g, "") || "0") : NaN;
          
          // Extract thresholds from strategic objective
          const arrTarget = state.strategicObjective.match(/\$?(\d+)M?\s*ARR/i);
          const churnLimit = state.strategicObjective.match(/churn.*?(\d+)%/i);
          const burnLimit = state.strategicObjective.match(/-?\$?(\d+)M.*?burn/i);
          
          const arrTargetValue = arrTarget ? parseFloat(arrTarget[1]) : null;
          const churnLimitValue = churnLimit ? parseFloat(churnLimit[1]) : null;
          const burnLimitValue = burnLimit ? -parseFloat(burnLimit[1]) : null; // Negative for burn limit
          
          // Validate Base scenario
          const baseFails: string[] = [];
          
          // Stricter validation - Base MUST meet thresholds (no tolerance)
          if (arrTargetValue && !isNaN(baseArr) && baseArr < arrTargetValue) {
            baseFails.push(`Base ARR (${baseArr}M) is below target (${arrTargetValue}M). Base scenario MUST meet ARR target. Adjust assumptions: Increase growth rates, reduce churn, or increase sales capacity.`);
          }
          
          if (churnLimitValue && !isNaN(baseChurn) && baseChurn > churnLimitValue) {
            baseFails.push(`Base Churn (${baseChurn}%) exceeds limit (${churnLimitValue}%). Base scenario MUST meet churn threshold. Adjust assumptions: Reduce churn rate assumptions or improve retention.`);
          }
          
          if (burnLimitValue && !isNaN(baseFcf) && baseFcf < burnLimitValue) {
            baseFails.push(`Base Cumulative FCF (${baseFcf}M) exceeds burn limit (${burnLimitValue}M). Base scenario MUST stay within burn limits. Adjust assumptions: Reduce costs or increase revenue.`);
          }
          
          if (baseFails.length > 0 && retryCount < config.maxRetries) {
            throw new Error(`Base scenario FAILS strategic objectives:\n${baseFails.join("\n")}\n\nYou MUST adjust assumptions so Base scenario meets all thresholds. Base represents the realistic case - if Base fails, the investment is not viable.`);
          } else if (baseFails.length > 0) {
            warnings.push({
              nodeId: "modeling",
              message: `Base scenario fails strategic objectives: ${baseFails.join("; ")}. This indicates the investment may not be viable under realistic assumptions.`,
              timestamp: new Date().toISOString()
            });
          }
        }
        
        // Validate cash flow trends
        const cashFlowValidation = validateCashFlowTrends(cashFlowSummaryTable);
        if (!cashFlowValidation.valid) {
          if (retryCount < config.maxRetries) {
            throw new Error(`Cash flow validation failed: ${cashFlowValidation.errors.join(", ")}`);
          } else {
            // Log as warning but proceed
            cashFlowValidation.errors.forEach(err => {
              warn(`Modeling Node: Cash flow validation warning: ${err}`);
            });
          }
        }
        
        log("Modeling Node: Successfully computed metrics");
        break;
        
      } catch (err) {
        retryCount++;
        const errorMessage = err instanceof Error ? err.message : String(err);
        
        if (retryCount > config.maxRetries) {
          errors.push({
            nodeId: "modeling",
            errorType: "fatal",
            message: `Failed to compute metrics after ${config.maxRetries} retries: ${errorMessage}`,
            timestamp: new Date().toISOString()
          });
        } else {
          await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, retryCount - 1)));
        }
      }
    }
    
        return {
          ...state,
          metricComparisonTable,
          cashFlowSummaryTable,
          errors: [...state.errors, ...errors],
          warnings: [...state.warnings, ...warnings]
        };
  };
}
