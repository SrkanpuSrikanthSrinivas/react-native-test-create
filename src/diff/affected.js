/**
 * Given a ComponentModel, its plan, and the set of changed line ranges for the
 * file, decide which test intents are AFFECTED by the change. This is what turns
 * "regenerate everything" into "regenerate only what you touched".
 *
 * Each intent maps to the model feature(s) it exercises; if any of those
 * features' source lines intersect a changed range, the intent is affected.
 */

function touches(ranges, ...lines) {
  const pts = lines.filter((l) => typeof l === 'number');
  return pts.some((l) => ranges.some((r) => l >= r.start && l <= r.end));
}
function lineOf(list, pred) {
  return list.filter(pred).map((x) => x.line).filter((l) => l != null);
}

function tagAffected(model, plan, ranges) {
  const handlerLines = model.handlers.flatMap((h) => range(h.line, h.endLine));
  const jsxLines = model.locators.flatMap((l) => range(l.line, l.endLine));
  const anyChange = ranges.length > 0;

  const spanOf = (list, pred) => list.filter(pred).flatMap((x) => range(x.line, x.endLine));

  const intents = plan.intents.map((intent) => {
    let affected = false;

    if (intent.id === 'render') {
      // Render is affected if any JSX/locator line moved.
      affected = touches(ranges, ...jsxLines);
    } else if (intent.id === 'required-props' || intent.id === 'default-props') {
      affected = touches(ranges, model.propsLine);
    } else if (intent.id.startsWith('interaction-')) {
      const target = intent.targets[0];
      affected = touches(ranges, ...spanOf(model.interactions, (i) => i.target === target));
    } else if (intent.id.startsWith('callback-')) {
      // Callback fires from a handler; affected if any handler body changed.
      affected = touches(ranges, ...handlerLines);
    } else if (intent.id.startsWith('branch-')) {
      const src = intent.branch?.source;
      affected = touches(ranges, ...lineOf(model.branches, (b) => b.source === src));
    } else if (intent.id === 'validation') {
      affected = touches(ranges, ...handlerLines);
    } else if (intent.id === 'async-loading' || intent.id === 'async-error') {
      affected = touches(ranges, ...handlerLines, ...model.effectLines);
    } else if (intent.id === 'e2e-happy-path') {
      affected = touches(ranges, ...spanOf(model.interactions, () => true), ...handlerLines);
    } else {
      affected = anyChange;
    }

    return { ...intent, affected };
  });

  const affectedCount = intents.filter((i) => i.affected).length;
  return {
    ...plan,
    intents,
    affectedCount,
    // If we can't localize (e.g. brand-new file with no prior version), treat
    // all as affected so nothing is silently skipped.
    allAffected: affectedCount === intents.length,
  };
}

function range(a, b) {
  if (a == null) return [];
  if (b == null || b < a) return [a];
  const out = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

module.exports = { tagAffected };
