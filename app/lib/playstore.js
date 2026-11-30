// Fetches public Google Play reviews for an app (same endpoint the Play Store web page uses).
// sort: 1 = most relevant, 2 = newest, 3 = rating
const APP_ID = 'com.nextbillion.groww';

async function page(sort, count, token, appId = APP_ID) {
  const inner = token
    ? [null, [2, sort, [count, null, token], null, []], [appId, 7]]
    : [null, [2, sort, [count], null, []], [appId, 7]];
  const body = 'f.req=' + encodeURIComponent(JSON.stringify([[['oCPfdb', JSON.stringify(inner), null, 'generic']]]));
  const r = await fetch('https://play.google.com/_/PlayStoreUi/data/batchexecute?hl=en&gl=in', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body,
  });
  if (!r.ok) throw new Error('Google Play returned ' + r.status);
  const t = await r.text();
  const outer = JSON.parse(t.slice(t.indexOf('\n') + 1).trim());
  const data = JSON.parse(outer[0][2]);
  const rows = (data[0] || []).map(x => ({
    review_id: x[0],
    rating: x[2],
    review_text: x[4] || '',
    date: x[5] && x[5][0] ? new Date(x[5][0] * 1000).toISOString().slice(0, 10) : '',
    thumbs_up: x[6] || 0,
    app_version: x[10] || '',
  }));
  return { rows, next: data[1] && data[1][1] };
}

// Pulls "most relevant" reviews (long, upvoted, spread over months) plus the newest ones,
// then keeps the last `weeks` weeks.
export async function fetchReviews({ relevantPages = 10, newestPages = 3, weeks = 12, appId = APP_ID } = {}) {
  const all = new Map();
  for (const [sort, pages] of [[1, relevantPages], [2, newestPages]]) {
    let token = null;
    for (let i = 0; i < pages; i++) {
      const p = await page(sort, 150, token, appId);
      p.rows.forEach(r => { if (r.review_text) all.set(r.review_id, r); });
      token = p.next;
      if (!token) break;
    }
  }
  const cutoff = new Date(Date.now() - weeks * 7 * 864e5).toISOString().slice(0, 10);
  return [...all.values()].filter(r => r.date >= cutoff).sort((a, b) => (a.date < b.date ? 1 : -1));
}
