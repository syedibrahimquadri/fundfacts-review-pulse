// Builds index.html: a single-file, no-server version of the prototype for GitHub Pages.
// Same engine and UI as the hosted app. The API is replaced by an in-browser version of the
// same steps, the reviews CSV is bundled, and the notes doc / drafts / log live in localStorage.
// Usage: node scripts/build_static.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const engine = read('engine/engine.js').replace(/^export \{[\s\S]*?\};?\s*$/m, '');
const csv = read('data/groww_playstore_reviews_12w.csv');
let html = read('app/public/index.html');

const backend = `
// ===== In-browser backend (replaces the server API on GitHub Pages) =====
const BUNDLED_CSV = ${JSON.stringify(csv)};
const BUNDLED_AS_OF = '2026-11-30T17:55:00Z'; // date the bundled reviews were collected
const store = {
  get(k, d) { try { const v = localStorage.getItem('ffrp_' + k); return v ? JSON.parse(v) : d; } catch (e) { return mem[k] ?? d; } },
  set(k, v) { mem[k] = v; try { localStorage.setItem('ffrp_' + k, JSON.stringify(v)); } catch (e) {} },
};
const mem = {};
const nextId = k => { const n = store.get('seq_' + k, 0) + 1; store.set('seq_' + k, n); return n; };
const now = () => new Date().toISOString();

const TOOLS = {
  'notes.append_entry': {
    description: 'Append the weekly pulse entry to the shared "Weekly Product Pulse" notes doc.',
    input_schema: { type: 'object', required: ['date', 'top_themes', 'weekly_pulse', 'identified_fee_issue', 'explanation_bullets', 'source_links'] },
    execute(args, ctx) {
      const id = nextId('notes');
      store.set('notes', [...store.get('notes', []), { id, run_id: ctx.runId, entry: args, approved_by: ctx.reviewer, created_at: now() }]);
      return { ok: true, entry_id: id, appended_at: now(), doc: 'Notes doc tab' };
    },
  },
  'gmail.create_draft': {
    description: 'Create an email draft. Never sends.',
    input_schema: { type: 'object', required: ['subject', 'body'] },
    execute(args, ctx) {
      const id = nextId('drafts');
      store.set('drafts', [{ id, run_id: ctx.runId, to_address: args.to || '', subject: args.subject, body: args.body, status: 'draft', created_at: now() }, ...store.get('drafts', [])]);
      return { ok: true, draft_id: id, status: 'draft (not sent)', created_at: now(), view: 'Email drafts tab' };
    },
  },
};

function apiAnalyze({ source, csv }) {
  const bundled = source !== 'csv';
  const raw = E.normalizeReviews(E.parseCSV(bundled ? BUNDLED_CSV : csv));
  if (!raw.length) throw new Error('No reviews found. The CSV needs a review text column (review_text, content or review).');
  const ctx = E.analyze(raw, bundled ? { today: BUNDLED_AS_OF } : {});
  const out = E.finalize(ctx, null);
  const result = {
    source: bundled ? 'Bundled Google Play reviews (Groww, com.nextbillion.groww, collected 30 Nov 2026)' : 'Uploaded CSV',
    ai_note: 'Rule-based summaries (static version, no AI key)',
    insights: {
      scope: ctx.scope, themes: ctx.themes.map(({ review_ids, ...t }) => t), top3: ctx.top3.map(t => t.name),
      tagged: ctx.tagged, untagged: ctx.untagged, quotes: ctx.quotes, fee_issue: ctx.feeIssue,
    },
    weekly_pulse: out.pulse,
    fee_explainer: out.explainer,
    pending_actions: [
      { tool: 'notes.append_entry', arguments: out.notesEntry },
      { tool: 'gmail.create_draft', arguments: { to: '', ...out.emailDraft } },
    ],
  };
  const id = nextId('runs');
  store.set('runs', [{ id, status: 'pending_approval', source: result.source, reviewer: null, created_at: now(), decided_at: null, tool_calls: 0, result }, ...store.get('runs', [])]);
  return { run_id: id, status: 'pending_approval', ...result };
}

function apiApprove({ run_id, decision, reviewer, to }) {
  const name = String(reviewer || '').trim().slice(0, 80);
  if (!name) throw new Error('Add your name so the approval is recorded.');
  const runs = store.get('runs', []);
  const r = runs.find(x => x.id === run_id);
  if (!r) throw new Error('Run not found.');
  if (r.status !== 'pending_approval') throw new Error('This run is already ' + r.status + '.');
  r.reviewer = name; r.decided_at = now();
  if (decision === 'reject') { r.status = 'rejected'; store.set('runs', runs); return { run_id, status: 'rejected', tool_calls: [] }; }
  const calls = [];
  for (const action of r.result.pending_actions) {
    const tool = TOOLS[action.tool];
    const args = { ...action.arguments };
    if (action.tool === 'gmail.create_draft' && to) args.to = String(to).slice(0, 200);
    const missing = (tool.input_schema.required || []).find(k => args[k] === undefined || args[k] === null || args[k] === '');
    const res = missing ? { ok: false, error: 'missing "' + missing + '"' } : tool.execute(args, { runId: run_id, reviewer: name });
    calls.push({ jsonrpc: '2.0', method: 'tools/call', params: { name: action.tool, arguments: args }, result: res });
  }
  r.status = calls.every(c => c.result.ok) ? 'approved_executed' : 'approved_partial';
  r.tool_calls = calls.length;
  store.set('runs', runs);
  return { run_id, status: r.status, approved_by: name, tool_calls: calls };
}

async function call(path, opts) {
  await new Promise(res => setTimeout(res, 50));
  const body = opts && opts.body ? JSON.parse(opts.body) : {};
  if (path === '/analyze') return apiAnalyze(body);
  if (path === '/approve') return apiApprove(body);
  const view = (path.match(/view=(\\w+)/) || [])[1];
  if (view === 'notes') return { entries: store.get('notes', []) };
  if (view === 'drafts') return { drafts: store.get('drafts', []) };
  if (view === 'log') return { runs: store.get('runs', []).map(({ result, ...r }) => r) };
  if (view === 'tools') return { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.input_schema })) };
  throw new Error('Unknown request');
}
function downloadCSV(e) {
  e.preventDefault();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([BUNDLED_CSV], { type: 'text/csv' }));
  a.download = 'groww_playstore_reviews_12w.csv';
  a.click();
}
// ===== End in-browser backend =====
`;

const swap = (from, to) => {
  if (!html.includes(from)) throw new Error('Pattern not found: ' + from.slice(0, 60));
  html = html.replace(from, () => to); // function form: keeps "$&" etc. in the engine code literal
};

// Replace the network call with the in-browser backend
swap(/async function call\(path, opts\) \{[\s\S]*?\n\}\n/.exec(html)[0], '');
swap("const API = (window.__HATCHABLE__ && window.__HATCHABLE__.api) || '/api';", '// ===== Shared engine (namespaced) =====\nconst E = (() => {\n' + engine + '\nreturn { parseCSV, normalizeReviews, analyze, finalize };\n})();\n' + backend);
// Button and link wording for the static version
swap('>Fetch live reviews (last 12 weeks)</button>', '>Analyse Groww reviews (last 12 weeks)</button>');
swap('<a class="muted" href="/api/reviews-csv">Download last fetched CSV</a>', '<a class="muted" href="#" onclick="downloadCSV(event)">Download the reviews CSV</a>');
swap("$('liveBtn').onclick = e => analyze({ source: 'live' }, e.currentTarget);", "$('liveBtn').onclick = e => analyze({ source: 'bundled' }, e.currentTarget);");
swap('Built for FundFacts (Milestone 4).', 'Built for FundFacts (Milestone 4). This version runs entirely in your browser on 1,333 real Play Store reviews collected on 30 Nov 2026; your approvals are saved in this browser only.');

fs.writeFileSync(path.join(root, 'index.html'), html);
console.log('Wrote index.html (' + Math.round(html.length / 1024) + ' KB)');
