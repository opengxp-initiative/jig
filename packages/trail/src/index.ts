import { canonicalJson, canonicalDigest, type Digest } from '@opengxp/kit';
import { GENESIS } from '@opengxp/ink-format';
import { writeFileSync } from 'node:fs';

export function trailOf(events: readonly unknown[]) {
  let head: Digest = GENESIS;
  const lines = events.map((event, i) => {
    const row = { seq: i + 1, prev: head, event };
    head = canonicalDigest(row);
    return canonicalJson(row) + '\n';
  });
  return { head, seq: events.length, jsonl: lines.join('') };
}
export function checkTrail(jsonl: string, expected: string) {
  if (!jsonl.endsWith('\n')) throw new Error('Truncated trail');
  const rows = jsonl
    .slice(0, -1)
    .split('\n')
    .map(line => JSON.parse(line));
  const trail = trailOf(rows.map(row => row.event));
  if (jsonl !== trail.jsonl || expected !== trail.head) throw new Error('Trail checkpoint mismatch');
  return rows.map(row => row.event);
}
// An export is written once. External retention and anchoring are separate controls.
export function writeTrail(path: string, events: readonly unknown[]) {
  const trail = trailOf(events);
  writeFileSync(path, trail.jsonl, { flag: 'wx', mode: 0o600, flush: true });
  return trail;
}
