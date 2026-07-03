// _linear.mjs — shared GraphQL + mapping helpers for the linear plugin.
// The `_` prefix means the engine never discovers this as a plugin entry
// (see plugins/README.md, "Anatomy of a plugin").

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const LINEAR_API = 'https://api.linear.app/graphql';

/** POST a GraphQL query/mutation through the plugin's guarded ctx.fetch. */
export async function gql(ctx, query, variables = {}) {
  const res = await ctx.fetch(LINEAR_API, {
    method: 'POST',
    headers: {
      Authorization: ctx.env.LINEAR_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  if (data.errors) throw new Error(`linear: ${JSON.stringify(data.errors)}`);
  return data.data;
}

/** Linear priority derived from a career-ops match score (1-5). */
export function scoreToPriority(score) {
  const n = parseFloat(String(score));
  if (!Number.isFinite(n)) return 0; // No priority
  if (n >= 4.5) return 1; // Urgent
  if (n >= 4.0) return 2; // High
  if (n >= 3.0) return 3; // Medium
  return 4; // Low
}

/**
 * Find an existing Linear identifier (e.g. "CIN-39") in a tracker row's Notes
 * cell. If `teamKey` is set, only that prefix matches; otherwise any
 * TEAM-123-shaped token matches, so this works without knowing your team key.
 */
export function findIdentifier(notes, teamKey) {
  const re = teamKey ? new RegExp(`\\b(${teamKey}-\\d+)\\b`) : /\b([A-Z]{2,10}-\d+)\b/;
  const m = (notes || '').match(re);
  return m ? m[1] : null;
}

/** Extract the job URL from the report file a tracker row links to. */
export function extractUrlFromReport(reportCell, cwd = process.cwd()) {
  const m = (reportCell || '').match(/\(([^)]+)\)/);
  if (!m) return null;
  // Report links are written relative to data/applications.md's own directory
  // (see AGENTS.md "Report link normalization") — resolve from there, not cwd.
  const abs = path.resolve(cwd, 'data', m[1]);
  if (!existsSync(abs)) return null;
  const content = readFileSync(abs, 'utf8');
  const urlMatch = content.match(/\*\*URL:\*\*\s*(https?:\/\/\S+)/);
  return urlMatch ? urlMatch[1] : null;
}

/** Build the Linear issue description body for one tracker row. */
export function buildDescription(row) {
  const url = extractUrlFromReport(row.report);
  const reportMatch = (row.report || '').match(/\(([^)]+)\)/);
  const parts = [];
  if (url) parts.push(url);
  if (row.role && row.role !== '—') parts.push(`**Role:** ${row.role}`);
  if (row.score && row.score !== '—') parts.push(`**Score:** ${row.score}`);
  if (reportMatch) parts.push(`**Report:** [View report](${reportMatch[1]})`);
  return parts.join('\n');
}

// One query per team per process, not one per row.
const stateCache = new Map();

/** Resolve a Linear workflow state name (e.g. "Interviewing") to its id. */
export async function findWorkflowStateId(ctx, teamId, stateName) {
  let states = stateCache.get(teamId);
  if (!states) {
    const data = await gql(
      ctx,
      // Linear's filter comparators expect ID, not String, for team.id.eq —
      // confirmed via live introspection (String! is rejected with a
      // GRAPHQL_VALIDATION_FAILED type-mismatch error).
      `query($teamId: ID!) { workflowStates(filter: { team: { id: { eq: $teamId } } }) { nodes { id name } } }`,
      { teamId },
    );
    states = data.workflowStates.nodes;
    stateCache.set(teamId, states);
  }
  return states.find(s => s.name === stateName)?.id || null;
}

/** career-ops canonical status -> Linear workflow state name. */
export const DEFAULT_STATE_MAP = {
  Evaluated: 'To Apply',
  Applied: 'Applied',
  Responded: 'Contacted',
  Interview: 'Interviewing',
  Offer: 'Done',
  Rejected: 'Rejected',
  Discarded: 'Canceled',
  SKIP: 'Canceled',
};

/** Linear workflow state name -> career-ops canonical status (reverse of the above, plus common defaults). */
export const FROM_LINEAR_STATE = {
  'To Apply': 'Evaluated',
  Backlog: 'Evaluated',
  Applied: 'Applied',
  Contacted: 'Responded',
  Interviewing: 'Interview',
  Done: 'Offer',
  Rejected: 'Rejected',
  Canceled: 'Discarded',
  Duplicate: 'Discarded',
};
