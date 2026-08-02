const { parseSource } = require('../analyzer/parse');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');

/**
 * Fill the `// TODO` assertions in generated test blocks using Claude.
 *
 * Design guarantees:
 *  - Only blocks that still contain a TODO are sent (render tests etc. are left
 *    alone). Fewer tokens, and we never overwrite complete scaffolds.
 *  - The block's SIGNATURE is not touched here — it reflects the deterministic
 *    scaffold. So an AI-filled test reads as "edited" on later runs and is
 *    preserved by the merger (the model never rewrites reviewed assertions).
 *  - Every returned body is validated (must parse as a single test() call) before
 *    it's accepted. Anything malformed falls back to the scaffold.
 *  - Any failure (no key, network, bad JSON) degrades gracefully to scaffolds.
 *
 * `opts.callModel(prompt, opts) -> Promise<string>` is injectable for testing;
 * the default hits the Anthropic Messages API.
 */
async function fillAssertions({ model, source, blocks, opts = {} }) {
  const targets = blocks.filter((b) => /TODO/.test(b.text));
  if (!targets.length) return { blocks, filled: 0, reason: 'nothing to fill' };

  const call = opts.callModel || defaultCall;
  if (!opts.callModel && !process.env.ANTHROPIC_API_KEY) {
    return { blocks, filled: 0, reason: 'no ANTHROPIC_API_KEY' };
  }

  let raw;
  try {
    raw = await call(buildPrompt(model, source, targets), opts);
  } catch (e) {
    return { blocks, filled: 0, error: e.message };
  }

  const fills = parseFills(raw);
  let filled = 0;
  const out = blocks.map((b) => {
    const body = fills[b.id];
    if (body && isValidTest(body)) {
      filled++;
      return { ...b, text: reindent(body) }; // sig intentionally preserved
    }
    return b;
  });
  return { blocks: out, filled };
}

function buildPrompt(model, source, targets) {
  const scaffolds = targets
    .map((b) => `--- id: ${b.id} ---\n${b.text}`)
    .join('\n\n');
  return [
    'You are a senior React Native test engineer using @testing-library/react-native.',
    'Below is a component and several scaffolded Jest tests, each with a `// TODO`.',
    'Complete each test by replacing the TODO with concrete assertions.',
    '',
    'STRICT RULES:',
    '- Keep each test() title and async signature EXACTLY as given.',
    '- Use existing mocks already in scope (mockNavigate, mockGoBack, mockDispatch,',
    '  mockState, callback jest.fn()s) — do NOT add imports or re-declare them.',
    '- Prefer screen.getByTestId / findByTestId with the testIDs shown in the component.',
    '- Assert observable outcomes: rendered text/elements, mock calls with args, state changes.',
    '- Return STRICT JSON only, no markdown: {"fills": {"<id>": "<full test() code>"}}',
    '- Each value must be a complete `test(\'…\', async () => { … });` call, 2-space indented.',
    '',
    'COMPONENT SOURCE:',
    source,
    '',
    'MODEL (targets/locators):',
    JSON.stringify({ name: model.name, locators: model.locators, interactions: model.interactions, props: model.props }, null, 2),
    '',
    'SCAFFOLDS TO COMPLETE:',
    scaffolds,
  ].join('\n');
}

function parseFills(text) {
  if (!text) return {};
  const cleaned = String(text).replace(/```json|```/g, '').trim();
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj.fills === 'object' ? obj.fills : {};
  } catch {
    return {};
  }
}

/** A returned body is only accepted if it parses as exactly one test/it call. */
function isValidTest(body) {
  let ast;
  try {
    ast = parseSource(body);
  } catch {
    return false;
  }
  let calls = 0;
  let ok = false;
  traverse(ast, {
    CallExpression(p) {
      const c = p.node.callee;
      const root = t.isIdentifier(c) ? c.name
        : t.isMemberExpression(c) && t.isIdentifier(c.object) ? c.object.name : null;
      if ((root === 'test' || root === 'it') && p.parentPath.isExpressionStatement()) {
        calls++; ok = true;
      }
    },
  });
  return ok && calls === 1;
}

/** Normalize to a 2-space base indent so the block sits inside describe(). */
function reindent(body) {
  const lines = body.replace(/\t/g, '  ').split('\n');
  // Find minimum indentation of non-empty lines and shift so the first is 2 spaces.
  const nonEmpty = lines.filter((l) => l.trim());
  const min = Math.min(...nonEmpty.map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => (l.trim() ? '  ' + l.slice(min) : '')).join('\n').replace(/\s+$/, '');
}

/** Default transport: Anthropic Messages API. */
async function defaultCall(prompt, opts = {}) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: opts.model || 'claude-sonnet-4-6',
      max_tokens: 4000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const data = await res.json();
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

module.exports = { fillAssertions, isValidTest, reindent, parseFills };
