const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const { parseSource } = require('../analyzer/parse');
const { generateBlocks, renderMarkedBlock, signature } = require('../generators/unit-jest');

/**
 * Edit-preserving regeneration.
 *
 * Every generated test carries a marker:  // @forge <id> sig:<hash>
 * On regeneration we compare each existing block against its recorded sig:
 *   - untouched scaffold (hash matches)  -> REFRESH with the new scaffold
 *   - human-edited (hash differs)        -> PRESERVE verbatim; flag if the
 *                                            underlying feature also changed
 *   - planned but absent                 -> ADD (new functionality)
 *   - marked but no longer planned       -> STALE: keep + flag (or drop w/ prune)
 *   - no marker at all                   -> human-authored: always preserved
 *
 * Result: running the tool repeatedly is safe. Filled-in assertions survive;
 * new features get new tests; nothing a human wrote is silently deleted.
 */

const MARKER = /@forge\s+(\S+)\s+sig:(\w+)/;

function mergeTestFile(existingSource, model, plan, opts = {}) {
  const fresh = opts.fresh || generateBlocks(model, plan);
  const freshById = new Map(fresh.blocks.map((b) => [b.id, b]));

  // No prior file (or not a forge file) -> emit fresh.
  const parsed = existingSource ? safeParse(existingSource) : null;
  if (!parsed) {
    return { source: renderFresh(fresh), summary: { added: fresh.blocks.length, refreshed: 0, preserved: 0, flagged: 0, stale: 0, fresh: true } };
  }

  const existing = extractBlocks(existingSource, parsed);
  if (!existing.blocks.length) {
    return { source: renderFresh(fresh), summary: { added: fresh.blocks.length, refreshed: 0, preserved: 0, flagged: 0, stale: 0, fresh: true } };
  }

  const existingById = new Map();
  const humanBlocks = [];
  for (const b of existing.blocks) {
    if (b.id) existingById.set(b.id, b);
    else humanBlocks.push(b);
  }

  const summary = { added: 0, refreshed: 0, preserved: 0, flagged: 0, stale: 0, fresh: false };
  const out = [];

  // 1. Walk planned blocks in plan order.
  for (const fb of fresh.blocks) {
    const prev = existingById.get(fb.id);
    if (!prev) {
      out.push(renderMarkedBlock(fb));
      summary.added++;
    } else if (!prev.edited) {
      out.push(renderMarkedBlock(fb)); // untouched -> refresh scaffold
      summary.refreshed++;
    } else {
      // Human edited it: keep their code, but re-emit the marker so the block
      // keeps its identity on future runs. Warn if the scaffold also changed.
      const changed = fb.sig !== prev.oldSig;
      const warn = changed ? `  // ⚠ forge: underlying feature changed since you edited this — review\n` : '';
      out.push(`  // @forge ${fb.id} sig:${prev.oldSig}\n${warn}${prev.stmtText}`);
      summary.preserved++;
      if (changed) summary.flagged++;
    }
    existingById.delete(fb.id);
  }

  // 2. Marked blocks that are no longer planned (feature removed).
  for (const [, prev] of existingById) {
    if (opts.prune) { summary.stale++; continue; }
    out.push(`  // @forge ${prev.id} sig:${prev.oldSig}\n  // ⚠ forge: feature no longer detected — kept for review (remove, or run with --prune)\n${prev.stmtText}`);
    summary.stale++;
  }

  // 3. Human-authored tests (no marker): always preserved.
  for (const hb of humanBlocks) {
    out.push(hb.fullText);
    summary.preserved++;
  }

  const header = existingSource.slice(0, existing.regionStart).trimEnd();
  const footer = existingSource.slice(existing.regionEnd).trim();
  const source = `${header}\n` + out.join('\n\n') + `\n${footer}\n`;
  return { source, summary };
}

function renderFresh(fresh) {
  return fresh.preamble + '\n\n' + fresh.describeLine + '\n' +
    fresh.blocks.map(renderMarkedBlock).join('\n\n') + '\n});\n';
}

function safeParse(src) {
  try { return parseSource(src); } catch { return null; }
}

/**
 * Pull ordered test() blocks out of an existing file, with their markers and
 * whether they've been edited. Also returns the [regionStart, regionEnd) span
 * covering all blocks, so the caller preserves header/footer verbatim.
 */
function extractBlocks(source, ast) {
  const comments = (ast.comments || []).slice().sort((a, b) => a.start - b.start);

  // Comments forming a contiguous block directly above `pos` (only whitespace
  // between them). Returns { markerComment, clusterStart }.
  function commentsAbove(pos) {
    let clusterStart = pos;
    let markerComment = null;
    // Walk comments that end before pos, nearest first.
    const preceding = comments.filter((c) => c.end <= pos).sort((a, b) => b.end - a.end);
    for (const c of preceding) {
      const between = source.slice(c.end, clusterStart);
      if (between.trim() !== '') break; // not contiguous with the block
      clusterStart = c.start;
      if (MARKER.test(c.value)) markerComment = c;
    }
    return { markerComment, clusterStart };
  }

  const blocks = [];
  traverse(ast, {
    CallExpression(path) {
      const callee = path.node.callee;
      const root = t.isIdentifier(callee) ? callee.name
        : t.isMemberExpression(callee) && t.isIdentifier(callee.object) ? callee.object.name : null;
      if (root !== 'test' && root !== 'it') return;

      const stmt = path.findParent((p) => p.isExpressionStatement());
      const node = stmt ? stmt.node : path.node;
      const stmtText = source.slice(node.start, node.end);

      const { markerComment, clusterStart } = commentsAbove(node.start);
      let id = null, oldSig = null, edited = false;
      if (markerComment) {
        const m = MARKER.exec(markerComment.value);
        id = m[1]; oldSig = m[2];
        edited = signature(stmtText) !== oldSig;
      }

      const fullText = source.slice(clusterStart, node.end);
      blocks.push({
        id, oldSig, edited, stmtText, fullText,
        markerStart: markerComment ? clusterStart : node.start,
        end: node.end,
      });
    },
  });

  blocks.sort((a, b) => a.markerStart - b.markerStart);
  return {
    blocks,
    regionStart: blocks.length ? blocks[0].markerStart : source.length,
    regionEnd: blocks.length ? blocks[blocks.length - 1].end : source.length,
  };
}

module.exports = { mergeTestFile };
