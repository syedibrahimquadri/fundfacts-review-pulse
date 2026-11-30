// MCP-style tools. Each has a name, description and JSON input schema, like an MCP server's tools/list.
// They only run from api/approve.js, after a person approves the run.
import { db } from 'hatchable';

export const TOOLS = {
  'notes.append_entry': {
    description: 'Append the weekly pulse entry to the shared "Weekly Product Pulse" notes doc.',
    input_schema: {
      type: 'object',
      required: ['date', 'top_themes', 'weekly_pulse', 'identified_fee_issue', 'explanation_bullets', 'source_links'],
      properties: {
        date: { type: 'string' }, top_themes: { type: 'array' }, weekly_pulse: { type: 'string' },
        identified_fee_issue: { type: 'string' }, explanation_bullets: { type: 'array' }, source_links: { type: 'array' },
      },
    },
    async execute(args, ctx) {
      const { rows } = await db.query(
        'INSERT INTO notes_entries (run_id, entry, approved_by) VALUES ($1, $2::jsonb, $3) RETURNING id, created_at',
        [ctx.runId, JSON.stringify(args), ctx.reviewer]);
      return { ok: true, entry_id: rows[0].id, appended_at: rows[0].created_at, doc: 'Notes doc tab' };
    },
  },
  'gmail.create_draft': {
    description: 'Create an email draft. Never sends.',
    input_schema: {
      type: 'object', required: ['subject', 'body'],
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
    },
    async execute(args, ctx) {
      const { rows } = await db.query(
        "INSERT INTO email_drafts (run_id, to_address, subject, body, status) VALUES ($1, $2, $3, $4, 'draft') RETURNING id, created_at",
        [ctx.runId, args.to || '', args.subject, args.body]);
      return { ok: true, draft_id: rows[0].id, status: 'draft (not sent)', created_at: rows[0].created_at, view: 'Email drafts tab' };
    },
  },
};

export function validateArgs(schema, args) {
  for (const k of schema.required || []) {
    if (args[k] === undefined || args[k] === null || args[k] === '') return `missing "${k}"`;
  }
  return null;
}
