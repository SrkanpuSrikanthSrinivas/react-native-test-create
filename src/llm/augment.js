/**
 * OPTIONAL augmentation layer.
 *
 * The static planner is deterministic and offline — it never guesses. But some
 * decisions genuinely need semantics ("what does a *valid* email look like for
 * THIS form", "what business assertion belongs in the happy path"). When
 * ANTHROPIC_API_KEY is present and --ai is passed, we hand the ComponentModel +
 * plan to Claude and ask it ONLY to fill assertion bodies and add domain edge
 * cases — never to invent structure the static pass didn't authorize.
 *
 * This keeps the tool trustworthy by default (deterministic) and smart on
 * demand (LLM), which mirrors the reducer-gate pattern in toklite.
 */

async function augmentPlan(model, plan, opts = {}) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!opts.ai || !key) return { plan, augmented: false };

  const prompt = buildPrompt(model, plan);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: opts.model || 'claude-sonnet-4-6',
        max_tokens: 2000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    const data = await res.json();
    const text = (data.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .replace(/```json|```/g, '')
      .trim();
    const extra = JSON.parse(text);
    // Merge only NEW edge-case intents; never overwrite deterministic ones.
    const merged = { ...plan, intents: [...plan.intents, ...(extra.additionalIntents || [])] };
    return { plan: merged, augmented: true, notes: extra.notes };
  } catch (e) {
    return { plan, augmented: false, error: e.message };
  }
}

function buildPrompt(model, plan) {
  return [
    'You are a senior mobile QA engineer. Given a React Native component model',
    'and a deterministic test plan, propose ONLY additional domain-specific edge-case',
    'test intents that pure static analysis would miss (boundary values, security,',
    'accessibility, race conditions). Do NOT restructure existing intents.',
    'Respond with STRICT JSON: {"additionalIntents":[{"id","tier","title","rationale","targets":[]}],"notes":"..."}',
    'No markdown, no preamble.',
    '',
    'COMPONENT MODEL:',
    JSON.stringify(model, null, 2),
    '',
    'EXISTING PLAN:',
    JSON.stringify(plan.intents.map((i) => i.id), null, 2),
  ].join('\n');
}

module.exports = { augmentPlan };
