import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

function reopen(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const record = db.prepare("SELECT value, revision FROM records WHERE id = 'QC-017'").get();
    const history = db.prepare('SELECT operation, id, prior, replacement, reason FROM history ORDER BY rowid').all();
    return { value: record?.value, revision: record?.revision, history: history.map(row => ({ ...row })) };
  } finally {
    db.close();
  }
}

function submit(path: string, operation: string, fault: 'rollback' | 'lost' | 'none') {
  const db = new DatabaseSync(path);
  try {
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('SELECT operation FROM history WHERE operation = ?').get(operation)) {
      db.exec('ROLLBACK');
      return 'Already applied';
    }
    const prior = db.prepare("SELECT value FROM records WHERE id = 'QC-017'").get();
    db.prepare("UPDATE records SET value = 'Lot 71', revision = revision + 1 WHERE id = 'QC-017'").run();
    db.prepare("INSERT INTO history VALUES (?, 'QC-017', ?, 'Lot 71', 'Corrected transcription')").run(
      operation,
      prior!.value,
    );
    db.exec(fault === 'rollback' ? 'ROLLBACK' : 'COMMIT');
    // The faulty client reports success even after a rollback.
    return fault === 'lost' ? 'Unknown' : 'Saved';
  } finally {
    db.close();
  }
}

export function recordExercise() {
  const dir = mkdtempSync(join(tmpdir(), 'jig-record-'));
  try {
    const path = join(dir, 'record.db');
    const db = new DatabaseSync(path);
    try {
      db.exec(`CREATE TABLE records (id TEXT PRIMARY KEY, value TEXT, revision INTEGER);
       CREATE TABLE history (operation TEXT PRIMARY KEY, id TEXT, prior TEXT, replacement TEXT, reason TEXT);
       INSERT INTO records VALUES ('QC-017', 'Lot 17', 1);`);
    } finally {
      db.close();
    }
    const before = reopen(path);
    const attempts = (
      [
        ['edit-1', 'rollback'],
        ['edit-2', 'lost'],
        ['edit-2', 'none'],
      ] as const
    ).map(([operation, fault]) => ({
      operation,
      client: submit(path, operation, fault),
      observed: reopen(path),
    }));
    assert.deepEqual(before, { value: 'Lot 17', revision: 1, history: [] });
    assert.deepEqual(
      attempts.map(a => a.client),
      ['Saved', 'Unknown', 'Already applied'],
    );
    assert.deepEqual(attempts[0].observed, before);
    assert.deepEqual(attempts[1].observed, {
      value: 'Lot 71',
      revision: 2,
      history: [
        {
          operation: 'edit-2',
          id: 'QC-017',
          prior: 'Lot 17',
          replacement: 'Lot 71',
          reason: 'Corrected transcription',
        },
      ],
    });
    assert.deepEqual(attempts[2], { ...attempts[1], client: 'Already applied' });
    return { before, attempts };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
