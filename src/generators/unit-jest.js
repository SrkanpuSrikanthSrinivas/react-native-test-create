/**
 * Emit a Jest + @testing-library/react-native suite from a test plan.
 * Unit + component tiers become RNTL tests. Each intent becomes a `test()`
 * with an assertion scaffold plus an inline rationale comment, so the human
 * fills in specifics rather than starting from a blank file.
 */
const { inferValue } = require('./field-values');
const { generateProviders } = require('./providers');

const crypto = require('crypto');

// A stable signature of a test block, robust to reformatting (whitespace is
// collapsed) but sensitive to real token changes. Used to tell an untouched
// scaffold from one a human has edited.
function signature(text) {
  return crypto.createHash('sha1').update(text.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 8);
}

// Build the file's structural pieces so the merger can work per-block.
//   preamble : imports + mocks + providers + makeProps (before `describe`)
//   describe : the describe() opening line
//   blocks   : [{ id, text, sig }]  — text is the marker-less test() call
function generateBlocks(model, plan) {
  const importPath = `./${model.name}`;
  const testIDs = model.locators.filter((l) => l.testID).map((l) => l.testID);
  const callbacks = model.props.filter((p) => p.isCallback).map((p) => p.name);
  const prov = generateProviders(model);

  const head = [
    `import React from 'react';`,
    `import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';`,
  ];
  if (prov.imports) head.push(prov.imports);
  head.push(`import { ${model.name} } from '${importPath}';`);

  const parts = [];
  if (prov.notes.length) parts.push(prov.notes.map((n) => `// NOTE: ${n}`).join('\n'));
  parts.push(head.join('\n'));
  if (prov.mocks) parts.push(prov.mocks);
  if (prov.helper) parts.push(prov.helper);
  parts.push(defaultPropsBlock(model));
  const preamble = parts.join('\n\n');

  const blocks = plan.intents
    .filter((i) => i.tier !== 'e2e')
    .map((intent) => {
      const text = renderTest(intent, model, testIDs, callbacks, prov.renderFn);
      return { id: intent.id, text, sig: signature(text), rationale: intent.rationale };
    });

  return { preamble, describeLine: `describe('${model.name}', () => {`, blocks };
}

// Render one block with its marker comment (id + signature) and rationale.
function renderMarkedBlock(block) {
  const rationale = block.rationale ? `  // ${block.rationale}\n` : '';
  return `  // @forge ${block.id} sig:${block.sig}\n${rationale}${block.text}`;
}

function composeSuite(fresh) {
  return (
    fresh.preamble + '\n\n' + fresh.describeLine + '\n' +
    fresh.blocks.map(renderMarkedBlock).join('\n\n') +
    '\n});\n'
  );
}

function generateJest(model, plan) {
  return composeSuite(generateBlocks(model, plan));
}

function defaultPropsBlock(model) {
  const entries = model.props.map((p) => {
    if (p.isCallback) return `  ${p.name}: jest.fn(),`;
    // Give string-ish data props a plausible value inferred from their name.
    if (/name|email|title|label|role|category|city|query/i.test(p.name)) {
      return `  ${p.name}: '${inferValue({ target: p.name })}',`;
    }
    return `  ${p.name}: undefined,`;
  });
  return `const makeProps = (overrides = {}) => ({\n${entries.join('\n')}\n  ...overrides,\n});`;
}

function renderTest(intent, model, testIDs, callbacks, renderFn = 'render') {
  const R = renderFn;
  const b = [];
  b.push(`  test('${escape(intent.title)}', async () => {`);

  switch (true) {
    case intent.id === 'render':
      b.push(`    ${R}(<${model.name} {...makeProps()} />);`);
      testIDs.slice(0, 3).forEach((id) =>
        b.push(`    expect(screen.getByTestId('${id}')).toBeTruthy();`)
      );
      break;

    case intent.id === 'default-props':
      b.push(`    // Omit the defaulted prop(s): ${intent.targets.join(', ')}`);
      b.push(`    const props = makeProps();`);
      intent.targets.forEach((tgt) => b.push(`    delete props.${tgt};`));
      b.push(`    ${R}(<${model.name} {...props} />);`);
      b.push(`    // TODO: assert the default-driven output`);
      b.push(`    expect(screen.getByTestId('${testIDs[0] || 'root'}')).toBeTruthy();`);
      break;

    case intent.id.startsWith('interaction-'): {
      const target = intent.targets[0];
      const prop = intent.id.split('-').pop();
      const evt = eventFor(prop);
      const interaction = model.interactions.find((i) => i.target === target && i.prop === prop) || { target };
      const arg = prop === 'onChangeText' ? `, '${inferValue(interaction)}'` : '';
      b.push(`    ${R}(<${model.name} {...makeProps()} />);`);
      b.push(`    fireEvent.${evt}(screen.getByTestId('${target}')${arg});`);
      b.push(`    // TODO: assert resulting state / callback / UI change`);
      break;
    }

    case intent.id.startsWith('callback-'): {
      const cb = intent.targets[0];
      b.push(`    const ${cb} = jest.fn().mockResolvedValue(undefined);`);
      b.push(`    ${R}(<${model.name} {...makeProps({ ${cb} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    await waitFor(() => expect(${cb}).toHaveBeenCalled());`);
      b.push(`    // TODO: assert argument payload: expect(${cb}).toHaveBeenCalledWith(...)`);
      break;
    }

    case intent.id === 'validation':
      b.push(`    const onCb = jest.fn();`);
      b.push(`    ${R}(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'}: onCb })} />);`);
      b.push(`    // Submit with invalid input -> callback must NOT fire, error shown`);
      b.push(`    fireEvent.press(screen.getByTestId('${submitTarget(model)}'));`);
      b.push(`    expect(onCb).not.toHaveBeenCalled();`);
      break;

    case intent.id.startsWith('branch-'):
      b.push(`    // Falsy branch of "${intent.branch?.source}"`);
      b.push(`    const { queryByTestId, rerender } = ${R}(<${model.name} {...makeProps()} />);`);
      b.push(`    // TODO: assert the guarded element is absent by default`);
      b.push(`    // Then drive state to the truthy branch and assert it appears`);
      break;

    case intent.id === 'async-loading':
      b.push(`    let resolve;`);
      b.push(`    const ${callbacks[0] || 'onSubmit'} = jest.fn(() => new Promise((r) => { resolve = r; }));`);
      b.push(`    ${R}(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    ${loadingAssert(model)}`);
      b.push(`    resolve && resolve();`);
      break;

    case intent.id === 'async-error':
      b.push(`    const ${callbacks[0] || 'onSubmit'} = jest.fn().mockRejectedValue(new Error('boom'));`);
      b.push(`    ${R}(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    ${errorAssert(model)}`);
      break;

    case intent.id === 'navigation': {
      const methods = model.deps?.navMethods || [];
      const btn = model.interactions.find((i) => i.prop === 'onPress');
      b.push(`    ${R}(<${model.name} {...makeProps()} />);`);
      b.push(`    // NOTE: if the screen loads data first, seed it so the control renders`);
      if (btn) b.push(`    fireEvent.press(screen.getByTestId('${btn.target}'));`);
      if (methods.includes('goBack')) b.push(`    expect(mockGoBack).toHaveBeenCalled();`);
      else b.push(`    expect(mockNavigate).toHaveBeenCalled();`);
      b.push(`    // TODO: target the specific control that navigates, and assert the destination/args`);
      break;
    }

    default:
      b.push(`    ${R}(<${model.name} {...makeProps()} />);`);
      b.push(`    // TODO: implement — ${intent.rationale}`);
  }

  b.push(`  });`);
  return b.join('\n');
}

// --- domain-aware helpers -------------------------------------------------
function eventFor(prop) {
  if (prop === 'onChangeText') return 'changeText';
  if (prop === 'onPress' || prop === 'onLongPress') return 'press';
  return 'press';
}
function submitTarget(model) {
  const btn = model.interactions.find((i) => i.prop === 'onPress');
  return btn ? btn.target : 'submit-button';
}
function fillFormAndSubmit(b, model) {
  const inputs = model.interactions.filter((i) => i.prop === 'onChangeText');
  inputs.forEach((i) => {
    const val = inferValue(i);
    b.push(`    fireEvent.changeText(screen.getByTestId('${i.target}'), '${val}');`);
  });
  b.push(`    fireEvent.press(screen.getByTestId('${submitTarget(model)}'));`);
}
function loadingAssert(model) {
  const spin = model.locators.find((l) => /spin|load/i.test(l.testID || ''));
  return spin
    ? `await waitFor(() => expect(screen.getByTestId('${spin.testID}')).toBeTruthy());`
    : `// TODO: assert loading UI`;
}
function errorAssert(model) {
  const err = model.locators.find((l) => /err/i.test(l.testID || ''));
  return err
    ? `await waitFor(() => expect(screen.getByTestId('${err.testID}')).toBeTruthy());`
    : `// TODO: assert error UI`;
}
function escape(s) {
  return String(s).replace(/'/g, "\\'");
}

module.exports = { generateJest, generateBlocks, composeSuite, renderMarkedBlock, signature };
