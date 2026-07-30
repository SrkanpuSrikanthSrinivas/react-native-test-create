# rn-test-forge

Analyze React Native component source and **forge** the tests it actually needs — unit, component, and device-level E2E — plus a locator map. The interesting part isn't the codegen; it's the *planner* that decides **which** tests a piece of functionality warrants.

```bash
npx rn-test-forge src/screens/LoginScreen.tsx            # dry run: show the plan
npx rn-test-forge src/screens/LoginScreen.tsx --out __tests__   # write files
npx rn-test-forge src/screens --out __tests__ --ai       # whole dir + LLM edge cases

npx rn-test-forge gaps src/screens/LoginScreen.tsx       # report missing testIDs (exit 1 if any)
npx rn-test-forge gaps src/screens --fix                 # inject stable testIDs in place

npx rn-test-forge diff                                   # plan only for components changed vs HEAD
npx rn-test-forge diff --staged                          # pre-commit: only staged changes
npx rn-test-forge diff --base main --out __tests__       # CI: changed vs main, regenerate suites
```

## Pipeline

```
source.tsx
   │
   ▼  @babel/parser + traverse
ComponentModel   ── props, useState, handlers, JSX interactions,
   │                testIDs / a11y labels, conditional branches,
   │                async + validation flags
   ▼  planner (deterministic rules)
TestPlan         ── intents: { id, tier, title, rationale, targets }
   │                tier ∈ unit | component | e2e
   ▼  (optional) Claude augmentation — adds edge cases only
   ▼  generators
   ├── <Name>.test.tsx     Jest + @testing-library/react-native
   ├── <Name>.locators.ts  single source of truth for testIDs
   └── <Name>.flow.yaml    Maestro happy-path flow
```

## The planner: how "what test to create" is decided

Each rule maps an observed fact to a test intent. This is the QA knowledge, encoded:

| Observed in the component | Test that gets planned | Tier |
|---|---|---|
| Component renders | render / smoke | unit |
| Required prop (no default, not a callback) | prop drives output | unit |
| Optional prop **with** default | default-path test (prop omitted) | unit |
| `onPress` / `onChangeText` on an element | interaction test on that testID | component |
| Callback prop (`onLogin`, `onSubmit`) | asserts callback fires w/ args | component |
| `cond && <X/>` or `a ? <A/> : <B/>` | both branch paths | component |
| `.includes/.length/.test/.match` in a handler | valid + invalid input boundaries | component |
| `await` / `fetch` / `axios` | loading + error state tests | component |
| interactive **and** has an outward callback | end-to-end happy path | e2e |

Deterministic by default — it never guesses. `--ai` hands the model + plan to Claude and asks **only** for additional domain edge cases (boundary values, a11y, race conditions); it can't restructure or remove what static analysis authorized. Same trust-by-default / smart-on-demand split as the reducer gate in toklite.

## Design decisions worth knowing

- **testID is the contract.** Locators come straight from `testID` / `accessibilityLabel` in the JSX. If an interactive element has none, that's a real gap — the roadmap flags it (and can auto-suggest one) rather than inventing a brittle path selector.
- **Tiers, not one bucket.** A `useState` toggle is a unit concern; a submit that calls an API is a component concern; a full login is E2E. The planner assigns tier so you don't run a simulator for something a render test covers.
- **Scaffolds with rationale, not blank files.** Every generated `test()` carries the *why* as a comment and a filled-in arrange/act, leaving only the domain assertion as a `TODO`. Faster to finish than to start cold, and honest about what the tool can't infer.

## Locator gaps (`gaps` command)

Because locators come straight from `testID`, an interactive element without one is a real hole — the tests either fall back to brittle queries or can't target it at all. `gaps` finds those elements and suggests a stable id derived from context, in priority order: `accessibilityLabel` → `placeholder` → nested label text → element role. `TouchableOpacity` wrapping `Save Changes` becomes `save-changes-button`; a `TextInput` with `placeholder="Display name"` becomes `display-name-input`.

- **Report** exits non-zero when gaps exist, so it drops into CI or a pre-commit hook.
- **`--fix`** injects the suggested `testID` by splicing at the AST node's offset — no reprint, so your formatting, comments, and quote style survive untouched. It's idempotent (a second run finds nothing) and collision-safe against ids already in the file.

## MCP server

`forge()`, the analyzer, and the gap detector are exposed as MCP tools over stdio, so an agent (or Papio) can request tests and locator fixes inline against live source — no disk round-trip. Every tool takes either inline `source` (the agent path) or a `path` (the human/CI path), and none of them write to disk; `locator_gaps` returns the fixed source as a string for the caller to apply.

| Tool | Purpose |
|---|---|
| `analyze_component` | Return the structured ComponentModel (read-only) |
| `forge_tests` | Full pipeline → Jest suite + locator map + Maestro flow as strings |
| `locator_gaps` | Missing-testID report; `fix:true` also returns injected source |

Register it with any MCP client (e.g. Claude Desktop, or your own agent):

```json
{
  "mcpServers": {
    "rn-test-forge": { "command": "npx", "args": ["-y", "rn-test-forge-mcp"] }
  }
}
```

Layering note vs. `mobile-automation-mcp`: that server drives a *device*; this one reasons about *source*. An agent flow chains them — `forge_tests` to author the plan and locators, then the device server to run the resulting Maestro/Detox flow.

## Coverage diff (`diff` command)

Regenerating every test on every commit is noise. `diff` re-plans **only the components you changed**, and within each one, marks **only the tests your edit actually touched** — by parsing `git diff --unified=0` into changed line ranges and intersecting them with each feature's AST span.

Edit one line inside `handleSubmit` and it flags the callback, validation, loading, error, and e2e tests — not the render or prop tests. Rename an input's `testID` and it flags that input's interaction test plus render — nothing else. A brand-new file comes back fully affected (nothing to diff against), so nothing is silently skipped.

Modes: default compares against `HEAD` (all uncommitted work); `--staged` compares the index (for a pre-commit hook); `--base <ref>` compares against a branch (for CI). Add `--out` to regenerate suites for just the changed files, `--all` to see skipped tests too, `--json` for tooling.

Pre-commit hook (`.husky/pre-commit` or `.git/hooks/pre-commit`):

```bash
#!/bin/sh
npx rn-test-forge diff --staged --out __tests__ && git add __tests__
```

## Roadmap

- ~~Locator gap report + `--fix`~~ ✓ shipped (`gaps`)
- ~~MCP server wrapper~~ ✓ shipped (`rn-test-forge-mcp`)
- ~~Feature-aware field values~~ ✓ shipped (`field-values.js`)
- ~~Coverage diff~~ ✓ shipped (`diff`)
- **Detox generator** alongside Maestro (`e2e-detox.js` slot already reserved).
- **Navigation awareness** — detect `navigation.navigate(...)` to plan cross-screen flows.
- **Snapshot + a11y audit** pass using RNTL's `toBeAccessible` helpers.

## Layout

```
bin/cli.js                 CLI (forge + gaps subcommands)
src/analyzer/parse.js      babel config
src/analyzer/extract.js    AST -> ComponentModel   (the hard part)
src/planner/test-plan.js   rules -> TestPlan        (the brain)
src/locators/gap.js        missing-testID detector + offset-based --fix
src/diff/git-diff.js       parse git diff into changed line ranges
src/diff/affected.js       intersect ranges with AST spans -> affected tests
src/generators/            plan -> files (unit-jest, e2e-maestro, field-values)
src/llm/augment.js         optional Claude pass
src/mcp/tools.js           transport-agnostic tool fns (unit-testable)
src/mcp/server.mjs         MCP stdio wiring
examples/                  LoginScreen, SettingsForm + features/ (6 varied)
```
