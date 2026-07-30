const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const { parseSource } = require('./parse');

// Event props that imply user interaction on RN elements.
const INTERACTION_PROPS = new Set([
  'onPress', 'onLongPress', 'onChangeText', 'onChange', 'onSubmitEditing',
  'onEndEditing', 'onFocus', 'onBlur', 'onScroll', 'onValueChange',
]);

// Hooks that imply asynchronous / side-effecting behavior.
const ASYNC_HINTS = ['fetch', 'axios', 'await', 'Promise'];

/**
 * Analyze one RN source file and return a structured ComponentModel array
 * (a file can export more than one component).
 */
function analyze(code, filename = 'Component.tsx') {
  const ast = parseSource(code);
  const components = [];
  const propTypes = collectPropInterfaces(ast);

  traverse(ast, {
    // function Foo() {}  and  export function Foo() {}
    FunctionDeclaration(path) {
      if (isComponentName(path.node.id?.name)) {
        components.push(buildModel(path, path.node.id.name, propTypes, filename));
      }
    },
    // const Foo = () => {}  /  const Foo = function(){}
    VariableDeclarator(path) {
      const name = path.node.id?.name;
      const init = path.node.init;
      if (
        isComponentName(name) &&
        init &&
        (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))
      ) {
        const fnPath = path.get('init');
        components.push(buildModel(fnPath, name, propTypes, filename));
      }
    },
  });

  return components;
}

function isComponentName(name) {
  return typeof name === 'string' && /^[A-Z]/.test(name);
}

/** Grab TS interfaces / type aliases so we can read prop names + optionality. */
function collectPropInterfaces(ast) {
  const map = {};
  traverse(ast, {
    TSInterfaceBody(path) {
      const parent = path.parent;
      if (t.isTSInterfaceDeclaration(parent)) {
        map[parent.id.name] = readMembers(path.node.body);
      }
    },
    TSTypeAliasDeclaration(path) {
      if (t.isTSTypeLiteral(path.node.typeAnnotation)) {
        map[path.node.id.name] = readMembers(path.node.typeAnnotation.members);
      }
    },
  });
  return map;
}

function readMembers(members) {
  return members
    .filter((m) => t.isTSPropertySignature(m) && m.key)
    .map((m) => ({
      name: m.key.name || m.key.value,
      optional: !!m.optional,
      isFunction: !!(m.typeAnnotation && t.isTSFunctionType(m.typeAnnotation.typeAnnotation)),
    }));
}

function buildModel(fnPath, name, propTypes, filename) {
  const model = {
    name,
    filename,
    props: [],
    propsLine: fnPath.node.params[0]?.loc?.start.line ?? fnPath.node.loc?.start.line ?? null,
    state: [],        // { setter, initial, line }
    effects: 0,
    effectLines: [],
    handlers: [],     // named callbacks: handleSubmit, etc. { name, async, line, endLine }
    interactions: [], // { element, prop, target, meta, line }
    locators: [],     // { testID, a11yLabel, element, line }
    branches: [],     // conditional render sites { kind, source, line }
    async: false,
    validation: false,
    imports: new Set(),
  };

  extractProps(fnPath, propTypes, model);
  extractHooksAndHandlers(fnPath, model);
  extractJSX(fnPath, model);
  model.imports = Array.from(model.imports);
  return model;
}

/** Read destructured props off the component's first parameter + TS type. */
function extractProps(fnPath, propTypes, model) {
  const param = fnPath.node.params[0];
  if (!param) return;

  // Names actually destructured in the signature.
  const destructured = [];
  const defaults = {};
  if (t.isObjectPattern(param)) {
    for (const p of param.properties) {
      if (t.isObjectProperty(p)) {
        const key = p.key.name;
        if (t.isAssignmentPattern(p.value)) {
          destructured.push(key);
          defaults[key] = true;
        } else {
          destructured.push(key);
        }
      }
    }
  }

  // Merge with TS interface if the param is typed.
  let typed = [];
  const ann = param.typeAnnotation?.typeAnnotation;
  if (ann && t.isTSTypeReference(ann) && propTypes[ann.typeName.name]) {
    typed = propTypes[ann.typeName.name];
  }

  const names = new Set([...destructured, ...typed.map((x) => x.name)]);
  model.props = Array.from(names).map((n) => {
    const meta = typed.find((x) => x.name === n) || {};
    return {
      name: n,
      optional: meta.optional ?? false,
      hasDefault: !!defaults[n],
      isCallback: meta.isFunction || /^on[A-Z]/.test(n),
    };
  });
}

function extractHooksAndHandlers(fnPath, model) {
  fnPath.traverse({
    CallExpression(p) {
      const callee = p.node.callee;
      const cname = t.isIdentifier(callee) ? callee.name : null;

      if (cname === 'useState') {
        // const [x, setX] = useState(init)
        const decl = p.findParent((pp) => pp.isVariableDeclarator());
        let setter = null;
        if (decl && t.isArrayPattern(decl.node.id)) {
          setter = decl.node.id.elements[1]?.name || null;
        }
        model.state.push({
          setter,
          initial: p.node.arguments[0] ? true : false,
          line: p.node.loc?.start.line ?? null,
        });
      }
      if (cname === 'useEffect') {
        model.effects += 1;
        model.effectLines.push(p.node.loc?.start.line ?? null);
      }

      if (['fetch', 'axios'].includes(cname)) model.async = true;
    },
    AwaitExpression() {
      model.async = true;
    },
    // Named handler functions: const handleX = () => {} / async () => {}
    VariableDeclarator(p) {
      const id = p.node.id?.name;
      const init = p.node.init;
      if (
        id &&
        /^(handle|on)[A-Z]/.test(id) &&
        init &&
        (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))
      ) {
        model.handlers.push({
          name: id,
          async: !!init.async,
          // Handler body span — edits anywhere inside count as touching it.
          line: init.loc?.start.line ?? null,
          endLine: init.loc?.end.line ?? null,
        });
        if (init.async) model.async = true;
      }
    },
  });

  // Heuristic: validation logic present if handlers reference includes/length/test/match/RegExp
  fnPath.traverse({
    MemberExpression(p) {
      const prop = p.node.property?.name;
      if (['includes', 'test', 'match', 'length'].includes(prop)) {
        model.validation = true;
      }
    },
  });
}

function extractJSX(fnPath, model) {
  fnPath.traverse({
    JSXOpeningElement(p) {
      const elName = jsxName(p.node.name);
      let testID = null;
      let a11y = null;
      // Input metadata used to synthesize realistic values in generated tests.
      const meta = { keyboardType: null, secure: false, placeholder: null };
      const localInteractions = [];

      for (const attr of p.node.attributes) {
        if (!t.isJSXAttribute(attr) || !attr.name) continue;
        const an = attr.name.name;
        if (an === 'testID') testID = literal(attr.value);
        if (an === 'accessibilityLabel') a11y = literal(attr.value);
        if (an === 'keyboardType') meta.keyboardType = literal(attr.value);
        if (an === 'secureTextEntry') meta.secure = attr.value === null ? true : literal(attr.value) !== false;
        if (an === 'placeholder') meta.placeholder = literal(attr.value);
        if (INTERACTION_PROPS.has(an)) {
          localInteractions.push({ element: elName, prop: an, target: testID });
        }
      }

      if (testID || a11y) {
        model.locators.push({ element: elName, testID, a11yLabel: a11y, line: p.node.loc?.start.line ?? null, endLine: p.node.loc?.end.line ?? null });
      }
      // Re-attach interactions to their element's testID now that we've read it.
      for (const it of localInteractions) {
        model.interactions.push({ ...it, target: testID || a11y || elName, meta, line: p.node.loc?.start.line ?? null, endLine: p.node.loc?.end.line ?? null });
      }
    },
    // Conditional render: {cond && <X/>} or {cond ? <A/> : <B/>}
    JSXExpressionContainer(p) {
      const expr = p.node.expression;
      if (t.isLogicalExpression(expr) && expr.operator === '&&') {
        model.branches.push({ kind: 'and', source: describe(expr.left), line: p.node.loc?.start.line ?? null });
      }
      if (t.isConditionalExpression(expr)) {
        model.branches.push({ kind: 'ternary', source: describe(expr.test), line: p.node.loc?.start.line ?? null });
      }
    },
  });
}

// ---- small helpers -------------------------------------------------------
function jsxName(node) {
  if (t.isJSXIdentifier(node)) return node.name;
  if (t.isJSXMemberExpression(node)) return `${jsxName(node.object)}.${node.property.name}`;
  return 'Unknown';
}
function literal(value) {
  if (!value) return true;
  if (t.isStringLiteral(value)) return value.value;
  if (t.isJSXExpressionContainer(value) && t.isStringLiteral(value.expression)) {
    return value.expression.value;
  }
  return null;
}
function describe(node) {
  if (t.isIdentifier(node)) return node.name;
  if (t.isMemberExpression(node)) return `${describe(node.object)}.${node.property?.name || ''}`;
  if (t.isBinaryExpression(node)) return `${describe(node.left)} ${node.operator} ${describe(node.right)}`;
  return 'condition';
}

module.exports = { analyze };
