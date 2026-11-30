// Runs the engine on a reviews CSV and writes the deliverables to outputs/ (no network, no AI key needed).
// Usage: node scripts/run_local.mjs [data/groww_playstore_reviews_12w.csv] [YYYY-MM-DDTHH:MM:SSZ]
import fs from 'fs';
import * as E from '../engine/engine.js';
const csv = process.argv[2] || 'data/groww_playstore_reviews_12w.csv';
const today = process.argv[3] || new Date().toISOString();
const ctx = E.analyze(E.normalizeReviews(E.parseCSV(fs.readFileSync(csv, 'utf8'))), { today });
const out = E.finalize(ctx, null);
fs.mkdirSync('outputs', { recursive: true });
fs.writeFileSync('outputs/weekly_pulse.md', out.pulse.markdown + '\n');
fs.writeFileSync('outputs/fee_explainer.md', out.explainer.markdown + '\n');
fs.writeFileSync('outputs/notes_entry.json', JSON.stringify(out.notesEntry, null, 2) + '\n');
fs.writeFileSync('outputs/email_draft.txt', 'Subject: ' + out.emailDraft.subject + '\n\n' + out.emailDraft.body + '\n');
const { reviews, ...ins } = ctx;
fs.writeFileSync('outputs/review_insights.json', JSON.stringify({ scope: ins.scope, themes: ins.themes.map(({ review_ids, ...t }) => t), top3: ins.top3.map(t => t.name), quotes: ins.quotes, fee_issue: ins.feeIssue }, null, 2) + '\n');
console.log(`Reviews: ${ctx.scope.count} (${ctx.scope.from} to ${ctx.scope.to})`);
console.log('Top 3 themes:', ctx.top3.map(t => `${t.name} (${t.count})`).join(' | '));
console.log(`Fee issue: ${ctx.feeIssue.fee_name} — ${ctx.feeIssue.mentions} mentions, ${ctx.feeIssue.confused_mentions} with confusion words`);
console.log(`Pulse: ${out.pulse.word_count} words. Explainer: ${out.explainer.bullets.length} bullets, ${out.explainer.source_links.length} links.`);
console.log('Wrote outputs/ (weekly_pulse.md, fee_explainer.md, notes_entry.json, email_draft.txt, review_insights.json)');
