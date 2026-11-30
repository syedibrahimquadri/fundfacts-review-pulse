// FundFacts Review Pulse engine (Groww app reviews).
// Pure JavaScript with no dependencies. The same code runs in the hosted app
// (Hatchable) and inside the n8n Code nodes (inlined by scripts/build_n8n.mjs).

const PRODUCT = 'Groww';
const APP_ID = 'com.nextbillion.groww';
const LAST_CHECKED = '2026-11-30';
const WINDOW_WEEKS = 12;

// ---------------------------------------------------------------------------
// 1. CSV parsing (handles quotes, commas and newlines inside fields)
// ---------------------------------------------------------------------------
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', i = 0, q = false;
  text = String(text || '').replace(/^\uFEFF/, '');
  while (i < text.length) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else field += c;
    i++;
  }
  row.push(field);
  if (row.some(v => v !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, j) => [h, (r[j] || '').trim()])));
}

function toCSV(reviews) {
  const esc = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const cols = ['review_id', 'date', 'rating', 'thumbs_up', 'app_version', 'review_text'];
  return [cols.join(',')].concat(reviews.map(r => [r.id, r.date, r.rating, r.thumbs, r.version, r.text].map(esc).join(','))).join('\n');
}

// Accepts the common column names from Play Store / App Store exports.
function normalizeReviews(rows) {
  const pick = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return ''; };
  const seen = new Set();
  const out = [];
  rows.forEach((o, idx) => {
    const text = pick(o, ['review_text', 'content', 'review', 'text', 'body', 'comment']).replace(/\s+/g, ' ').trim();
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const rawDate = pick(o, ['date', 'at', 'review_date', 'created_at', 'timestamp']);
    const d = rawDate ? new Date(/^\d{10}$/.test(rawDate) ? Number(rawDate) * 1000 : rawDate) : null;
    out.push({
      id: pick(o, ['review_id', 'reviewid', 'id']) || 'R' + String(idx + 1).padStart(4, '0'),
      text,
      rating: Number(pick(o, ['rating', 'score', 'stars'])) || null,
      date: d && !isNaN(d) ? d.toISOString().slice(0, 10) : '',
      thumbs: Number(pick(o, ['thumbs_up', 'thumbsupcount', 'thumbs', 'helpful'])) || 0,
      version: pick(o, ['app_version', 'version', 'reviewcreatedversion']),
    });
  });
  return out;
}

function filterWindow(reviews, weeks = WINDOW_WEEKS, today = new Date()) {
  const dated = reviews.filter(r => r.date);
  if (!dated.length) return { reviews, from: '', to: '', note: 'No dates in file; all reviews used.' };
  let end = today;
  const cutoff = d => new Date(d.getTime() - weeks * 7 * 864e5);
  let inWin = dated.filter(r => new Date(r.date) >= cutoff(end) && new Date(r.date) <= end);
  let note = '';
  if (!inWin.length) { // old export: anchor the window on the newest review instead
    end = new Date(dated.map(r => r.date).sort().pop());
    inWin = dated.filter(r => new Date(r.date) >= cutoff(end));
    note = 'No reviews in the last ' + weeks + ' weeks from today; window anchored on the newest review.';
  }
  const ds = inWin.map(r => r.date).sort();
  return { reviews: inWin, from: ds[0], to: ds[ds.length - 1], note };
}

// ---------------------------------------------------------------------------
// 2. Theme clustering (max 5 themes, keyword signals with word boundaries)
// ---------------------------------------------------------------------------
const THEMES = [
  { key: 'charges_fees', name: 'Charges, brokerage & hidden fees',
    terms: ['brokerage', 'charges', 'charge', 'charged', 'fee', 'fees', 'hidden', 'dp charge', 'dp charges', 'gst', 'stt', 'tax', 'taxes', 'expensive', 'costly', 'deduction', 'deductions', 'contract note', 'amc', 'maintenance charges', 'pledge', 'interest', 'exit load', 'stamp duty', 'expense ratio', 'overcharging', 'commission'] },
  { key: 'withdrawals', name: 'Withdrawals & money stuck or delayed',
    terms: ['withdraw', 'withdrawal', 'withdrawals', 'credited', 'not credited', 'deducted', 'money stuck', 'stuck', 'pending', 'settlement', 'bank account', 'add money', 'us stocks', 'payout', 'refund', 'redeem', 'redemption', 'days', 'my money', 'funds'] },
  { key: 'support', name: 'Customer support & account issues',
    terms: ['customer care', 'customer support', 'customer service', 'support', 'chat', 'ticket', 'executive', 'agent', 'response', 'no response', 'kyc', 'blocked', 'account', 'verification', 'complaint', 'call', 'email', 'resolve', 'resolved', 'help'] },
  { key: 'app_performance', name: 'App speed, glitches & order execution',
    terms: ['slow', 'lag', 'lagging', 'crash', 'crashed', 'hang', 'glitch', 'bug', 'loading', 'order', 'execution', 'executed', 'stop loss', 'sl', 'square off', 'chart', 'charts', 'freeze', 'not working', 'login', 'otp', 'tpin', 'update', 'option chain', 'technical'] },
  { key: 'ease_features', name: 'Ease of use & investing features',
    terms: ['easy', 'user friendly', 'user-friendly', 'simple', 'beginner', 'beginners', 'ui', 'interface', 'mutual fund', 'mutual funds', 'sip', 'ipo', 'f&o', 'fno', 'feature', 'features', 'good app', 'best app', 'nice app', 'smooth'] },
];

const reCache = {};
function termRegex(t) {
  return reCache[t] || (reCache[t] = new RegExp('(^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+') + '(?=$|[^a-z0-9])', 'i'));
}
function countHits(text, terms) { let n = 0; for (const t of terms) if (termRegex(t).test(text)) n++; return n; }

function clusterThemes(reviews) {
  const themes = THEMES.map(t => ({ key: t.key, name: t.name, count: 0, mentions: 0, avg_rating: 0, review_ids: [], _r: 0 }));
  let untagged = 0;
  for (const r of reviews) {
    const hits = THEMES.map(t => countHits(r.text, t.terms));
    hits.forEach((h, i) => { if (h) themes[i].mentions++; });
    const best = Math.max(...hits);
    if (!best) { r.theme = null; untagged++; continue; }
    const idx = hits.indexOf(best);
    r.theme = THEMES[idx].key;
    r.hits = best;
    const th = themes[idx];
    th.count++; th.review_ids.push(r.id); if (r.rating) th._r += r.rating;
  }
  const tagged = reviews.length - untagged;
  for (const th of themes) {
    th.avg_rating = th.count ? Math.round((th._r / th.count) * 10) / 10 : null;
    th.share = tagged ? Math.round((th.count / tagged) * 100) : 0;
    delete th._r;
  }
  themes.sort((a, b) => b.count - a.count);
  return { themes, top3: themes.slice(0, 3), tagged, untagged };
}

// ---------------------------------------------------------------------------
// 3. Real user quotes (verbatim excerpts, one per top theme)
// ---------------------------------------------------------------------------
function excerpt(text, maxWords = 40) {
  const words = text.split(/\s+/);
  if (words.length <= maxWords) return text;
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).split(/\s+/).length > maxWords) break;
    out += s;
  }
  if (out.trim().split(/\s+/).length < Math.ceil(maxWords * 0.6)) out = words.slice(0, maxWords).join(' ');
  return out.trim() + ' …';
}

// Excerpt that starts at the sentence most relevant to the theme/fee (still verbatim).
function focusedExcerpt(text, test, maxWords = 35) {
  if (text.split(/\s+/).length <= maxWords) return text;
  const sentences = (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text]).map(x => x.trim()).filter(Boolean);
  let best = 0, bestScore = -1;
  sentences.forEach((x, i) => { const sc = test(x); if (sc > bestScore) { bestScore = sc; best = i; } });
  const tail = sentences.slice(best).join(' ');
  const body = excerpt(tail, maxWords);
  return (best > 0 ? '… ' : '') + body;
}

function pickQuotes(reviews, top3, used = new Set()) {
  const quotes = [];
  for (const th of top3) {
    const cands = reviews.filter(r => r.theme === th.key && !used.has(r.id))
      .map(r => {
        const wc = r.text.split(/\s+/).length;
        const lenScore = wc >= 12 && wc <= 70 ? 2 : wc >= 8 ? 1 : -3;
        const lowStar = r.rating && r.rating <= 2 ? 1.5 : 0;
        return { r, s: r.hits * 2 + lenScore + lowStar + Math.log10((r.thumbs || 0) + 1) };
      })
      .sort((a, b) => b.s - a.s);
    if (!cands.length) continue;
    const r = cands[0].r;
    used.add(r.id);
    const terms = THEMES.find(t => t.key === th.key).terms;
    quotes.push({ theme: th.name, review_id: r.id, rating: r.rating, date: r.date, quote: focusedExcerpt(r.text, x => countHits(x, terms), 28) });
  }
  return quotes;
}

// ---------------------------------------------------------------------------
// 4. Fee confusion detection + vetted fact sheets (official sources)
// ---------------------------------------------------------------------------
const SRC = {
  pricing: { title: 'Groww pricing (official)', url: 'https://groww.in/pricing', official: true },
  dp: { title: 'Groww Help: What are DP charges?', url: 'https://groww.in/help/stocks,-f&o,-ipo-&-mtf/sx-margin/what-are-dp-charges-depository-participant-charges-1', official: true },
  stocks: { title: 'Groww pricing: stocks', url: 'https://groww.in/pricing/stocks', official: true },
  mfCharges: { title: 'Groww Help: What are the charges for mutual fund investments?', url: 'https://groww.in/help/mutual-funds/searchable/what-are-the-charges-for-mutual-fund-investments--93', official: true },
  mfRedeem: { title: 'Groww Help: Are there any charges for withdrawing/redeeming?', url: 'https://groww.in/help/mutual-funds/order/are-there-any-charges-for-withdrawing-redeeming', official: true },
  amfiTer: { title: 'AMFI: What is Total Expense Ratio?', url: 'https://amfiindia.com/investor-corner/knowledge-center/Expense-Ratio.html', official: true },
};

const FEES = [
  { key: 'trade_charges', name: 'Brokerage and charges on stock trades', title: 'What gets deducted when you buy or sell shares on Groww?',
    patterns: [/brokerage/i, /\bdp\s*(charge|charges|fee|fees)\b/i, /contract\s*note/i, /\b(per[- ]order|transaction|trading|trade|exit|hidden|selling|sell)\s+charges?\b/i, /charges?\s+(are|is|were)\s+(too\s+|very\s+|so\s+)?high/i, /(high|heavy|hidden)\s+(brokerage|charges?|fees?)/i],
    bullets: [
      'Groww\'s brokerage on a stock order is 0.1% of the order value or ₹20, whichever is lower, with a minimum of ₹5 per executed order.',
      'Each trade also carries statutory charges that Groww collects for the government and exchanges: STT, exchange transaction charges, SEBI turnover charges, and stamp duty on buy orders.',
      'When you sell shares held in your demat account, a DP charge applies: ₹20 per sale (₹3.50 depository + ₹16.50 Groww), or ₹19.75 for women investors. Below ₹100 sale value, only the depository part is charged.',
      'GST at 18% is added on brokerage, DP charges, exchange transaction charges and SEBI turnover charges.',
      'Because these are taken out of the sale amount, the money credited after selling can be lower than the price gain shown, most visibly on small trades.',
      'Intraday sells have no DP charge, and account opening and yearly maintenance are ₹0.',
    ],
    links: [SRC.pricing, SRC.dp], extra: [SRC.stocks] },
  { key: 'mtf_pledge', name: 'MTF interest and pledge charges', title: 'What do MTF and pledging cost on Groww?',
    patterns: [/\bmtf\b/i, /\bpledge[ds]?\b|\bunpledge/i, /square[- ]?off\s+charges?/i, /margin\s+(trading|interest)/i],
    bullets: [
      'Margin Trading Facility (MTF) interest is 14.95% a year on the amount Groww funds.',
      'MTF orders carry brokerage of 0.1% of the order value.',
      'Pledging or unpledging shares costs ₹20 per stock (ISIN) for each pledge or unpledge order.',
      'If the system squares off an open intraday position, an auto square-off charge of ₹50 per position applies.',
      'GST at 18% is added on brokerage and auto square-off charges.',
    ],
    links: [SRC.pricing, SRC.stocks], extra: [] },
  { key: 'mf_charges', name: 'Mutual fund charges (exit load, stamp duty, expense ratio)', title: 'What charges apply to mutual funds on Groww?',
    patterns: [/exit\s*load/i, /stamp\s*duty/i, /expense\s*ratio/i, /\bter\b/i, /(mutual\s*funds?|\bsip\b|\bmf\b)[^.]{0,40}(charge|fee)/i],
    bullets: [
      'Groww charges nothing to invest in or redeem direct mutual funds.',
      'A fund house may charge an exit load if you redeem before a set period. It is deducted from the amount you receive.',
      'Stamp duty of 0.005% applies to every mutual fund purchase, including each SIP instalment. It does not apply on redemption.',
      'The expense ratio is the fund\'s yearly running cost. It is taken out of the fund\'s NAV daily, not billed to you separately.',
      'Exit load and expense ratio differ by fund, so check the fund page before investing or redeeming.',
    ],
    links: [SRC.mfCharges, SRC.mfRedeem], extra: [SRC.amfiTer] },
  { key: 'account_charges', name: 'Account opening, maintenance and DDPI charges', title: 'What does a Groww account cost?',
    patterns: [/\bamc\b/i, /maintenance\s+charges?/i, /account\s+opening\s+charges?/i, /\bddpi\b/i],
    bullets: [
      'Opening a Groww trading and demat account costs ₹0.',
      'There is no annual maintenance charge (₹0 a year).',
      'DDPI, which lets you sell without entering a TPIN each time, is optional and costs ₹100 plus GST.',
      'GST at 18% applies to DDPI charges.',
    ],
    links: [SRC.pricing, SRC.stocks], extra: [] },
];

const CONFUSION = /\b(why|what is|what's|hidden|extra|didn'?t know|not (shown|mentioned|informed|clear|displayed|showing)|suddenly|without (telling|informing|notice|any reason)|unfair|confus\w*|no reason|less than|lower than|deduct\w*|contract note|transparen\w*|scam|cheat\w*|loot|overcharg\w*|too (high|much)|very high)\b/i;

function detectFeeIssue(reviews) {
  const stats = FEES.map(f => ({ key: f.key, name: f.name, mentions: 0, confused: 0, review_ids: [] }));
  for (const r of reviews) {
    FEES.forEach((f, i) => {
      if (f.patterns.some(p => p.test(r.text))) {
        stats[i].mentions++;
        stats[i].review_ids.push(r.id);
        if (CONFUSION.test(r.text)) stats[i].confused++;
      }
    });
  }
  const score = s => s.mentions + s.confused;
  stats.sort((a, b) => score(b) - score(a));
  const top = stats[0];
  const fee = FEES.find(f => f.key === top.key);
  const evidence = reviews.filter(r => top.review_ids.includes(r.id))
    .sort((a, b) => (CONFUSION.test(b.text) - CONFUSION.test(a.text)) || (b.thumbs - a.thumbs))
    .slice(0, 3)
    .map(r => ({ review_id: r.id, rating: r.rating, date: r.date, quote: focusedExcerpt(r.text, x => fee.patterns.filter(p => p.test(x)).length * 2 + (CONFUSION.test(x) ? 1 : 0), 35) }));
  return { fee_key: fee.key, fee_name: fee.name, mentions: top.mentions, confused_mentions: top.confused, ranking: stats.map(s => ({ fee: s.name, mentions: s.mentions, confused: s.confused })), evidence };
}

function buildExplainer(feeKey, lastChecked = LAST_CHECKED) {
  const fee = FEES.find(f => f.key === feeKey) || FEES[0];
  const bullets = fee.bullets.slice(0, 6);
  const links = fee.links.slice(0, 2);
  const md = [
    `### ${fee.title}`,
    ...bullets.map(b => `- ${b}`),
    '',
    'Sources:',
    ...links.map(l => `- ${l.title}: ${l.url}${l.official ? '' : ' (news report)'}`),
    '',
    `Last checked: ${lastChecked}`,
  ].join('\n');
  return { fee_name: fee.name, bullets, source_links: links.map(l => l.url), sources: links, extra_sources: fee.extra, last_checked: lastChecked, markdown: md };
}

// ---------------------------------------------------------------------------
// 5. Weekly pulse (<=250 words) — template, optionally overridden by LLM text
// ---------------------------------------------------------------------------
const DEFAULT_SUMMARY = {
  charges_fees: 'Users see deductions on sells they cannot explain and call brokerage high.',
  withdrawals: 'Withdrawals and added money take days to credit, with no clear status.',
  support: 'Bot-first support, repeated explanations, tickets left unresolved.',
  app_performance: 'Lag, stuck orders and slow loading during volatile markets.',
  ease_features: 'Praise for a simple UI, with requests for more features.',
};
const DEFAULT_ACTIONS = {
  charges_fees: 'Show a full charge break-up (brokerage, DP, STT, GST) before the user confirms a sell.',
  withdrawals: 'Show a withdrawal tracker with the expected credit date and the reason for any delay.',
  support: 'Offer a human agent after two failed bot replies on money-related tickets.',
  app_performance: 'Track order-placement latency at market open and alert on spikes.',
  ease_features: 'Keep the simple UI and add requested tools behind an "Advanced" toggle.',
};

function wordCount(s) { return (String(s).match(/\S+/g) || []).length; }

function buildPulse(ctx, llm) {
  const { scope, top3, quotes, feeIssue, weekOf } = ctx;
  const sum = k => (llm && llm.theme_summaries && llm.theme_summaries[k]) || DEFAULT_SUMMARY[k];
  // Actions and the observation focus on complaint themes (avg rating below 3.5), not praise.
  const complaints = (ctx.themes || top3).filter(t => t.count && t.avg_rating !== null && t.avg_rating < 3.5);
  const c1 = complaints[0] || top3[0], c2 = complaints[1] || top3[1];
  const obs = (llm && llm.key_observation) ||
    (c1.key === top3[0].key
      ? `${c1.name} is the biggest complaint (${c1.count} reviews, ${c1.avg_rating}★). The most-questioned charge is ${feeIssue.fee_name.toLowerCase()} (${feeIssue.mentions} reviews): users get less money than expected after a trade and cannot tell why.`
      : `Users like the product (${top3[0].avg_rating}★ on ${top3[0].name.toLowerCase()}) but ${c1.name.toLowerCase()} pulls ratings down (${c1.avg_rating}★). The most-questioned charge is ${feeIssue.fee_name.toLowerCase()} (${feeIssue.mentions} reviews): users get less money than expected after a trade.`);
  const actions = (llm && Array.isArray(llm.actions) && llm.actions.length === 3) ? llm.actions
    : [DEFAULT_ACTIONS[c1.key], DEFAULT_ACTIONS[c2.key], `Add the charges explainer to the order screen and Help, and give support the same snippet.`];
  const build = (qWords) => [
    `# ${PRODUCT} Weekly Product Pulse — ${weekOf}`,
    `${scope.count} Play Store reviews, ${scope.from} to ${scope.to}. Avg rating ${scope.avg_rating}★.`,
    '',
    '## Top themes',
    ...top3.map((t, i) => `${i + 1}. **${t.name}** — ${t.count} reviews (${t.share}%), ${t.avg_rating}★. ${sum(t.key)}`),
    '',
    '## What users say',
    ...quotes.map(q => `> "${excerpt(q.quote.replace(/ …$/, ''), qWords)}" (${q.rating}★)`),
    '',
    '## Key observation',
    obs,
    '',
    '## Action ideas',
    ...actions.map((a, i) => `${i + 1}. ${a}`),
  ].join('\n');
  let md = '';
  for (const q of [28, 22, 16, 12]) { md = build(q); if (wordCount(md) <= 250) break; }
  return { markdown: md, word_count: wordCount(md), actions, key_observation: obs };
}

// Prompt for the optional LLM step (controlled summarisation, JSON only)
function llmPrompt(ctx) {
  const lines = ctx.top3.map(t => {
    const samples = ctx.reviews.filter(r => r.theme === t.key).slice(0, 8).map(r => `- (${r.rating}★) ${excerpt(r.text, 45)}`).join('\n');
    return `THEME ${t.key} "${t.name}" — ${t.count} reviews, avg ${t.avg_rating}★\n${samples}`;
  }).join('\n\n');
  const system = 'You are a product analyst. Write only from the reviews given. No invented numbers. Plain, simple English. Return JSON only.';
  const user = `Product: ${PRODUCT}. Fee most questioned in reviews: ${ctx.feeIssue.fee_name} (${ctx.feeIssue.mentions} mentions).\n\n${lines}\n\nReturn JSON: {"theme_summaries": {"<theme key>": "<one sentence, max 22 words, what users complain about>"}, "key_observation": "<max 40 words: what is going wrong or trending>", "actions": ["<3 concrete product actions for the complaint themes and the fee confusion, max 25 words each>"]}`;
  return { system, user };
}

function validateLLM(raw, ctx) {
  try {
    const j = typeof raw === 'string' ? JSON.parse(raw.replace(/^```(json)?|```$/gm, '').trim()) : raw;
    const ok = j && j.theme_summaries && typeof j.key_observation === 'string' && Array.isArray(j.actions) && j.actions.length === 3;
    if (!ok) return null;
    for (const t of ctx.top3) if (typeof j.theme_summaries[t.key] !== 'string') return null;
    // Numbers in the AI text must exist in the input stats (guards against invented figures)
    const allowed = new Set([ctx.scope.count, ...(ctx.themes || ctx.top3).flatMap(t => [t.count, t.share, t.avg_rating]), ctx.feeIssue.mentions, ctx.feeIssue.confused_mentions].map(String));
    const txt = JSON.stringify(j);
    const nums = (txt.match(/\b\d+(\.\d+)?%?/g) || []).map(n => n.replace('%', ''));
    if (nums.some(n => !allowed.has(n) && !['1', '2', '3', '10', '5'].includes(n))) return null;
    return j;
  } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
// 6. Full run: reviews -> insights -> outputs -> MCP payloads
// ---------------------------------------------------------------------------
function analyze(rawReviews, opts = {}) {
  const today = opts.today ? new Date(opts.today) : new Date();
  const win = filterWindow(rawReviews, opts.weeks || WINDOW_WEEKS, today);
  const reviews = win.reviews;
  if (reviews.length < 10) throw new Error('Need at least 10 reviews in the window, found ' + reviews.length);
  const rated = reviews.filter(r => r.rating);
  const scope = { count: reviews.length, from: win.from, to: win.to, avg_rating: rated.length ? Math.round(rated.reduce((s, r) => s + r.rating, 0) / rated.length * 10) / 10 : 'n/a', window_note: win.note };
  const cl = clusterThemes(reviews);
  const quotes = pickQuotes(reviews, cl.top3);
  const feeIssue = detectFeeIssue(reviews);
  const weekOf = today.toISOString().slice(0, 10);
  return { scope, themes: cl.themes, top3: cl.top3, tagged: cl.tagged, untagged: cl.untagged, quotes, feeIssue, weekOf, reviews };
}

function finalize(ctx, llmRaw) {
  const llm = llmRaw ? validateLLM(llmRaw, ctx) : null;
  const pulse = buildPulse(ctx, llm);
  const explainer = buildExplainer(ctx.feeIssue.fee_key);
  const date = ctx.weekOf;
  const notesEntry = {
    date,
    top_themes: ctx.top3.map(t => ({ theme: t.name, reviews: t.count, share_pct: t.share, avg_rating: t.avg_rating })),
    weekly_pulse: pulse.markdown,
    identified_fee_issue: `${ctx.feeIssue.fee_name}: ${ctx.feeIssue.mentions} reviews mention it, ${ctx.feeIssue.confused_mentions} of them with confusion or complaint language.`,
    explanation_bullets: explainer.bullets,
    source_links: explainer.source_links,
  };
  const subject = `Weekly Product Pulse + Customer Clarification — ${date}`;
  const body = [
    'Hi team,', '',
    `Here is this week's product pulse from ${ctx.scope.count} Play Store reviews, followed by a support snippet for the charge users are most confused about.`, '',
    '=== WEEKLY PRODUCT PULSE ===', pulse.markdown.replace(/^#+ /gm, '').replace(/\*\*/g, ''), '',
    '=== SUPPORT SNIPPET (copy and reuse) ===', explainer.markdown.replace(/^#+ /gm, ''), '',
    'This draft was created after approval and has not been sent.',
  ].join('\n');
  return {
    llm_used: !!llm,
    pulse, explainer, notesEntry,
    emailDraft: { subject, body },
  };
}

export { PRODUCT, APP_ID, LAST_CHECKED, THEMES, FEES, SRC, parseCSV, toCSV, normalizeReviews, filterWindow, clusterThemes, pickQuotes, detectFeeIssue, buildExplainer, buildPulse, focusedExcerpt, llmPrompt, validateLLM, analyze, finalize, wordCount, excerpt };
