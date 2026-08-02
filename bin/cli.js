#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { program } = require('commander');
const { forge } = require('../src/index');
const { findGaps, applyFixes } = require('../src/locators/gap');
const { analyze } = require('../src/analyzer/extract');
const { planTests } = require('../src/planner/test-plan');
const { changedFiles, changedLines, isRepo } = require('../src/diff/git-diff');
const { tagAffected } = require('../src/diff/affected');
const { mergeTestFile } = require('../src/merge/merge-tests');

program
  .name('rn-test-forge')
  .description('Analyze React Native components and forge unit + functional tests');

// ---- forge (default) -----------------------------------------------------
program
  .command('forge', { isDefault: true })
  .description('generate unit + functional tests + locators for a component')
  .argument('<path>', 'component file or directory')
  .option('-o, --out <dir>', 'write generated files next to source (default: dry run)')
  .option('--ai', 'use Claude to augment the plan with edge cases (needs ANTHROPIC_API_KEY)')
  .option('--model <name>', 'model for --ai', 'claude-sonnet-4-6')
  .option('--json', 'print the raw plan as JSON')
  .option('--prune', 'when merging, drop tests whose feature no longer exists')
  .action(async (target, opts) => {
    const files = collectFiles(target);
    if (!files.length) return fail('No .tsx/.jsx component files found at ' + target);
    for (const file of files) {
      for (const r of await forge(file, opts)) {
        if (opts.json) { console.log(JSON.stringify(r.plan, null, 2)); continue; }
        printPlan(file, r);
        if (opts.out) writeArtifacts(file, r, opts.out, opts);
      }
    }
  });

// ---- gaps ----------------------------------------------------------------
program
  .command('gaps')
  .description('report interactive/assertable elements missing a testID')
  .argument('<path>', 'component file or directory')
  .option('--fix', 'inject suggested testIDs into the source (formatting preserved)')
  .option('--json', 'print gaps as JSON')
  .action((target, opts) => {
    const files = collectFiles(target);
    if (!files.length) return fail('No .tsx/.jsx component files found at ' + target);
    let total = 0;
    for (const file of files) {
      const code = fs.readFileSync(file, 'utf8');
      const { gaps } = findGaps(code, path.basename(file));
      total += gaps.length;
      if (opts.json) { console.log(JSON.stringify({ file, gaps }, null, 2)); continue; }
      reportGaps(file, gaps);
      if (opts.fix && gaps.length) {
        fs.writeFileSync(file, applyFixes(code, gaps));
        console.log(`  \x1b[32m✎ injected ${gaps.length} testID(s) into ${path.basename(file)}\x1b[0m`);
      }
    }
    if (!opts.json) {
      console.log(
        `\n${total === 0 ? '\x1b[32m✓ no locator gaps\x1b[0m' : `\x1b[33m${total} gap(s)\x1b[0m` +
        (opts.fix ? ' fixed' : ' — run with --fix to inject')}`
      );
    }
    if (total > 0 && !opts.fix) process.exitCode = 1; // CI-friendly
  });

// ---- diff ----------------------------------------------------------------
program
  .command('diff')
  .description('plan tests only for components changed in git (pre-commit / CI)')
  .option('--staged', 'compare staged changes (git diff --cached) — for pre-commit hooks')
  .option('--base <ref>', 'compare against a ref/branch (git diff <ref>) — for CI')
  .option('-o, --out <dir>', 'write regenerated suites for changed files')
  .option('--all', 'show unaffected tests too, not just the ones your change touched')
  .option('--json', 'print as JSON')
  .action(async (opts) => {
    if (!isRepo()) return fail('Not a git repository. `diff` needs git history to compare against.');
    const files = changedFiles(opts);
    if (!files.length) {
      console.log('\x1b[32m✓ no changed component files\x1b[0m');
      return;
    }
    const report = [];
    for (const file of files) {
      let code;
      try { code = fs.readFileSync(file, 'utf8'); } catch { continue; }
      const ranges = changedLines(file, opts);
      for (const model of analyze(code, path.basename(file))) {
        const tagged = tagAffected(model, planTests(model), ranges);
        report.push({ file, model, plan: tagged });
      }
    }
    if (opts.json) { console.log(JSON.stringify(report.map(stripModel), null, 2)); return; }

    let totalAffected = 0;
    for (const r of report) {
      const affected = r.plan.intents.filter((i) => i.affected);
      totalAffected += affected.length;
      const shown = opts.all ? r.plan.intents : affected;
      if (!shown.length) continue;
      console.log(`\n\x1b[1m${r.model.name}\x1b[0m  (${path.basename(r.file)})  ` +
        `\x1b[90m${affected.length}/${r.plan.intents.length} tests affected\x1b[0m`);
      for (const i of shown) {
        const mark = i.affected ? '\x1b[33m●\x1b[0m' : '\x1b[90m○\x1b[0m';
        const tag = { unit: 'unit', component: 'comp', e2e: 'e2e ' }[i.tier];
        console.log(`  ${mark} [${tag}] ${i.title}`);
      }
      if (opts.out) {
        for (const rr of await forge(r.file, {})) writeArtifacts(r.file, rr, opts.out);
      }
    }
    console.log(`\n\x1b[33m${totalAffected} affected test(s)\x1b[0m across ${report.length} changed component(s)` +
      (opts.out ? ` — suites written to ${opts.out}` : ' — add --out <dir> to regenerate'));
  });

function stripModel(r) {
  return { file: r.file, component: r.model.name, affectedCount: r.plan.affectedCount,
    intents: r.plan.intents.map((i) => ({ id: i.id, tier: i.tier, title: i.title, affected: i.affected })) };
}

// ---- shared --------------------------------------------------------------
function collectFiles(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) return [target];
  return walk(target).filter((f) => /\.(t|j)sx$/.test(f) && !/\.test\./.test(f));
}
function walk(dir) {
  return fs.readdirSync(dir).flatMap((e) => {
    const full = path.join(dir, e);
    if (e === 'node_modules' || e.startsWith('__generated__')) return [];
    return fs.statSync(full).isDirectory() ? walk(full) : [full];
  });
}
function fail(msg) { console.error(msg); process.exit(1); }

function printPlan(file, r) {
  const { model, plan, augmented } = r;
  console.log(`\n\x1b[1m${model.name}\x1b[0m  (${path.basename(file)})`);
  console.log(
    `  detected: ${model.props.length} props · ${model.state.length} state · ` +
    `${model.interactions.length} interactions · ${model.branches.length} branches · ` +
    `async=${model.async} · validation=${model.validation}` + (augmented ? ' · \x1b[36mAI\x1b[0m' : '')
  );
  const c = plan.counts;
  console.log(`  plan: ${plan.intents.length} tests (unit ${c.unit||0} · component ${c.component||0} · e2e ${c.e2e||0})` +
    (r.filled ? `  \x1b[36m· ${r.filled} AI-filled\x1b[0m` : ''));
  for (const i of plan.intents) {
    const tag = { unit: '\x1b[32munit\x1b[0m', component: '\x1b[33mcomp\x1b[0m', e2e: '\x1b[35me2e \x1b[0m' }[i.tier];
    console.log(`    [${tag}] ${i.title}`);
  }
}
function reportGaps(file, gaps) {
  console.log(`\n\x1b[1m${path.basename(file)}\x1b[0m`);
  if (!gaps.length) { console.log('  \x1b[32mno gaps\x1b[0m'); return; }
  for (const g of gaps) {
    console.log(`  \x1b[33mL${g.line}\x1b[0m  <${g.element}>  →  testID=\x1b[36m"${g.suggestedTestID}"\x1b[0m  \x1b[90m${g.reason}\x1b[0m`);
  }
}
function writeArtifacts(file, r, outDir, opts = {}) {
  const dir = path.isAbsolute(outDir) ? outDir : path.join(path.dirname(file), outDir);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(r.artifacts)) {
    if (content == null) continue;
    const target = path.join(dir, name);

    // Test files merge (preserve human edits); other artifacts overwrite.
    if (name.endsWith('.test.tsx') && fs.existsSync(target)) {
      const existing = fs.readFileSync(target, 'utf8');
      const { source, summary } = mergeTestFile(existing, r.model, r.plan, { prune: opts.prune, fresh: r.fresh });
      fs.writeFileSync(target, source);
      const bits = [];
      if (summary.added) bits.push(`+${summary.added} new`);
      if (summary.refreshed) bits.push(`${summary.refreshed} refreshed`);
      if (summary.preserved) bits.push(`\x1b[36m${summary.preserved} preserved\x1b[0m`);
      if (summary.flagged) bits.push(`\x1b[33m${summary.flagged} flagged\x1b[0m`);
      if (summary.stale) bits.push(`${summary.stale} stale`);
      console.log(`  \x1b[90mmerged ${path.join(outDir, name)}\x1b[0m  (${bits.join(' · ') || 'no change'})`);
    } else {
      fs.writeFileSync(target, content);
      console.log(`  \x1b[90mwrote ${path.join(outDir, name)}\x1b[0m`);
    }
  }
}

program.parse();
