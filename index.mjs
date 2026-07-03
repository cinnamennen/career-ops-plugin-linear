// @ts-check
// linear — career-ops plugin: push tracker state to Linear issues.
//
// This is the WRITE side of the sync (tracker -> Linear). The READ side
// (Linear -> tracker) is _pull.mjs, run directly (not through this hook) —
// no hook is allowed to overwrite data/applications.md, that file's format
// is owned exclusively by the engine's canonical writers. skill.md documents
// how the two sides combine into a full sync loop.
//
// Settings (config/plugins.yml -> plugins.linear):
//   teamId        REQUIRED  — your Linear team UUID (Linear Settings -> API,
//                             or GraphQL `{ teams { id key } }`)
//   teamKey       optional  — issue prefix, e.g. "CIN" (Linear Settings -> General).
//                             If unset, any TEAM-123-shaped identifier found in
//                             the tracker row's Notes column is used instead.
//   stateMap      optional  — override the canonical-status -> Linear-state-name
//                             mapping (see _linear.mjs DEFAULT_STATE_MAP)
//   createMissing optional  — create a Linear issue for tracker rows with no
//                             identifier yet (default: true)
//   statuses      optional  — which statuses are eligible for CREATE (default:
//                             ["Applied","Responded","Interview","Offer"] — the
//                             active pipeline, same convention as the obsidian
//                             plugin's export filter). [] = all statuses. Rows
//                             that are ALREADY linked (have an identifier) are
//                             always updated regardless of status — this only
//                             gates whether a brand-new issue gets created for
//                             an old Evaluated/Rejected/Discarded/SKIP row.

import {
  gql, scoreToPriority, findIdentifier, buildDescription,
  findWorkflowStateId, DEFAULT_STATE_MAP,
} from './_linear.mjs';

const DEFAULT_CREATE_STATUSES = ['Applied', 'Responded', 'Interview', 'Offer'];

export default {
  /**
   * export: push each tracker row's status/score/report link into its linked
   * Linear issue; optionally create a Linear issue for rows with none yet.
   * @param {{ applications: Array<Record<string,string>> }} snapshot
   * @param {any} ctx
   */
  async export(snapshot, ctx) {
    const teamId = ctx?.settings?.teamId;
    if (!teamId) throw new Error('linear: settings.teamId is required — set it in config/plugins.yml (plugins.linear.teamId)');
    const teamKey = ctx?.settings?.teamKey;
    const stateMap = { ...DEFAULT_STATE_MAP, ...(ctx?.settings?.stateMap || {}) };
    const createMissing = ctx?.settings?.createMissing !== false;
    const createStatuses = Array.isArray(ctx?.settings?.statuses) ? ctx.settings.statuses : DEFAULT_CREATE_STATUSES;
    const createStatusSet = createStatuses.length ? new Set(createStatuses.map(s => String(s).toLowerCase())) : null;

    const rows = (snapshot?.applications || []).filter(r => (r.company || '').trim() && (r.role || '').trim());
    if (rows.length === 0) return { pushed: 0 };

    let pushed = 0;
    let created = 0;
    const failures = [];

    for (const row of rows) {
      const identifier = findIdentifier(row.notes, teamKey);
      const stateName = stateMap[row.status];
      const priority = scoreToPriority(row.score);
      const description = buildDescription(row);

      const eligibleToCreate = createMissing && (!createStatusSet || createStatusSet.has(String(row.status || '').trim().toLowerCase()));

      if (ctx.dryRun) {
        if (identifier) {
          ctx.log(`would update ${identifier}: ${row.company} — ${row.role} (state=${stateName || '?'}, priority=${priority})`);
          pushed++;
        } else if (eligibleToCreate) {
          ctx.log(`would create: ${row.company} — ${row.role} (state=${stateName || '?'}, priority=${priority})`);
          pushed++;
        } else if (!identifier) {
          ctx.log(`would skip (status "${row.status}" not in create scope): ${row.company} — ${row.role}`);
        }
        continue;
      }

      // Per-row resilience: one bad row (a stale identifier, a transient API
      // error) shouldn't abort the rest of the batch.
      try {
        if (identifier) {
          // Linear has no issueByIdentifier query field (confirmed via live
          // schema introspection) — `issue(id:)` accepts the human-readable
          // identifier (e.g. "CIN-133") directly, verified against the real API.
          const found = await gql(ctx, `query($id: String!) { issue(id: $id) { id } }`, { id: identifier });
          if (!found?.issue) {
            ctx.log(`linear: ${identifier} not found in Linear (${row.company}) — skipping`);
            continue;
          }
          const stateId = stateName ? await findWorkflowStateId(ctx, teamId, stateName) : null;
          await gql(
            ctx,
            `mutation($id: String!, $desc: String!, $priority: Int!${stateId ? ', $stateId: String!' : ''}) {
              issueUpdate(id: $id, input: { description: $desc, priority: $priority${stateId ? ', stateId: $stateId' : ''} }) { success }
            }`,
            { id: found.issue.id, desc: description, priority, ...(stateId ? { stateId } : {}) },
          );
          pushed++;
        } else if (eligibleToCreate) {
          // IssueCreateInput takes stateId, not stateName (Linear's API
          // rejects stateName with a GRAPHQL_VALIDATION_FAILED error) —
          // resolve it the same way the update path does.
          const createStateId = await findWorkflowStateId(ctx, teamId, stateName || 'Backlog');
          const data = await gql(
            ctx,
            `mutation($teamId: String!, $title: String!, $desc: String!${createStateId ? ', $stateId: String!' : ''}) {
              issueCreate(input: { teamId: $teamId, title: $title, description: $desc${createStateId ? ', stateId: $stateId' : ''} }) {
                success
                issue { identifier url }
              }
            }`,
            { teamId, title: row.company, desc: description, ...(createStateId ? { stateId: createStateId } : {}) },
          );
          const issue = data?.issueCreate?.issue;
          if (issue) {
            ctx.log(`linear: created ${issue.identifier} for ${row.company} — ${row.role} (add "${issue.identifier}" to its Notes column to keep it linked)`);
            created++;
            pushed++;
          }
        }
      } catch (err) {
        ctx.log(`linear: failed on ${row.company} — ${row.role}: ${err.message}`);
        failures.push({ company: row.company, role: row.role, error: err.message });
      }
    }

    return { pushed, created, failures: failures.length ? failures : undefined };
  },
};
