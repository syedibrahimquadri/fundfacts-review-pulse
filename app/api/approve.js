// Approval gate. Tools run only when a person approves a pending run.
import { db } from 'hatchable';
import { TOOLS, validateArgs } from 'lib/tools.js';

export const access = 'public';
export const methods = ['POST'];

export default async function (req, res) {
  const { run_id, decision, reviewer, to } = req.body || {};
  const id = parseInt(run_id, 10);
  if (!id) return res.status(400).json({ error: 'run_id is required.' });
  if (!['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'decision must be approve or reject.' });
  const name = String(reviewer || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Add your name so the approval is recorded.' });

  // Claim the run atomically so it can only be decided once.
  const claim = await db.query(
    "UPDATE runs SET status = $2, reviewer = $3, decided_at = now() WHERE id = $1 AND status = 'pending_approval' RETURNING result",
    [id, decision === 'approve' ? 'executing' : 'rejected', name]);
  if (!claim.rows.length) {
    const cur = await db.query('SELECT status FROM runs WHERE id = $1', [id]);
    if (!cur.rows.length) return res.status(404).json({ error: 'Run not found.' });
    return res.status(409).json({ error: `This run is already ${cur.rows[0].status}.` });
  }
  if (decision === 'reject') return res.json({ run_id: id, status: 'rejected', tool_calls: [], message: 'Rejected. Nothing was written.' });

  const result = claim.rows[0].result;
  const calls = [];
  for (const action of result.pending_actions) {
    const tool = TOOLS[action.tool];
    const args = { ...action.arguments };
    if (action.tool === 'gmail.create_draft' && to) args.to = String(to).slice(0, 200);
    const err = validateArgs(tool.input_schema, args);
    let out;
    if (err) out = { ok: false, error: err };
    else {
      try { out = await tool.execute(args, { runId: id, reviewer: name }); }
      catch (e) { out = { ok: false, error: e.message }; }
    }
    await db.query('INSERT INTO action_log (run_id, tool, arguments, result) VALUES ($1, $2, $3::jsonb, $4::jsonb)', [id, action.tool, JSON.stringify(args), JSON.stringify(out)]);
    calls.push({ jsonrpc: '2.0', method: 'tools/call', params: { name: action.tool, arguments: args }, result: out });
  }
  const ok = calls.every(c => c.result.ok);
  await db.query('UPDATE runs SET status = $2 WHERE id = $1', [id, ok ? 'approved_executed' : 'approved_partial']);
  res.json({ run_id: id, status: ok ? 'approved_executed' : 'approved_partial', approved_by: name, tool_calls: calls });
}
