# Case Study: FlowOps Acquisition vs Organic Growth

## Overview

This case study tests the corporate finance analysis system with a real-world B2B SaaS decision scenario.

## Business Context

**Company**: FlowOps
- **Current State**: $24M ARR, 72% gross margin, negative FCF
- **Goal**: Reach $50M ARR within 24 months
- **Constraint**: Keep burn controllable and maintain product quality

## Decision Alternatives

### Alternative 1: Organic Growth
- Expand sales capacity (hire AEs)
- Implement product-led growth (PLG) motion
- Reduce churn through product investments
- Improve net revenue retention (NRR)

### Alternative 2: Acquisition
- Acquire TaskPilot ($9.5M ARR competitor) for $38M
- Integrate over 9 months
- Realize synergies (cost savings + cross-sell)
- Risk: Integration distraction may impact organic growth

## Key Data Points

### FlowOps Baseline
- ARR: $24M
- Gross Margin: 72%
- NRR: 106%
- Logo Churn: 12% annualized
- CAC: $22k per new logo
- Payback: 17 months
- Current AEs: 18 (62% quota attainment)

### TaskPilot (Acquisition Target)
- ARR: $9.5M
- Gross Margin: 68%
- NRR: 101%
- Logo Churn: 16% annualized
- Customers: 720
- Average ACV: $13,200

### Deal Terms
- Purchase Price: $38M (80% cash, 20% earnout)
- Integration Cost: $3.5M one-time
- Integration Duration: 9 months
- Synergy Savings: $250k-$650k/month (post month 6)
- Cross-sell Lift: 0%-8% (post month 9)

## Decision Thresholds

1. **ARR Target**: ≥ $50M by Month 24 (Base case)
2. **Burn Control**: FCF trending positive by Month 24 (Base case)
3. **Risk Constraint**: Downside not exceeding -$25M cumulative cash burn
4. **Product Quality**: Churn not worse than 18% annualized by Month 24

## Expected Analysis Output

The system will produce scenario-based comparison tables showing:

1. **Value Drivers**: What matters most (acquisition speed vs organic control)
2. **Assumptions**: Key variables for both alternatives across scenarios
3. **Metrics**: ARR @ M24, Cumulative FCF, Payback, Peak Burn
4. **Sensitivity**: Break-even points and key risk drivers
5. **Recommendation**: Which alternative to choose and why

## Running the Analysis

See `TEST-CASE-STUDY.md` for detailed instructions.

Quick command:
```bash
./test-case-study.sh
```

Or manually:
```bash
npm run build
node dist/index.js \
  "FlowOps must choose between acquiring TaskPilot or pursuing organic growth to reach \$50M ARR within 24 months while keeping burn controllable and maintaining product quality." \
  "Reach \$50M ARR within 24 months while keeping burn controllable and maintaining product quality"
```

## Files Created for Testing

1. **test-case-study.sh** - Automated test script
2. **TEST-CASE-STUDY.md** - Detailed testing instructions
3. **extract-case-study-inputs.js** - Helper to extract inputs
4. **case_study.txt** - Extracted text from the .docx file

## Next Steps

1. Ensure Node.js 20+ is installed
2. Create `.env` file with `OPENAI_API_KEY`
3. Run `npm install && npm run build`
4. Execute `./test-case-study.sh` or follow manual instructions
5. Review output in `outputs/` directory
