import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_SETTINGS, normalizeSettings } from '../bili2nlm/utils/storage.js';

test('storage defaults compactTrigger to false and normalizes booleans', () => {
  assert.equal(DEFAULT_SETTINGS.compactTrigger, false);

  assert.equal(normalizeSettings({}).compactTrigger, false);
  assert.equal(normalizeSettings({ compactTrigger: true }).compactTrigger, true);
  assert.equal(normalizeSettings({ compactTrigger: 'yes' }).compactTrigger, false);
});
