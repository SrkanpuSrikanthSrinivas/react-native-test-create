const fs = require('fs');
const path = require('path');
const { analyze } = require('./analyzer/extract');
const { planTests } = require('./planner/test-plan');
const { generateBlocks, composeSuite } = require('./generators/unit-jest');
const { generateLocatorMap, generateMaestroFlow } = require('./generators/e2e-maestro');
const { augmentPlan } = require('./llm/augment');
const { fillAssertions } = require('./llm/fill-assertions');

/**
 * Full pipeline for a single source file:
 *   parse -> ComponentModel[] -> plan -> (optional AI) -> generated artifacts
 * Returns an in-memory result; the CLI decides what to write to disk.
 * `r.fresh` (the generated {preamble, describeLine, blocks}) is exposed so the
 * merge path reuses the exact same — possibly AI-filled — blocks.
 */
async function forge(filePath, opts = {}) {
  const code = fs.readFileSync(filePath, 'utf8');
  const base = path.basename(filePath).replace(/\.(t|j)sx?$/, '');
  const models = analyze(code, path.basename(filePath));
  const results = [];

  for (const model of models) {
    let plan = planTests(model);
    const aug = await augmentPlan(model, plan, opts);
    plan = aug.plan;

    const fresh = generateBlocks(model, plan);
    let filledCount = 0;
    if (opts.ai) {
      const res = await fillAssertions({ model, source: code, blocks: fresh.blocks, opts });
      fresh.blocks = res.blocks;
      filledCount = res.filled;
    }

    results.push({
      model,
      plan,
      augmented: aug.augmented,
      filled: filledCount,
      fresh,
      artifacts: {
        [`${base}.test.tsx`]: composeSuite(fresh),
        [`${base}.locators.ts`]: generateLocatorMap(model),
        [`${base}.flow.yaml`]: generateMaestroFlow(model, plan),
      },
    });
  }
  return results;
}

module.exports = { forge, analyze, planTests };
