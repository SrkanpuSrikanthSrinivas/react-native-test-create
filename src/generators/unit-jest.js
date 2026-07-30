/**
 * Emit a Jest + @testing-library/react-native suite from a test plan.
 * Unit + component tiers become RNTL tests. Each intent becomes a `test()`
 * with an assertion scaffold plus an inline rationale comment, so the human
 * fills in specifics rather than starting from a blank file.
 */
const { inferValue } = require('./field-values');

function generateJest(model, plan) {
  const importPath = `./${model.name}`;
  const testIDs = model.locators.filter((l) => l.testID).map((l) => l.testID);
  const callbacks = model.props.filter((p) => p.isCallback).map((p) => p.name);

  const lines = [];
  lines.push(`import React from 'react';`);
  lines.push(`import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';`);
  lines.push(`import { ${model.name} } from '${importPath}';`);
  lines.push('');
  lines.push(defaultPropsBlock(model));
  lines.push('');
  lines.push(`describe('${model.name}', () => {`);

  for (const intent of plan.intents.filter((i) => i.tier !== 'e2e')) {
    lines.push(renderTest(intent, model, testIDs, callbacks));
    lines.push('');
  }

  lines.push(`});`);
  return lines.join('\n');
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

function renderTest(intent, model, testIDs, callbacks) {
  const b = [];
  b.push(`  // ${intent.rationale}`);
  b.push(`  test('${escape(intent.title)}', async () => {`);

  switch (true) {
    case intent.id === 'render':
      b.push(`    render(<${model.name} {...makeProps()} />);`);
      testIDs.slice(0, 3).forEach((id) =>
        b.push(`    expect(screen.getByTestId('${id}')).toBeTruthy();`)
      );
      break;

    case intent.id === 'default-props':
      b.push(`    // Omit the defaulted prop(s): ${intent.targets.join(', ')}`);
      b.push(`    const props = makeProps();`);
      intent.targets.forEach((tgt) => b.push(`    delete props.${tgt};`));
      b.push(`    render(<${model.name} {...props} />);`);
      b.push(`    // TODO: assert the default-driven output`);
      b.push(`    expect(screen.getByTestId('${testIDs[0] || 'root'}')).toBeTruthy();`);
      break;

    case intent.id.startsWith('interaction-'): {
      const target = intent.targets[0];
      const prop = intent.id.split('-').pop();
      const evt = eventFor(prop);
      const interaction = model.interactions.find((i) => i.target === target && i.prop === prop) || { target };
      const arg = prop === 'onChangeText' ? `, '${inferValue(interaction)}'` : '';
      b.push(`    render(<${model.name} {...makeProps()} />);`);
      b.push(`    fireEvent.${evt}(screen.getByTestId('${target}')${arg});`);
      b.push(`    // TODO: assert resulting state / callback / UI change`);
      break;
    }

    case intent.id.startsWith('callback-'): {
      const cb = intent.targets[0];
      b.push(`    const ${cb} = jest.fn().mockResolvedValue(undefined);`);
      b.push(`    render(<${model.name} {...makeProps({ ${cb} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    await waitFor(() => expect(${cb}).toHaveBeenCalled());`);
      b.push(`    // TODO: assert argument payload: expect(${cb}).toHaveBeenCalledWith(...)`);
      break;
    }

    case intent.id === 'validation':
      b.push(`    const onCb = jest.fn();`);
      b.push(`    render(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'}: onCb })} />);`);
      b.push(`    // Submit with invalid input -> callback must NOT fire, error shown`);
      b.push(`    fireEvent.press(screen.getByTestId('${submitTarget(model)}'));`);
      b.push(`    expect(onCb).not.toHaveBeenCalled();`);
      break;

    case intent.id.startsWith('branch-'):
      b.push(`    // Falsy branch of "${intent.branch?.source}"`);
      b.push(`    const { queryByTestId, rerender } = render(<${model.name} {...makeProps()} />);`);
      b.push(`    // TODO: assert the guarded element is absent by default`);
      b.push(`    // Then drive state to the truthy branch and assert it appears`);
      break;

    case intent.id === 'async-loading':
      b.push(`    let resolve;`);
      b.push(`    const ${callbacks[0] || 'onSubmit'} = jest.fn(() => new Promise((r) => { resolve = r; }));`);
      b.push(`    render(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    ${loadingAssert(model)}`);
      b.push(`    resolve && resolve();`);
      break;

    case intent.id === 'async-error':
      b.push(`    const ${callbacks[0] || 'onSubmit'} = jest.fn().mockRejectedValue(new Error('boom'));`);
      b.push(`    render(<${model.name} {...makeProps({ ${callbacks[0] || 'onSubmit'} })} />);`);
      fillFormAndSubmit(b, model);
      b.push(`    ${errorAssert(model)}`);
      break;

    default:
      b.push(`    render(<${model.name} {...makeProps()} />);`);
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

module.exports = { generateJest };
