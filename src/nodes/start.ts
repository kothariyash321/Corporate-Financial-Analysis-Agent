import { v4 as uuidv4 } from "uuid";
import { CorporateFinanceState, ErrorRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { log } from "../utils/logger.js";

/**
 * Start Node - Validates input and initializes state
 */
export function createStartNode(config: FinanceAnalysisConfig) {
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Starting workflow initialization...");
    
    const errors: ErrorRecord[] = [];
    
    // Validate business problem
    if (!state.businessProblem || state.businessProblem.trim().length < 10) {
      errors.push({
        nodeId: "start",
        errorType: "fatal",
        message: "Business problem must be at least 10 characters long",
        timestamp: new Date().toISOString()
      });
    }
    
    // Validate strategic objective
    if (!state.strategicObjective || state.strategicObjective.trim().length === 0) {
      errors.push({
        nodeId: "start",
        errorType: "fatal",
        message: "Strategic objective is required",
        timestamp: new Date().toISOString()
      });
    }
    
    // Generate run metadata
    const runId = uuidv4();
    const timestamp = new Date().toISOString();
    
    const runMetadata = {
      runId,
      timestamp,
      modelUsed: config.openaiDefaultModel,
      scenarioCount: config.scenarioCount,
      startTime: timestamp,
      endTime: ""
    };
    
    // Initialize all state fields
    return {
      ...state,
      runMetadata,
      requiredMetrics: state.requiredMetrics || [],
      valueDriverTable: state.valueDriverTable || "",
      draftAssumptionTable: state.draftAssumptionTable || "",
      riskAdjustedAssumptionTable: state.riskAdjustedAssumptionTable || "",
      riskToVariableMapping: state.riskToVariableMapping || "",
      stressScenarioDefinitions: state.stressScenarioDefinitions || "",
      finalAssumptionScenarioTable: state.finalAssumptionScenarioTable || "",
      metricComparisonTable: state.metricComparisonTable || "",
      cashFlowSummaryTable: state.cashFlowSummaryTable || "",
      sensitivityTables: state.sensitivityTables || [],
      decisionFragilityTable: state.decisionFragilityTable || "",
      scenarioDecisionTable: state.scenarioDecisionTable || "",
      recommendationTable: state.recommendationTable || "",
      errors: [...(state.errors || []), ...errors],
      warnings: state.warnings || []
    };
  };
}
