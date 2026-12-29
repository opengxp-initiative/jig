import test from 'node:test';
import assert from 'node:assert/strict';
import { canEdit } from '../record.ts';

// @verifies REQ-0002.1
// @case TC-0002-01
test('a horizontal tab alone cannot justify an edit', () => {
  assert.equal(canEdit('\t'), false);
});
