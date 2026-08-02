/**
 * The planner is the "brain": it converts a ComponentModel (facts about the
 * code) into a list of concrete test intents. Each rule encodes a QA heuristic
 * about WHICH test a given piece of functionality warrants.
 *
 * A test intent = { id, tier, title, rationale, targets }
 *   tier: 'unit' | 'component' | 'e2e'
 * The generators later turn intents into runnable code. The planner stays
 * framework-agnostic so the same plan can emit Jest, Detox, or Maestro.
 */

function planTests(model) {
  const intents = [];
  const add = (i) => intents.push({ ...i, component: model.name });

  // R1 — Every component gets a render/smoke test.
  add({
    id: 'render',
    tier: 'unit',
    title: `renders ${model.name} without crashing`,
    rationale: 'Baseline: component mounts with required props.',
    targets: model.locators.filter((l) => l.testID).map((l) => l.testID).slice(0, 1),
  });

  // R2 — Required (non-optional, non-default) props => a test asserting they drive output.
  const requiredProps = model.props.filter((p) => !p.optional && !p.hasDefault && !p.isCallback);
  if (requiredProps.length) {
    add({
      id: 'required-props',
      tier: 'unit',
      title: `honors required props (${requiredProps.map((p) => p.name).join(', ')})`,
      rationale: 'Required data props should be reflected in rendered output.',
      targets: requiredProps.map((p) => p.name),
    });
  }

  // R3 — Optional props with defaults => test the default path.
  const defaulted = model.props.filter((p) => p.hasDefault);
  if (defaulted.length) {
    add({
      id: 'default-props',
      tier: 'unit',
      title: `applies default values when optional props omitted`,
      rationale: `Defaults (${defaulted.map((p) => p.name).join(', ')}) must be exercised without the prop supplied.`,
      targets: defaulted.map((p) => p.name),
    });
  }

  // R4 — Each interaction handler => an interaction test.
  for (const it of dedupeBy(model.interactions, (x) => `${x.target}:${x.prop}`)) {
    add({
      id: `interaction-${slug(it.target)}-${it.prop}`,
      tier: 'component',
      title: `${it.prop} on ${it.target} triggers the expected behavior`,
      rationale: `Element ${it.target} wires ${it.prop}; user interaction must be covered.`,
      targets: [it.target],
    });
  }

  // R5 — Callback props (onLogin, onSubmit…) => assert they are invoked with args.
  const callbacks = model.props.filter((p) => p.isCallback);
  for (const cb of callbacks) {
    add({
      id: `callback-${cb.name}`,
      tier: 'component',
      title: `invokes ${cb.name} with correct arguments on success`,
      rationale: `${cb.name} is the component's outward contract; verify it fires with expected payload.`,
      targets: [cb.name],
    });
  }

  // R6 — Conditional render branches => one test per branch (both sides).
  for (const b of model.branches) {
    add({
      id: `branch-${slug(b.source)}`,
      tier: 'component',
      title: `conditionally renders based on "${b.source}"`,
      rationale: `${b.kind} branch on ${b.source} — cover both the truthy and falsy render paths.`,
      targets: [b.source],
      branch: b,
    });
  }

  // R7 — Validation logic present => valid + invalid input tests.
  if (model.validation) {
    add({
      id: 'validation',
      tier: 'component',
      title: 'blocks submission on invalid input and allows it when valid',
      rationale: 'Validation detected (includes/length/regex). Cover the invalid and valid boundaries.',
      targets: model.interactions.map((i) => i.target),
    });
  }

  // R8 — Async behavior => loading, success, and error state tests.
  if (model.async) {
    add({
      id: 'async-loading',
      tier: 'component',
      title: 'shows loading state while async work is in flight',
      rationale: 'Async detected (await/fetch). Assert the pending UI (spinner/disabled).',
      targets: model.locators.filter((l) => /spin|load/i.test(l.testID || '')).map((l) => l.testID),
    });
    add({
      id: 'async-error',
      tier: 'component',
      title: 'renders an error state when async work rejects',
      rationale: 'Async can fail; the rejection/catch path must be asserted.',
      targets: model.locators.filter((l) => /err/i.test(l.testID || '')).map((l) => l.testID),
    });
  }

  // R9 — Navigation: assert nav method fires on the triggering interaction.
  const navMethods = model.deps?.navMethods || [];
  if (model.deps?.navigation && navMethods.length) {
    add({
      id: 'navigation',
      tier: 'component',
      title: `navigates (${navMethods.join(', ')}) on the expected interaction`,
      rationale: `Screen calls navigation.${navMethods.join('/')} — assert it fires from the right control.`,
      targets: model.interactions.map((i) => i.target),
    });
  }

  // R10 — A happy-path E2E flow if the component is interactive (locators + a callback).
  if (model.interactions.length && callbacks.length) {
    add({
      id: 'e2e-happy-path',
      tier: 'e2e',
      title: `end-to-end happy path through ${model.name}`,
      rationale: 'Interactive screen with an outward callback — worth a device-level flow.',
      targets: model.interactions.map((i) => i.target),
    });
  }

  return {
    component: model.name,
    file: model.filename,
    counts: countByTier(intents),
    intents,
  };
}

function countByTier(intents) {
  return intents.reduce((acc, i) => {
    acc[i.tier] = (acc[i.tier] || 0) + 1;
    return acc;
  }, {});
}
function dedupeBy(arr, keyFn) {
  const seen = new Set();
  return arr.filter((x) => {
    const k = keyFn(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function slug(s) {
  return String(s || 'x').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
}

module.exports = { planTests };
