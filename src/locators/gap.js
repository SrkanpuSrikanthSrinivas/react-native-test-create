const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const { parseSource } = require('../analyzer/parse');

/**
 * Find interactive / assertable JSX elements that lack a testID, suggest a
 * stable one derived from context, and (optionally) splice it into the source
 * WITHOUT reprinting the file (offset-based edit preserves all formatting).
 */

// Elements worth a testID even without a handler (you assert on them).
const ASSERTABLE = new Set(['TextInput', 'Text', 'Image', 'Switch', 'ActivityIndicator']);
const INTERACTION_PROPS = new Set([
  'onPress', 'onLongPress', 'onChangeText', 'onChange', 'onSubmitEditing', 'onValueChange',
]);

function findGaps(code, filename = 'Component.tsx') {
  const ast = parseSource(code);
  const gaps = [];
  const usedIds = new Set(); // avoid suggesting duplicates

  // Pre-scan existing testIDs so suggestions never collide with them.
  traverse(ast, {
    JSXAttribute(p) {
      if (p.node.name?.name === 'testID' && t.isStringLiteral(p.node.value)) {
        usedIds.add(p.node.value.value);
      }
    },
  });

  traverse(ast, {
    JSXOpeningElement(path) {
      const el = jsxName(path.node.name);
      let hasTestID = false;
      let interactive = false;
      let a11y = null;
      let placeholder = null;

      for (const attr of path.node.attributes) {
        if (!t.isJSXAttribute(attr) || !attr.name) continue;
        const an = attr.name.name;
        if (an === 'testID') hasTestID = true;
        if (an === 'accessibilityLabel') a11y = strVal(attr.value);
        if (an === 'placeholder') placeholder = strVal(attr.value);
        if (INTERACTION_PROPS.has(an)) interactive = true;
      }

      const assertable = ASSERTABLE.has(el);
      if (hasTestID || (!interactive && !assertable)) return;

      const childText = firstChildText(path.parentPath.node);
      const suggested = uniqueId(
        suggestId(el, { a11y, placeholder, childText }),
        usedIds
      );
      usedIds.add(suggested);

      gaps.push({
        element: el,
        reason: interactive ? 'interactive element without testID' : 'assertable element without testID',
        line: path.node.loc?.start.line ?? null,
        column: path.node.loc?.start.column ?? null,
        suggestedTestID: suggested,
        // Insert right after the element name identifier.
        insertOffset: path.node.name.end,
      });
    },
  });

  return { filename, gaps };
}

/**
 * Apply suggested testIDs to the source string. Edits are applied from the
 * highest offset down so earlier offsets stay valid.
 */
function applyFixes(code, gaps) {
  const sorted = [...gaps].sort((a, b) => b.insertOffset - a.insertOffset);
  let out = code;
  for (const g of sorted) {
    const insertion = ` testID="${g.suggestedTestID}"`;
    out = out.slice(0, g.insertOffset) + insertion + out.slice(g.insertOffset);
  }
  return out;
}

// --- naming heuristics ----------------------------------------------------
function suggestId(el, ctx) {
  // Priority: a11y label > placeholder > child text > element role.
  const base =
    ctx.a11y || ctx.placeholder || ctx.childText || elementRole(el);
  let slug = kebab(base);
  // Give inputs an "-input" suffix, buttons a "-button" suffix, when not obvious.
  if (el === 'TextInput' && !/input|field/.test(slug)) slug += '-input';
  if (/Touchable|Button|Pressable/.test(el) && !/button|btn|submit|cancel/.test(slug)) slug += '-button';
  if (el === 'ActivityIndicator' && !/load|spin/.test(slug)) slug = 'loading-spinner';
  return slug || elementRole(el);
}
function elementRole(el) {
  if (/Touchable|Pressable|Button/.test(el)) return 'button';
  return kebab(el.replace(/^(Touchable|RN)/, '')) || 'element';
}
function uniqueId(id, used) {
  if (!used.has(id)) return id;
  let i = 2;
  while (used.has(`${id}-${i}`)) i++;
  return `${id}-${i}`;
}

// --- small helpers --------------------------------------------------------
function jsxName(node) {
  if (t.isJSXIdentifier(node)) return node.name;
  if (t.isJSXMemberExpression(node)) return `${jsxName(node.object)}.${node.property.name}`;
  return 'Unknown';
}
function strVal(v) {
  if (t.isStringLiteral(v)) return v.value;
  if (t.isJSXExpressionContainer(v) && t.isStringLiteral(v.expression)) return v.expression.value;
  return null;
}
function firstChildText(elementNode) {
  if (!elementNode || !Array.isArray(elementNode.children)) return null;
  // Direct text first, then recurse (button labels live in a nested <Text/>).
  for (const c of elementNode.children) {
    if (t.isJSXText(c) && c.value.trim()) return c.value.trim();
  }
  for (const c of elementNode.children) {
    if (t.isJSXElement(c)) {
      const nested = firstChildText(c);
      if (nested) return nested;
    }
  }
  return null;
}
function kebab(s) {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
}

module.exports = { findGaps, applyFixes };
