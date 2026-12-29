import test from 'node:test';
import assert from 'node:assert/strict';
import { canEdit } from './record.ts';
test('an edit with a reason is possible', () => assert.equal(canEdit('corrected'), true));
