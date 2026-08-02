/**
 * Given a component's detected dependencies, produce the jest mocks, extra
 * imports, and a `renderWithProviders` helper so generated tests actually MOUNT
 * a real screen instead of throwing on useNavigation / useSelector / useQuery.
 *
 * Returns:
 *   imports  : extra import lines (before the component import)
 *   mocks    : jest.mock(...) blocks + mock state decls (after imports)
 *   helper   : the renderWithProviders function (or '')
 *   renderFn : 'render' | 'renderWithProviders'  — what blocks should call
 *   notes    : caveats to surface once at the top of the file
 */
function generateProviders(model) {
  const d = model.deps || {};
  const imports = [];
  const mocks = [];
  const wrappers = []; // provider components wrapping {children}, innermost last
  const notes = [];

  // --- react-navigation: mock the hooks (no NavigationContainer needed) ----
  if (d.navigation) {
    const methods = new Set(['navigate', 'goBack', 'push', 'setOptions', 'addListener', ...(d.navMethods || [])]);
    const navMock = [...methods].map((m) => `${m}: ${m === 'navigate' ? 'mockNavigate' : m === 'goBack' ? 'mockGoBack' : 'jest.fn()'}`).join(', ');
    mocks.push(`const mockNavigate = jest.fn();`);
    mocks.push(`const mockGoBack = jest.fn();`);
    if (d.usesRoute) {
      const params = (d.routeParams || []).map((p) => `${p}: 'test-${p}'`).join(', ');
      mocks.push(`let mockRouteParams = { ${params} };${params ? '' : ' // TODO: add route params your screen reads'}`);
    }
    mocks.push(
      `jest.mock('@react-navigation/native', () => ({\n` +
      `  ...jest.requireActual('@react-navigation/native'),\n` +
      `  useNavigation: () => ({ ${navMock} }),\n` +
      (d.usesRoute ? `  useRoute: () => ({ params: mockRouteParams }),\n` : '') +
      `}));`
    );
  }

  // --- redux: mock react-redux so no store wiring is required ---------------
  if (d.redux) {
    mocks.push(`let mockState = {}; // TODO: shape this to satisfy your selectors`);
    mocks.push(`const mockDispatch = jest.fn();`);
    mocks.push(
      `jest.mock('react-redux', () => ({\n` +
      `  useSelector: (selector) => selector(mockState),\n` +
      `  useDispatch: () => mockDispatch,\n` +
      `}));`
    );
    notes.push('redux is mocked — set `mockState` to match what your selectors read.');
  }

  // --- react-query: real provider (stops "No QueryClient set") --------------
  if (d.reactQuery) {
    const pkg = d.reactQuerySource || '@tanstack/react-query';
    imports.push(`import { QueryClient, QueryClientProvider } from '${pkg}';`);
    mocks.push(`const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });`);
    wrappers.push({ open: `<QueryClientProvider client={queryClient}>`, close: `</QueryClientProvider>` });
    notes.push('react-query provider is wired, but the query fn still runs — mock the fetch/network for stable data.');
  }

  // --- context providers ----------------------------------------------------
  for (const ctx of d.contexts || []) {
    if (ctx.source) imports.push(`import { ${ctx.name} } from '${ctx.source}'; // TODO: fix path if your test dir differs`);
    wrappers.push({ open: `<${ctx.name}.Provider value={{}}>`, close: `</${ctx.name}.Provider>`, todo: ctx.name });
  }
  if ((d.contexts || []).length) notes.push('context providers use empty values — fill them to match what components read.');

  if (d.zustand) notes.push('zustand store detected — if a test needs specific store state, set it via your store\'s setState before render.');
  if (d.apollo) {
    imports.push(`import { MockedProvider } from '@apollo/client/testing';`);
    wrappers.push({ open: `<MockedProvider mocks={[]} addTypename={false}>`, close: `</MockedProvider>` });
    notes.push('Apollo MockedProvider is wired with empty mocks — add mocked queries for real data.');
  }
  if (d.swr) {
    imports.push(`import { SWRConfig } from 'swr';`);
    wrappers.push({ open: `<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>`, close: `</SWRConfig>` });
  }

  // Compose the wrapper helper if any provider is needed.
  let helper = '';
  let renderFn = 'render';
  if (wrappers.length) {
    renderFn = 'renderWithProviders';
    const open = wrappers.map((w) => '      ' + w.open).join('\n');
    const close = wrappers.slice().reverse().map((w) => '      ' + w.close).join('\n');
    helper =
      `const renderWithProviders = (ui, options) =>\n` +
      `  render(\n` +
      open + '\n' +
      `        {ui}\n` +
      close + '\n' +
      `    , options);`;
  }

  return {
    imports: imports.join('\n'),
    mocks: mocks.join('\n\n'),
    helper,
    renderFn,
    notes,
    hasAny: !!(d.navigation || d.redux || d.reactQuery || d.contexts?.length || d.apollo || d.swr || d.zustand),
  };
}

module.exports = { generateProviders };
