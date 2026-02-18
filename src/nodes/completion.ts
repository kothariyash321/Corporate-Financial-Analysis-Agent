import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { CorporateFinanceState, ErrorRecord } from "../types.js";
import { FinanceAnalysisConfig } from "../types.js";
import { log, error } from "../utils/logger.js";

/**
 * Completion Node - Generates final Markdown output file
 */
export function createCompletionNode(config: FinanceAnalysisConfig) {
  return async (state: CorporateFinanceState): Promise<Partial<CorporateFinanceState>> => {
    log("Completion Node: Generating final output file...");
    
    // Update end time
    const endTime = new Date().toISOString();
    const updatedMetadata = {
      ...state.runMetadata,
      endTime
    };
    
    // Validate completeness
    const requiredTables = [
      { name: "valueDriverTable", value: state.valueDriverTable },
      { name: "finalAssumptionScenarioTable", value: state.finalAssumptionScenarioTable },
      { name: "metricComparisonTable", value: state.metricComparisonTable },
      { name: "cashFlowSummaryTable", value: state.cashFlowSummaryTable },
      { name: "decisionFragilityTable", value: state.decisionFragilityTable },
      { name: "scenarioDecisionTable", value: state.scenarioDecisionTable },
      { name: "recommendationTable", value: state.recommendationTable }
    ];
    
    const missingTables = requiredTables.filter(t => !t.value || t.value.trim().length === 0);
    const hasErrors = state.errors.some(e => e.errorType === "fatal");
    
    // Generate filename
    const sanitizedProblem = state.businessProblem
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .replace(/\s+/g, "_")
      .substring(0, 50);
    
    const timestamp = state.runMetadata.timestamp
      .replace(/[-:]/g, "")
      .replace("T", "_")
      .substring(0, 15);
    
    const filename = config.outputFilenamePattern
      .replace("{businessProblem}", sanitizedProblem)
      .replace("{timestamp}", timestamp);
    
    // Assemble Markdown content
    let markdownContent = "";
    
    if (hasErrors || missingTables.length > 0) {
      // Error case
      markdownContent = `# Corporate Finance Analysis: ${state.businessProblem}

## ⚠️ Analysis Status: INCOMPLETE

This analysis encountered errors and could not be completed. Review the errors section below.

---

## Errors Encountered

| Node | Error Type | Message | Timestamp |
|------|------------|---------|-----------|
${state.errors.map(e => `| ${e.nodeId} | ${e.errorType} | ${e.message} | ${e.timestamp} |`).join("\n")}

---

## Warnings

${state.warnings.length > 0 ? `| Node | Message | Timestamp |\n|------|---------|-----------|\n${state.warnings.map(w => `| ${w.nodeId} | ${w.message} | ${w.timestamp} |`).join("\n")}` : "No warnings."}

---

## Completed Analysis (Before Errors)

The following sections were successfully completed:

${state.valueDriverTable ? "### Value Drivers\n" + state.valueDriverTable + "\n\n" : ""}
${state.draftAssumptionTable ? "### Draft Assumptions\n" + state.draftAssumptionTable + "\n\n" : ""}
${state.riskAdjustedAssumptionTable ? "### Risk-Adjusted Assumptions\n" + state.riskAdjustedAssumptionTable + "\n\n" : ""}

---

## Missing Sections

The following sections could not be completed due to errors:
${missingTables.map(t => `- ${t.name}`).join("\n")}

---

**Recommendation:**
Please review the errors above and ensure all required variables are defined to support the required metrics. Then retry the analysis.

---

*Analysis failed: ${endTime}*
*Run ID: ${state.runMetadata.runId}*
`;
    } else {
      // Success case
      markdownContent = `# Corporate Finance Analysis: ${state.businessProblem}

**Strategic Objective:** ${state.strategicObjective}
**Analysis Date:** ${state.runMetadata.timestamp}
**Run ID:** ${state.runMetadata.runId}

---

## Value Drivers

${state.valueDriverTable}

---

## Risk Assessment

### Risk-Adjusted Assumptions

${state.riskAdjustedAssumptionTable || "Not available"}

### Risk-to-Variable Mapping

${state.riskToVariableMapping || "Not available"}

### Stress Scenarios

${state.stressScenarioDefinitions || "Not available"}

---

## Assumptions & Scenarios (LOCKED)

${state.finalAssumptionScenarioTable}

---

${state.businessProblem.toLowerCase().includes("acquire") || state.businessProblem.toLowerCase().includes("vs") || state.businessProblem.toLowerCase().includes("versus") || state.businessProblem.toLowerCase().includes("alternative") || (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic")) ? 
`## Strategic Path Selection

**This analysis compares two strategic paths to reach the ARR target:**

### Option A: Acquire TaskPilot
- **Key Assumptions:** Acquisition Price, Integration Costs, Customer Retention Risk, Synergy Savings
- **Path Characteristics:** Faster time to market, higher upfront cost, integration risk

### Option B: Organic Growth  
- **Key Assumptions:** Sales Capacity Expansion, Product Development Costs, Organic ARR Growth Rate, Product-Led Growth Conversion
- **Path Characteristics:** Slower growth, lower upfront cost, execution risk

**Analysis Approach:** This analysis models both paths using their respective assumptions. The scenarios (Downside/Base/Upside) represent different outcomes for the selected path based on assumption variations.

**Note:** If assumptions include variables for both paths, the analysis models the path that best aligns with the strategic objective. Review the assumptions table to identify which path is being modeled in the scenarios below.

---

` : ""}
## Metric Comparison

${state.metricComparisonTable}

**Note:** ${state.businessProblem.toLowerCase().includes("acquire") || state.businessProblem.toLowerCase().includes("vs") || state.businessProblem.toLowerCase().includes("versus") || state.businessProblem.toLowerCase().includes("alternative") || (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic")) ? 
"If multiple tables are shown above, they represent different alternatives (e.g., Option A: Acquisition vs Option B: Organic Growth). Compare metrics across alternatives to inform the decision." :
"Metrics are shown for Downside, Base, and Upside scenarios."}

---

## Cash Flow Summary

${state.cashFlowSummaryTable}

**Note:** ${state.businessProblem.toLowerCase().includes("acquire") || state.businessProblem.toLowerCase().includes("vs") || state.businessProblem.toLowerCase().includes("versus") || state.businessProblem.toLowerCase().includes("alternative") || (state.businessProblem.toLowerCase().includes("or") && state.businessProblem.toLowerCase().includes("organic")) ? 
"If multiple tables are shown above, they represent different alternatives. Cash flows should start negative (investment phase) and trend toward positive by Month 24 per strategic objective." :
"Cash flows should start negative (investment phase) and trend toward positive by Month 24 per strategic objective."}

**Cumulative FCF Pattern:** Cumulative FCF may worsen initially (e.g., Month 6 cumulative < Month 0) as operating costs accumulate during the investment phase, then improve as revenue ramps up. This is expected for growth companies investing in capacity before returns materialize.

---

## Sensitivity Analysis

${state.sensitivityTables.map((table, idx) => {
  // Try to extract variable name from table if present - multiple patterns
  const varNameMatch = table.match(/\*\*Variable Name:\s*([^*]+)\*\*/i) || 
                       table.match(/\*\*Variable Name:\s*([^\n]+)/i) ||
                       table.match(/Variable Name:\s*([^\n|]+)/i) ||
                       table.match(/###\s*([^\n]+)/i);
  let varName = varNameMatch ? varNameMatch[1].trim() : null;
  
  // If no match, try to extract from first line or table content
  if (!varName) {
    const firstLine = table.split('\n')[0];
    if (firstLine && !firstLine.includes('|')) {
      varName = firstLine.replace(/[#*]/g, '').trim();
    }
  }
  
  // Fallback to numbered variable
  if (!varName || varName.length < 3) {
    varName = `Variable ${idx + 1}`;
  }
  
  // Remove the variable name from table if it's already in the heading
  let cleanTable = table;
  if (varNameMatch) {
    cleanTable = table.replace(varNameMatch[0], '').trim();
  }
  
  return `### ${varName}\n\n${cleanTable}\n`;
}).join("\n")}

---

## Decision Fragility

${state.decisionFragilityTable}

---

## Recommended Decision

### Scenario Comparison

${state.scenarioDecisionTable}

### Final Recommendation

${state.recommendationTable}

---

*Analysis completed: ${endTime}*
*Model used: ${state.runMetadata.modelUsed}*
*Scenarios analyzed: ${state.runMetadata.scenarioCount}*
`;
    }
    
    // Write file
    let filePath = "";
    try {
      // Ensure output directory exists
      await mkdir(config.outputDirectory, { recursive: true });
      
      filePath = join(config.outputDirectory, filename);
      await writeFile(filePath, markdownContent, "utf-8");
      
      log(`Output file written: ${filePath}`);
    } catch (err) {
      error(`Failed to write output file: ${err}`);
      // Add error but don't fail the node
      const fileError: ErrorRecord = {
        nodeId: "completion",
        errorType: "fatal",
        message: `Failed to write output file: ${err instanceof Error ? err.message : String(err)}`,
        timestamp: new Date().toISOString()
      };
      
      return {
        ...state,
        runMetadata: updatedMetadata,
        errors: [...state.errors, fileError]
      };
    }
    
    return {
      ...state,
      runMetadata: updatedMetadata
    };
  };
}
