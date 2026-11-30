// Steps 1-3: reviews -> themes, quotes, fee issue -> weekly pulse + fee explainer.
// Nothing is written to the notes doc or email here. The run waits for approval.
import { db, ai, storage } from 'hatchable';
import * as E from 'lib/engine.js';
import { fetchReviews } from 'lib/playstore.js';

export const access = 'public';
export const methods = ['POST'];

export default async function (req, res) {
  const { source = 'live', csv } = req.body || {};
  let raw, sourceLabel;
  try {
    if (source === 'csv') {
      if (!csv || typeof csv !== 'string' || csv.length > 5_000_000) return res.status(400).json({ error: 'Upload a CSV file (max 5 MB).' });
      raw = E.normalizeReviews(E.parseCSV(csv));
      sourceLabel = 'Uploaded CSV';
    } else {
      const rows = await fetchReviews({ weeks: 12 });
      raw = E.normalizeReviews(rows);
      await storage.put('latest_reviews.csv', new TextEncoder().encode(E.toCSV(raw)), 'text/csv');
      sourceLabel = 'Live Google Play reviews (Groww, com.nextbillion.groww)';
    }
  } catch (e) {
    return res.status(502).json({ error: 'Could not load reviews: ' + e.message });
  }
  if (!raw.length) return res.status(400).json({ error: 'No reviews found. The CSV needs a review text column (review_text, content or review).' });

  let ctx;
  try { ctx = E.analyze(raw); } catch (e) { return res.status(400).json({ error: e.message }); }

  // Optional AI step: controlled summarisation. Output is validated; on any problem the rule-based text is used.
  let llmRaw = null, aiNote = 'Rule-based summaries (no AI key set on this project).';
  const p = E.llmPrompt(ctx);
  // Use whichever provider key the owner added: Claude, then Gemini, then GPT.
  for (const model of ['haiku', 'gemini', 'gpt-mini']) {
    try {
      const r = await ai.generateText({ model, purpose: 'weekly-pulse', system: p.system, prompt: p.user, maxTokens: 1200, signal: AbortSignal.timeout(35000) });
      if (r.finishReason === 'length' || r.finishReason === 'max_tokens') { aiNote = 'AI reply was cut off; rule-based summaries used.'; break; }
      llmRaw = r.text; aiNote = 'AI summaries'; break;
    } catch (e) {
      if (/412|api key|setup_required|no .* key/i.test(String(e.message))) continue; // no key for this provider
      aiNote = 'AI step failed (' + String(e.message).slice(0, 80) + '); rule-based summaries used.';
      break;
    }
  }
  const out = E.finalize(ctx, llmRaw);
  if (llmRaw && !out.llm_used) aiNote = 'AI reply failed validation; rule-based summaries used.';

  const { reviews, ...insights } = ctx;
  const result = {
    source: sourceLabel,
    ai_note: aiNote,
    insights: {
      scope: insights.scope, themes: insights.themes.map(({ review_ids, ...t }) => t),
      top3: insights.top3.map(t => t.name), tagged: insights.tagged, untagged: insights.untagged,
      quotes: insights.quotes, fee_issue: insights.feeIssue,
    },
    weekly_pulse: out.pulse,
    fee_explainer: out.explainer,
    pending_actions: [
      { tool: 'notes.append_entry', arguments: out.notesEntry },
      { tool: 'gmail.create_draft', arguments: { to: '', ...out.emailDraft } },
    ],
  };
  const { rows } = await db.query("INSERT INTO runs (source, result) VALUES ($1, $2::jsonb) RETURNING id, status, created_at", [sourceLabel, JSON.stringify(result)]);
  res.status(201).json({ run_id: rows[0].id, status: rows[0].status, ...result });
}
