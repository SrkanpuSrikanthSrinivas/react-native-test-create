const fs = require('fs');
const path = require('path');
const { analyze } = require('./analyzer/extract');
const { planTests } = require('./planner/test-plan');
const { generateJest } = require('./generators/unit-jest');
const { generateLocatorMap, generateMaestroFlow } = require('./generators/e2e-maestro');
const { augmentPlan } = require('./llm/augment');

/**
 * Full pipeline for a single source file:
 *   parse -> ComponentModel[] -> plan -> (optional AI) -> generated artifacts
 * Returns an in-memory result; the CLI decides what to write to disk.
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

    results.push({
      model,
      plan,
      augmented: aug.augmented,
      artifacts: {
        [`${base}.test.tsx`]: generateJest(model, plan),
        [`${base}.locators.ts`]: generateLocatorMap(model),
        [`${base}.flow.yaml`]: generateMaestroFlow(model, plan),
      },
    });
  }
  return results;
}

module.exports = { forge, analyze, planTests };
