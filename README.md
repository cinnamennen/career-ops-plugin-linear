# career-ops-plugin-linear

A [career-ops](https://github.com/santifer/career-ops) plugin that syncs your
application tracker with [Linear](https://linear.app): push tracker rows
(status, score, report link) into Linear issues, and pull Linear's state back
as a reviewable diff.

## What it does

- **Push** (`export` hook): for each `data/applications.md` row linked to a
  Linear issue (via an identifier like `CIN-39` anywhere in its Notes
  column), updates that issue's description (job URL, role, score, report
  link) and priority (derived from score) and state (derived from status).
  Rows with no linked issue get a new one created, scoped by `statuses`
  (default: only `Applied`/`Responded`/`Interview`/`Offer` — the active
  pipeline, so old `Evaluated`/`Rejected`/`Discarded`/`SKIP` rows that were
  never pushed to Linear don't flood it with new issues) — or disable
  creation entirely with `createMissing: false`.
- **Pull** (`_pull.mjs`, standalone): reports drift between Linear's current
  state and the tracker — which rows disagree, which Linear issues aren't
  linked to any row yet. It does not write the tracker itself; in an agent
  session, `skill.md` instructs the agent to apply the diff for you, which is
  what makes this a full two-way sync rather than a one-way export.

## Install

```bash
node plugins.mjs install https://github.com/cinnamennen/career-ops-plugin-linear
```

(Or copy this directory into your own `plugins.local/linear/` for private use
without installing/publishing.)

## Configure (`config/plugins.yml`)

```yaml
linear:
  enabled: true
  teamId: "your-linear-team-uuid"
  teamKey: "CIN"          # optional
  createMissing: true     # optional, default true
  statuses: [Applied, Responded, Interview, Offer]  # optional, default shown
```

`.env`: `LINEAR_API_KEY` — create one at https://linear.app/settings/api.

## Run

```bash
node plugins.mjs enable linear --confirm
node plugins.mjs run linear export             # push tracker -> Linear
node plugins.mjs run linear export --dry-run    # preview, no writes
node plugins.local/linear/_pull.mjs             # pull: Linear -> diff report
```

## License

MIT
