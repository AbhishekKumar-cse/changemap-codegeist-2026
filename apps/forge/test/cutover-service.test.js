import assert from 'node:assert/strict';
import test from 'node:test';
import { createCutoverService } from '../src/cutover-service.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
  };
}

const baseContext = {
  installContext: 'ari:cloud:ecosystem::installation/inst-1',
  accountId: 'user-1',
  extension: { issue: { key: 'CM-42' } },
};

test('returns needs-information when no cutover is configured yet', async () => {
  const service = createCutoverService({
    storage: createMemoryStorage(),
    fetchIssue: async (key) => ({
      key,
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [{ key: 'BUG-9', summary: 'Calibration drift', status: 'Open', resolved: false }],
    }),
  });

  const state = await service.loadCutoverState(baseContext);
  assert.equal(state.cutover, null);
  assert.equal(state.evaluation.verdict, 'needs-information');
  assert.equal(state.inventoryConnected, false);
});

test('persists cutover record, rejects stale sign-off fingerprint, and invalidates on change', async () => {
  const storage = createMemoryStorage();
  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      key,
      summary: 'Sensor rev B cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [{ key: 'BUG-9', summary: 'Calibration drift', status: 'Done', resolved: true }],
    }),
  });

  const saved = await service.saveCutover(baseContext, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-20',
    sites: ['Plant-1'],
    documentLinks: [
      { id: 'doc-10', title: 'Assembly SOP', reviewedRevision: 'B' },
    ],
  });

  assert.equal(saved.cutover.version, 1);
  assert.equal(saved.evaluation.verdict, 'review-in-progress');

  await assert.rejects(
    () => service.submitSignoff(baseContext, { role: 'production', fingerprint: 'stale-fp' }),
    /Evidence changed/,
  );

  const prodReview = saved.evaluation.reviews.find((r) => r.role === 'production');
  const signed = await service.submitSignoff(baseContext, {
    role: 'production',
    fingerprint: prodReview.fingerprint,
    note: 'Verified Plant-1 floor',
  });

  assert.equal(signed.evaluation.reviews.find((r) => r.role === 'production').status, 'valid');

  const updated = await service.saveCutover(baseContext, {
    part: 'SNS-400',
    fromRevision: 'A',
    toRevision: 'B',
    effectiveDate: '2026-12-28',
    sites: ['Plant-1'],
    documentLinks: [
      { id: 'doc-10', title: 'Assembly SOP', reviewedRevision: 'B' },
    ],
  });

  assert.equal(updated.cutover.version, 2);
  assert.equal(updated.evaluation.reviews.find((r) => r.role === 'production').status, 'needs-review');
});
