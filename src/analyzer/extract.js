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
  const importMap = collectImports(ast); // identifier -> source module

  traverse(ast, {
    // function Foo() {}  and  export function Foo() {}
    FunctionDeclaration(path) {
      if (isComponentName(path.node.id?.name)) {
        components.push(buildModel(path, path.node.id.name, propTypes, filename, importMap));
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
        components.push(buildModel(fnPath, name, propTypes, filename, importMap));
      }
    },
  });

  return components;
}

function isComponentName(name) {
  return typeof name === 'string' && /^[A-Z]/.test(name);
}

/** Map each imported identifier to its source module, for hook disambiguation. */
function collectImports(ast) {
  const map = {}; // localName -> source
  traverse(ast, {
    ImportDeclaration(path) {
      const source = path.node.source.value;
      for (const spec of path.node.specifiers) {
        if (spec.local?.name) map[spec.local.name] = source;
      }
    },
  });
  return map;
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

function buildModel(fnPath, name, propTypes, filename, importMap = {}) {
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
    deps: {           // external framework/library usage -> providers/mocks needed
      navigation: false, usesRoute: false, routeParams: [], navMethods: new Set(),
      redux: false, zustand: false, reactQuery: false, reactQuerySource: '@tanstack/react-query', apollo: false, swr: false,
      contexts: [],
    },
  };

  extractProps(fnPath, propTypes, model);
  extractHooksAndHandlers(fnPath, model);
  extractJSX(fnPath, model);
  detectDeps(fnPath, model, importMap);
  model.imports = Array.from(model.imports);
  model.deps.navMethods = Array.from(model.deps.navMethods);
  return model;
}

/**
 * Detect external libraries the component depends on, so generated tests can
 * supply the providers/mocks needed to mount without throwing. Uses both the
 * hook name and its import source (so useQuery from react-query vs @apollo/client
 * are told apart).
 */
function detectDeps(fnPath, model, importMap) {
  const d = model.deps;
  const from = (name) => importMap[name] || '';

  fnPath.traverse({
    CallExpression(p) {
      const callee = p.node.callee;
      const cname = t.isIdentifier(callee) ? callee.name : null;
      if (!cname) return;
      const src = from(cname);

      if (cname === 'useNavigation' || /@react-navigation/.test(src)) d.navigation = true;
      if (cname === 'useRoute') { d.navigation = true; d.usesRoute = true; }
      if (cname === 'useSelector' || cname === 'useDispatch' || src === 'react-redux') d.redux = true;
      if (cname === 'useContext') {
        const arg = p.node.arguments[0];
        if (t.isIdentifier(arg) && !d.contexts.some((c) => c.name === arg.name)) {
          d.contexts.push({ name: arg.name, source: from(arg.name) || null });
        }
      }
      if (cname === 'useSWR' || src === 'swr') d.swr = true;

      if (['useQuery', 'useMutation', 'useInfiniteQuery'].includes(cname)) {
        if (/@apollo\/client/.test(src)) d.apollo = true;
        else { d.reactQuery = true; d.reactQuerySource = src || '@tanstack/react-query'; }
      }
      // Zustand: a hook imported from 'zustand' or a use*Store hook.
      if (src === 'zustand' || /^use[A-Z].*Store$/.test(cname)) d.zustand = true;
    },
    // navigation.navigate(...) / navigation.goBack() and route.params.X
    MemberExpression(p) {
      const obj = p.node.object;
      const prop = p.node.property?.name;
      if (t.isIdentifier(obj) && obj.name === 'navigation' && prop) {
        d.navigation = true;
        d.navMethods.add(prop);
      }
      if (t.isIdentifier(obj) && obj.name === 'route' && prop === 'params') {
        d.usesRoute = true;
      }
      // route.params.someId
      if (
        t.isMemberExpression(obj) &&
        t.isIdentifier(obj.object) && obj.object.name === 'route' &&
        obj.property?.name === 'params' && prop
      ) {
        if (!d.routeParams.includes(prop)) d.routeParams.push(prop);
      }
    },
  });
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
