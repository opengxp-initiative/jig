import test from 'node:test';
import assert from 'node:assert/strict';
import { canEdit } from '../record.ts';

// @verifies REQ-0001.1
// @case TC-0001-01
test('an approved record requires a reason', () => {
  assert.equal(canEdit('   '), false);
  assert.equal(canEdit('Corrected transcription'), true);
});
