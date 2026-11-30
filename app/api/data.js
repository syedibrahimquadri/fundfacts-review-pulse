// Read-only views: the notes doc, email drafts, the action log and the tool list.
import { db } from 'hatchable';
import { TOOLS } from 'lib/tools.js';

export const access = 'public';
export const methods = ['GET'];

export default async function (req, res) {
  const view = req.query.view;
  if (view === 'notes') {
    const { rows } = await db.query('SELECT id, run_id, entry, approved_by, created_at FROM notes_entries ORDER BY id ASC LIMIT 200');
    return res.json({ entries: rows });
  }
  if (view === 'drafts') {
    const { rows } = await db.query('SELECT id, run_id, to_address, subject, body, status, created_at FROM email_drafts ORDER BY id DESC LIMIT 50');
    return res.json({ drafts: rows });
  }
  if (view === 'log') {
    const { rows } = await db.query("SELECT r.id, r.status, r.source, r.reviewer, r.created_at, r.decided_at, (SELECT count(*) FROM action_log a WHERE a.run_id = r.id) AS tool_calls FROM runs r ORDER BY r.id DESC LIMIT 50");
    return res.json({ runs: rows });
  }
  if (view === 'tools') {
    return res.json({ tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.input_schema })) });
  }
  res.status(400).json({ error: 'view must be notes, drafts, log or tools.' });
}
