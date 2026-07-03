---
name: career-ops-plugin-linear
description: How to run the linear plugin's full sync (push + pull) and what its settings mean.
license: MIT
---

# linear

> This file teaches an AI agent how to drive THIS plugin. Keep it scoped to the
> plugin's own domain — it must not instruct the agent to edit core files, change
> scoring, or act outside the plugin's declared hooks.

## The full sync loop

This plugin has one formal hook (`export`, tracker → Linear) plus a
standalone script (`_pull.mjs`, Linear → tracker) that together form a
two-way sync. Only `export` is engine-invoked; `_pull.mjs` never writes
`data/applications.md` itself — no plugin hook is allowed to (see
`docs/PLUGINS.md`). In a session, drive both halves:

1. **Push** (tracker → Linear): `node plugins.mjs run linear export`
   — pushes every linked row's status, score, and report link into its
   Linear issue; creates a new issue for rows with no identifier yet
   (unless `createMissing: false`). Use `--dry-run` to preview.
2. **Pull** (Linear → tracker): `node plugins.local/linear/_pull.mjs`
   — reports drift: rows whose tracker Status no longer matches Linear's
   state, and Linear issues not yet linked to a tracker row. **When you (the
   agent) run this in a session, read its drift output and apply the
   Status/Notes changes to `data/applications.md` directly** — updating an
   existing row's Status/Notes is explicitly allowed by `AGENTS.md`'s
   Pipeline Integrity rules (only *adding new rows* is restricted to the
   `merge-tracker.mjs` TSV flow). That combination — script surfaces the
   diff, agent applies it — is the actual pull side of the sync.

## Settings (`config/plugins.yml` → `plugins.linear`)

```yaml
linear:
  enabled: true
  teamId: "your-linear-team-uuid"   # REQUIRED. Linear Settings -> API, or GraphQL: { teams { id key } }
  teamKey: "CIN"                    # optional. Your issue prefix (Linear Settings -> General).
                                     # If unset, any TEAM-123-shaped identifier in a row's Notes
                                     # column is used instead — works without knowing your key.
  createMissing: true               # optional, default true. Create a Linear issue for tracker
                                     # rows with no identifier yet.
  statuses: [Applied, Responded, Interview, Offer]  # optional. Which statuses are eligible for
                                     # CREATE (default shown = active pipeline only). [] = all
                                     # statuses, including old Evaluated/Rejected/Discarded/SKIP
                                     # rows never pushed to Linear before. Rows that already HAVE
                                     # an identifier are always updated regardless of status —
                                     # this only gates whether a brand-new issue gets created.
  # stateMap:                       # optional override of the canonical-status -> Linear-state
  #   Evaluated: "To Apply"         # mapping (defaults shown are career-ops's canonical 8 states
  #   Applied: "Applied"            # mapped to a typical Linear workflow — override to match
  #   Responded: "Contacted"        # your own team's state names).
  #   Interview: "Interviewing"
  #   Offer: "Done"
  #   Rejected: "Rejected"
  #   Discarded: "Canceled"
  #   SKIP: "Canceled"
```

`.env` needs `LINEAR_API_KEY` — create one at https://linear.app/settings/api.

## Linking a tracker row to a Linear issue

Put the Linear identifier (e.g. `CIN-39`) anywhere in that row's Notes
column. `export` looks for it there to decide whether to update an existing
issue or create a new one; when it creates one, it logs the new identifier
so you can add it back to Notes.
