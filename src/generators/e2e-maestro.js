/**
 * Locator map + Maestro flow generators.
 * The locator map is a single source of truth other tests import, so a testID
 * rename touches one file. Maestro flow is a device-level happy path.
 */
const { inferValue } = require('./field-values');

function generateLocatorMap(model) {
  const map = {};
  for (const l of model.locators) {
    if (!l.testID && !l.a11yLabel) continue;
    const key = camel(l.testID || l.a11yLabel);
    map[key] = {
      testID: l.testID || null,
      accessibilityLabel: l.a11yLabel || null,
      element: l.element,
    };
  }
  return (
    `// Auto-generated locator map for ${model.name}. Import this everywhere\n` +
    `// instead of hardcoding testIDs, so renames stay in one place.\n` +
    `export const ${model.name}Locators = ${JSON.stringify(map, null, 2)} as const;\n`
  );
}

function generateMaestroFlow(model, plan) {
  const e2e = plan.intents.find((i) => i.tier === 'e2e');
  if (!e2e) return null;

  const lines = [];
  lines.push(`# Maestro flow — ${model.name} happy path (auto-generated)`);
  lines.push(`appId: com.yourapp.id # TODO: set your appId`);
  lines.push(`---`);
  lines.push(`- launchApp`);

  const inputs = model.interactions.filter((i) => i.prop === 'onChangeText');
  for (const inp of inputs) {
    const val = inferValue(inp);
    lines.push(`- tapOn:`);
    lines.push(`    id: "${inp.target}"`);
    lines.push(`- inputText: "${val}"`);
  }

  const submit = model.interactions.find((i) => i.prop === 'onPress');
  if (submit) {
    lines.push(`- tapOn:`);
    lines.push(`    id: "${submit.target}"`);
  }

  const err = model.locators.find((l) => /err/i.test(l.testID || ''));
  lines.push(`# Assert we advanced (or surfaced an error). Adjust to your app:`);
  if (err) {
    lines.push(`- assertNotVisible:`);
    lines.push(`    id: "${err.testID}"`);
  } else {
    lines.push(`- assertVisible: "Welcome" # TODO: post-login marker`);
  }
  return lines.join('\n');
}

function camel(s) {
  return String(s)
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .split(' ')
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
}

module.exports = { generateLocatorMap, generateMaestroFlow };
