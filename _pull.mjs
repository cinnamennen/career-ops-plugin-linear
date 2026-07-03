#!/usr/bin/env node
// _pull.mjs — the READ side of the linear sync: reports Linear state against
// data/applications.md as a diff. This does NOT write the tracker itself —
// no plugin hook is allowed to (see index.mjs header, docs/PLUGINS.md). It's
// standalone (not run via `plugins.mjs run`, no ctx/hook machinery) so it
// works headless. In an agent session, skill.md instructs the agent to run
// this, read the diff, and apply it to applications.md's Status/Notes
// columns directly — that combination is the full pull side of the sync.
//
// Usage: node plugins.local/linear/_pull.mjs
// Requires: config/plugins.yml -> plugins.linear.teamId, LINEAR_API_KEY in .env.

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { gql, FROM_LINEAR_STATE } from './_linear.mjs';

const ROOT = process.cwd();

function loadDotenv() {
  const envPath = path.join(ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const [k, ...v] = line.trim().split('=');
    if (k && !k.startsWith('#') && !process.env[k]) process.env[k] = v.join('=').replace(/^["']|["']$/g, '');
  }
}

function loadSettings() {
  const p = path.join(ROOT, 'config', 'plugins.yml');
  if (!existsSync(p)) throw new Error('config/plugins.yml not found — see config/plugins.example.yml, then add a plugins.linear block');
  const cfg = yaml.load(readFileSync(p, 'utf8')) || {};
  const settings = cfg?.plugins?.linear;
  if (!settings?.teamId) throw new Error('plugins.linear.teamId is not set in config/plugins.yml');
  return settings;
}

async function fetchAllIssues(ctx, teamId) {
  const query = `
    query($teamId: ID!, $after: String) {
      issues(filter: { team: { id: { eq: $teamId } } }, orderBy: createdAt, first: 250, after: $after, includeArchived: true) {
        nodes { identifier title state { name } }
        pageInfo { hasNextPage endCursor }
      }
    }`;
  const all = [];
  let after = null;
  do {
    const data = await gql(ctx, query, { teamId, after });
    all.push(...data.issues.nodes);
    if (!data.issues.pageInfo.hasNextPage) break;
    after = data.issues.pageInfo.endCursor;
  } while (true);
  return all;
}

/** Minimal read of applications.md — just enough to find linked identifiers + current status. */
function parseTrackerRows() {
  const trackerPath = path.join(ROOT, 'data', 'applications.md');
  if (!existsSync(trackerPath)) return [];
  const lines = readFileSync(trackerPath, 'utf8').split('\n');
  const rows = [];
  for (const line of lines) {
    if (!line.startsWith('|') || line.startsWith('| #') || /^\|[\s|:-]+\|?$/.test(line)) continue;
    const cells = line.split('|').map(c => c.trim());
    const notes = cells[9] || '';
    const m = notes.match(/\b([A-Z]{2,10}-\d+)\b/);
    if (!m) continue;
    rows.push({ identifier: m[1], company: cells[3] || '', status: cells[6] || '' });
  }
  return rows;
}

async function main() {
  loadDotenv();
  const settings = loadSettings();
  if (!process.env.LINEAR_API_KEY) throw new Error('LINEAR_API_KEY not set in .env — see .env.example');

  const ctx = { env: { LINEAR_API_KEY: process.env.LINEAR_API_KEY }, fetch: globalThis.fetch };

  console.log('Fetching issues from Linear...');
  const issues = await fetchAllIssues(ctx, settings.teamId);
  const byIdentifier = new Map(issues.map(i => [i.identifier, i]));
  const tracked = parseTrackerRows();
  const trackedIds = new Set(tracked.map(r => r.identifier));

  console.log(`\n${issues.length} issue(s) in Linear, ${tracked.length} linked row(s) in applications.md\n`);

  let drift = 0;
  for (const row of tracked) {
    const issue = byIdentifier.get(row.identifier);
    if (!issue) {
      console.log(`⚠️  ${row.identifier} (${row.company}) — no longer found in Linear`);
      continue;
    }
    const linearStatus = FROM_LINEAR_STATE[issue.state?.name] ?? issue.state?.name;
    if (linearStatus !== row.status) {
      console.log(`↕  ${row.identifier} (${row.company}) — tracker says "${row.status}", Linear says "${issue.state?.name}" → set tracker Status to "${linearStatus}"`);
      drift++;
    }
  }

  const untracked = issues.filter(i => !trackedIds.has(i.identifier));
  if (untracked.length) {
    console.log(`\n${untracked.length} Linear issue(s) not linked to any tracker row:`);
    for (const i of untracked.slice(0, 20)) console.log(`  • ${i.identifier} — ${i.title} (${i.state?.name})`);
    if (untracked.length > 20) console.log(`  … and ${untracked.length - 20} more`);
  }

  console.log(
    drift
      ? `\n${drift} row(s) drifted — update applications.md's Status column to match, or run \`node plugins.mjs run linear export\` to push the tracker's version back to Linear instead.`
      : '\n✅ No drift.',
  );
}

main().catch(e => { console.error(e.message); process.exit(1); });
