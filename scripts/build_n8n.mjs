// Builds n8n/fundfacts_review_pulse_workflow.json.
// The review engine (engine/engine.js) is inlined into the Code nodes, so the
// n8n workflow and the hosted prototype use exactly the same logic.
// Usage: node scripts/build_n8n.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engine = fs.readFileSync(path.join(root, 'engine/engine.js'), 'utf8')
  .replace(/^export \{[\s\S]*?\};?\s*$/m, '')
  .trim();
const ENGINE = `// ===== Shared review engine (generated from engine/engine.js) =====\n${engine}\n// ===== End engine =====\n`;

// ---------------------------------------------------------------------------
// Code node bodies
// ---------------------------------------------------------------------------
const loadReviewsCode = `${ENGINE}
// ---- Load reviews: uploaded CSV, or live from Google Play ----
const form = $input.first().json;
const choice = String(form['Data source'] || '');
let rows = [];
let source = '';

if (choice.startsWith('Upload')) {
  const bin = $input.first().binary || {};
  const key = Object.keys(bin)[0];
  if (!key) throw new Error('Choose "Upload CSV" only with a CSV file attached.');
  const buf = await this.helpers.getBinaryDataBuffer(0, key);
  rows = parseCSV(buf.toString('utf8'));
  source = 'Uploaded CSV (' + (bin[key].fileName || 'reviews.csv') + ')';
} else {
  // Same public endpoint the Play Store web page uses. sort 1 = most relevant, 2 = newest.
  const appId = APP_ID;
  const page = async (sort, token) => {
    const inner = token ? [null, [2, sort, [150, null, token], null, []], [appId, 7]] : [null, [2, sort, [150], null, []], [appId, 7]];
    const body = 'f.req=' + encodeURIComponent(JSON.stringify([[['oCPfdb', JSON.stringify(inner), null, 'generic']]]));
    const t = await this.helpers.httpRequest({
      method: 'POST', url: 'https://play.google.com/_/PlayStoreUi/data/batchexecute?hl=en&gl=in',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body, json: false,
    });
    const outer = JSON.parse(String(t).slice(String(t).indexOf('\\n') + 1).trim());
    const data = JSON.parse(outer[0][2]);
    return {
      rows: (data[0] || []).map(x => ({ review_id: x[0], rating: x[2], review_text: x[4] || '', date: x[5] && x[5][0] ? new Date(x[5][0] * 1000).toISOString().slice(0, 10) : '', thumbs_up: x[6] || 0, app_version: x[10] || '' })),
      next: data[1] && data[1][1],
    };
  };
  const seen = new Map();
  for (const [sort, pages] of [[1, 10], [2, 3]]) {
    let token = null;
    for (let i = 0; i < pages; i++) {
      const p = await page(sort, token);
      p.rows.forEach(r => { if (r.review_text) seen.set(r.review_id, r); });
      token = p.next;
      if (!token) break;
    }
  }
  rows = [...seen.values()];
  source = 'Live Google Play reviews (' + appId + ')';
}

const reviews = normalizeReviews(rows);
if (!reviews.length) throw new Error('No reviews found. The CSV needs a review text column (review_text, content or review).');
const csv = toCSV(reviews);
return [{
  json: { source, review_count_raw: reviews.length, reviews },
  binary: { reviews_csv: await this.helpers.prepareBinaryData(Buffer.from(csv, 'utf8'), 'groww_reviews.csv', 'text/csv') },
}];
`;

const analyzeCode = `${ENGINE}
// ---- Step 1: review intelligence (themes, top 3, quotes, fee confusion) ----
const cfg = $('Config').first().json;
const ctx = analyze($('Load reviews').first().json.reviews, { weeks: Number(cfg.window_weeks) || 12 });
const prompt = llmPrompt(ctx);
// Keep a slim copy of reviews (id, text, rating, theme) for the next step
const slim = ctx.reviews.map(r => ({ id: r.id, text: r.text, rating: r.rating, date: r.date, thumbs: r.thumbs, theme: r.theme, hits: r.hits }));
return [{ json: {
  ctx: { ...ctx, reviews: slim },
  llm_request: {
    model: cfg.llm_model,
    temperature: 0.2,
    response_format: { type: 'json_object' },
    messages: [ { role: 'system', content: prompt.system }, { role: 'user', content: prompt.user } ],
  },
} }];
`;

const buildOutputsCode = `${ENGINE}
// ---- Steps 2-3: weekly pulse (<=250 words) + fee explainer + MCP payloads ----
const cfg = $('Config').first().json;
const ctx = $('Analyze reviews').first().json.ctx;
const llmResp = $input.first().json || {};
let llmText = null;
try { llmText = llmResp.choices && llmResp.choices[0] && llmResp.choices[0].message && llmResp.choices[0].message.content; } catch (e) {}
const out = finalize(ctx, llmText || null);
const aiNote = out.llm_used ? 'AI summaries (' + cfg.llm_model + ')' : (llmText ? 'AI reply failed validation; rule-based summaries used' : 'No AI reply (check the LLM credential); rule-based summaries used');

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mdToHtml = m => esc(m).split('\\n').map(l => {
  if (/^#{1,3} /.test(l)) return '<h3>' + l.replace(/^#+ /, '') + '</h3>';
  if (/^&gt; /.test(l)) return '<blockquote>' + l.slice(5) + '</blockquote>';
  if (/^(\\d+\\.|-) /.test(l)) return '<div>' + l + '</div>';
  return l ? '<p>' + l + '</p>' : '';
}).join('').replace(/\\*\\*(.+?)\\*\\*/g, '<b>$1</b>');

const themeRows = ctx.themes.map((t, i) => '<div>' + (i < 3 ? '<b>' : '') + esc(t.name) + ': ' + t.count + ' reviews (' + t.share + '%), ' + t.avg_rating + '★' + (i < 3 ? '</b>' : '') + '</div>').join('');
const feeRows = ctx.feeIssue.ranking.map(f => '<div>' + esc(f.fee) + ': ' + f.mentions + ' mentions, ' + f.confused + ' with confusion words</div>').join('');
const html = [
  '<h2>Review intelligence</h2>',
  '<p>' + esc(ctx.scope.count) + ' reviews, ' + esc(ctx.scope.from) + ' to ' + esc(ctx.scope.to) + '. ' + esc(aiNote) + '.</p>',
  '<h3>Themes (max 5, top 3 in bold)</h3>' + themeRows,
  '<h3>Fee confusion signal</h3>' + feeRows,
  '<hr><h2>Weekly pulse (' + out.pulse.word_count + ' words)</h2>' + mdToHtml(out.pulse.markdown),
  '<hr><h2>Fee explainer</h2>' + mdToHtml(out.explainer.markdown),
  '<hr><p><b>If you approve:</b> (1) the entry is appended to the Google Doc, (2) a Gmail draft is created. Nothing is sent.</p>',
].join('');

const approvalForm = [
  { fieldType: 'html', html },
  { fieldLabel: 'Decision', fieldType: 'dropdown', requiredField: true, fieldOptions: { values: [ { option: 'Approve: append to doc and create email draft' }, { option: 'Reject: do nothing' } ] } },
  { fieldLabel: 'Your name', fieldType: 'text', requiredField: true, placeholder: 'Recorded with the approval' },
];

const entry = out.notesEntry;
const docText = '\\n\\n==================== Weekly Product Pulse entry: ' + entry.date + ' ====================\\n' + JSON.stringify(entry, null, 2) + '\\n';

return [{ json: {
  ai_note: aiNote,
  notes_entry: entry,
  doc_text: docText,
  email_subject: out.emailDraft.subject,
  email_body: out.emailDraft.body,
  weekly_pulse_md: out.pulse.markdown,
  fee_explainer_md: out.explainer.markdown,
  approval_form_json: JSON.stringify(approvalForm),
} }];
`;

const summaryCode = `// ---- Collect results of the two approved actions for the final page ----
const docRes = $('MCP: Append to Google Doc').first().json || {};
const mailRes = $('MCP: Create Gmail draft').first().json || {};
const ok = r => r && !r.error;
const approver = $('Approval gate').first().json['Your name'];
const lines = [
  'Approved by ' + approver + '.',
  'Google Doc append: ' + (ok(docRes) ? 'done' : 'failed (' + (docRes.error && (docRes.error.message || docRes.error)) + ')'),
  'Gmail draft: ' + (ok(mailRes) ? 'created (id ' + (mailRes.id || '') + '), not sent' : 'failed (' + (mailRes.error && (mailRes.error.message || mailRes.error)) + ')'),
];
return [{ json: { summary: lines.join('\\n'), doc_ok: ok(docRes), mail_ok: ok(mailRes) } }];
`;

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const nodes = [
  {
    id: id(1), name: 'Form: Start run', type: 'n8n-nodes-base.formTrigger', typeVersion: 2.2, position: [-1200, 300],
    webhookId: '6c1d2b1e-4f7a-4d1e-9a51-7a0d2c5e9b11',
    parameters: {
      formTitle: 'FundFacts Review Pulse (Groww)',
      formDescription: 'Turns Groww Play Store reviews (last 12 weeks) into a weekly product pulse and a fee explainer. You approve before anything is written.',
      formFields: { values: [
        { fieldLabel: 'Data source', fieldType: 'dropdown', requiredField: true, fieldOptions: { values: [ { option: 'Fetch live from Google Play' }, { option: 'Upload CSV' } ] } },
        { fieldLabel: 'Reviews CSV', fieldType: 'file', multipleFiles: false, acceptFileTypes: '.csv' },
      ] },
      responseMode: 'lastNode',
      options: { path: 'fundfacts-review-pulse', buttonLabel: 'Analyse reviews' },
    },
  },
  {
    id: id(2), name: 'Load reviews', type: 'n8n-nodes-base.code', typeVersion: 2, position: [-960, 300],
    parameters: { mode: 'runOnceForAllItems', jsCode: loadReviewsCode },
  },
  {
    id: id(3), name: 'Config', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: [-720, 300],
    notes: 'Edit these values. llm_base_url can be any OpenAI-compatible endpoint (Gemini, OpenAI, Groq).',
    parameters: {
      mode: 'manual',
      assignments: { assignments: [
        { id: id(31), name: 'llm_base_url', type: 'string', value: 'https://generativelanguage.googleapis.com/v1beta/openai' },
        { id: id(32), name: 'llm_model', type: 'string', value: 'gemini-2.5-flash' },
        { id: id(33), name: 'google_doc_url', type: 'string', value: 'PASTE_YOUR_GOOGLE_DOC_URL' },
        { id: id(34), name: 'email_to', type: 'string', value: '' },
        { id: id(35), name: 'window_weeks', type: 'number', value: 12 },
      ] },
      includeOtherFields: false,
      options: {},
    },
  },
  {
    id: id(4), name: 'Analyze reviews', type: 'n8n-nodes-base.code', typeVersion: 2, position: [-480, 300],
    parameters: { mode: 'runOnceForAllItems', jsCode: analyzeCode },
  },
  {
    id: id(5), name: 'LLM: write summaries', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [-240, 300],
    onError: 'continueRegularOutput', retryOnFail: true, maxTries: 2, waitBetweenTries: 3000,
    notes: 'Controlled summarisation. Output is validated in the next node; if it fails or there is no key, rule-based text is used.',
    parameters: {
      method: 'POST',
      url: "={{ $('Config').first().json.llm_base_url }}/chat/completions",
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      specifyBody: 'json',
      jsonBody: '={{ JSON.stringify($json.llm_request) }}',
      options: { timeout: 60000 },
    },
    credentials: { httpHeaderAuth: { id: 'REPLACE_ME', name: 'LLM API key (Authorization: Bearer ...)' } },
  },
  {
    id: id(6), name: 'Build pulse + explainer', type: 'n8n-nodes-base.code', typeVersion: 2, position: [0, 300],
    parameters: { mode: 'runOnceForAllItems', jsCode: buildOutputsCode },
  },
  {
    id: id(7), name: 'Approval gate', type: 'n8n-nodes-base.form', typeVersion: 1, position: [240, 300],
    notes: 'HUMAN APPROVAL. The run pauses here until someone approves or rejects in the browser.',
    parameters: {
      operation: 'page',
      defineForm: 'json',
      jsonOutput: '={{ $json.approval_form_json }}',
      options: { formTitle: 'Approve this week\'s pulse?', formDescription: 'Review the outputs below. Approving appends the entry to the Google Doc and creates a Gmail draft (not sent).', buttonLabel: 'Submit decision' },
    },
  },
  {
    id: id(8), name: 'Approved?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [480, 300],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [ { id: id(81), leftValue: '={{ $json.Decision }}', rightValue: 'Approve', operator: { type: 'string', operation: 'startsWith' } } ],
        combinator: 'and',
      },
      options: {},
    },
  },
  {
    id: id(9), name: 'MCP: Append to Google Doc', type: 'n8n-nodes-base.googleDocs', typeVersion: 2, position: [720, 200],
    onError: 'continueRegularOutput',
    parameters: {
      authentication: 'oAuth2',
      operation: 'update',
      documentURL: "={{ $('Config').first().json.google_doc_url }}",
      actionsUi: { actionFields: [ { object: 'text', action: 'insert', locationChoice: 'endOfSegmentLocation', text: "={{ $('Build pulse + explainer').first().json.doc_text.replace('==================== Weekly', '==================== (approved by ' + $('Approval gate').first().json['Your name'] + ') Weekly') }}" } ] },
    },
    credentials: { googleDocsOAuth2Api: { id: 'REPLACE_ME', name: 'Google Docs account' } },
  },
  {
    id: id(10), name: 'MCP: Create Gmail draft', type: 'n8n-nodes-base.gmail', typeVersion: 2.1, position: [960, 200],
    onError: 'continueRegularOutput',
    parameters: {
      resource: 'draft',
      operation: 'create',
      subject: "={{ $('Build pulse + explainer').first().json.email_subject }}",
      emailType: 'text',
      message: "={{ $('Build pulse + explainer').first().json.email_body }}",
      options: { sendTo: "={{ $('Config').first().json.email_to }}" },
    },
    credentials: { gmailOAuth2: { id: 'REPLACE_ME', name: 'Gmail account' } },
  },
  {
    id: id(11), name: 'Action summary', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1200, 200],
    parameters: { mode: 'runOnceForAllItems', jsCode: summaryCode },
  },
  {
    id: id(12), name: 'Done page', type: 'n8n-nodes-base.form', typeVersion: 1, position: [1440, 200],
    parameters: { operation: 'completion', respondWith: 'text', completionTitle: 'Approved and logged', completionMessage: '={{ $json.summary }}', options: {} },
  },
  {
    id: id(13), name: 'Rejected page', type: 'n8n-nodes-base.form', typeVersion: 1, position: [720, 420],
    parameters: { operation: 'completion', respondWith: 'text', completionTitle: 'Rejected', completionMessage: "={{ 'Rejected by ' + $json['Your name'] + '. Nothing was written to the doc and no draft was created.' }}", options: {} },
  },
];

const link = to => [[{ node: to, type: 'main', index: 0 }]];
const connections = {
  'Form: Start run': { main: link('Load reviews') },
  'Load reviews': { main: link('Config') },
  'Config': { main: link('Analyze reviews') },
  'Analyze reviews': { main: link('LLM: write summaries') },
  'LLM: write summaries': { main: link('Build pulse + explainer') },
  'Build pulse + explainer': { main: link('Approval gate') },
  'Approval gate': { main: link('Approved?') },
  'Approved?': { main: [[{ node: 'MCP: Append to Google Doc', type: 'main', index: 0 }], [{ node: 'Rejected page', type: 'main', index: 0 }]] },
  'MCP: Append to Google Doc': { main: link('MCP: Create Gmail draft') },
  'MCP: Create Gmail draft': { main: link('Action summary') },
  'Action summary': { main: link('Done page') },
};

const sticky = (n, name, content, pos, w = 380, h = 260, color = 7) => ({ id: id(900 + n), name, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos, parameters: { content, width: w, height: h, color } });
nodes.push(
  sticky(1, 'Note: how it works', '## FundFacts Review Pulse (Groww)\n1. **Form** – pick live Play Store fetch or upload a CSV\n2. **Analyze** – max 5 themes, top 3, 3 real quotes, fee confusion\n3. **LLM** – writes summaries (validated, optional)\n4. **Build** – pulse ≤250 words + fee explainer (≤6 bullets, 2 official links, Last checked)\n5. **Approval gate** – a person approves or rejects\n6. **MCP actions** – append to Google Doc, create Gmail draft (never sent)', [-1240, -60], 560, 300, 4),
  sticky(2, 'Note: setup', '### Setup\n- **Config** node: paste your Google Doc URL, optional email\n- **LLM** node: Header Auth credential, name `Authorization`, value `Bearer YOUR_KEY` (Gemini key works with the default URL)\n- **Google Docs** + **Gmail** nodes: connect OAuth2 credentials\n- Activate, then open the form URL', [-640, -60], 520, 300, 6),
  sticky(3, 'Note: approval', '### Approval-gated actions\nNothing below this point runs until a person submits **Approve** on the approval page. **Reject** ends the run with no writes.', [440, -60], 520, 220, 3),
);

const workflow = {
  name: 'FundFacts Review Pulse (Groww): reviews → weekly pulse + fee explainer (approval-gated)',
  nodes,
  connections,
  pinData: {},
  settings: { executionOrder: 'v1', saveManualExecutions: true },
  meta: { templateCredsSetupCompleted: false },
  tags: [],
};

fs.mkdirSync(path.join(root, 'n8n'), { recursive: true });
fs.writeFileSync(path.join(root, 'n8n/fundfacts_review_pulse_workflow.json'), JSON.stringify(workflow, null, 2));
console.log('Wrote n8n/fundfacts_review_pulse_workflow.json with', nodes.length, 'nodes');
