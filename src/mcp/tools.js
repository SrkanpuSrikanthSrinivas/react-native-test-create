const fs = require('fs');
const path = require('path');
const { analyze } = require('../analyzer/extract');
const { planTests } = require('../planner/test-plan');
const { generateJest } = require('../generators/unit-jest');
const { generateLocatorMap, generateMaestroFlow } = require('../generators/e2e-maestro');
const { findGaps, applyFixes } = require('../locators/gap');

/**
 * Transport-agnostic tool implementations. Each returns an MCP-shaped result
 * ({ content: [...], isError? }). The server file only wires these to the SDK,
 * so the logic here is unit-testable with plain node.
 *
 * Source can be provided inline (`source` + `filename`) or by `path`. Inline is
 * the agent path (Papio hands over a buffer); path is the human/CI path.
 */

function loadSource({ source, filename, path: p }) {
  if (source != null) return { code: source, name: filename || 'Component.tsx' };
  if (p) return { code: fs.readFileSync(p, 'utf8'), name: path.basename(p) };
  throw new Error('Provide either `source` (+ optional `filename`) or `path`.');
}

function json(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] };
}
function errored(message) {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

/** analyze_component — return the structured ComponentModel(s). */
function analyzeComponent(args) {
  try {
    const { code, name } = loadSource(args);
    return json({ file: name, components: analyze(code, name) });
  } catch (e) {
    return errored(e.message);
  }
}

/** forge_tests — full pipeline: model -> plan -> generated artifacts. */
function forgeTests(args) {
  try {
    const { code, name } = loadSource(args);
    const base = name.replace(/\.(t|j)sx?$/, '');
    const out = analyze(code, name).map((model) => {
      const plan = planTests(model);
      return {
        component: model.name,
        plan: { counts: plan.counts, intents: plan.intents },
        artifacts: {
          [`${base}.test.tsx`]: generateJest(model, plan),
          [`${base}.locators.ts`]: generateLocatorMap(model),
          [`${base}.flow.yaml`]: generateMaestroFlow(model, plan),
        },
      };
    });
    return json({ file: name, results: out });
  } catch (e) {
    return errored(e.message);
  }
}

/** locator_gaps — report (and optionally return fixed source) for missing testIDs. */
function locatorGaps(args) {
  try {
    const { code, name } = loadSource(args);
    const { gaps } = findGaps(code, name);
    const payload = { file: name, gapCount: gaps.length, gaps };
    if (args.fix && gaps.length) payload.fixedSource = applyFixes(code, gaps);
    return json(payload);
  } catch (e) {
    return errored(e.message);
  }
}

module.exports = { analyzeComponent, forgeTests, locatorGaps, loadSource };
