import assert from 'node:assert/strict';
import test from 'node:test';
import { changeIndexKey, changeIndexPrefix, createChangeIndex } from '../src/change-index.js';

test('indexes multiple changes per project and filters out issues the viewer cannot access', async () => {
  const map = new Map();
  const storage = {
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
  };
  const queryByPrefix = async (prefix) => ({
    results: [...map.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => ({ key, value })),
    nextCursor: null,
  });

  const index = createChangeIndex({
    storage,
    queryByPrefix,
    filterVisibleIssues: async (keys) => keys.filter((k) => k !== 'PLAT-2'),
  });

  assert.equal(
    changeIndexKey('ari:cloud:ecosystem::installation/inst-1', 'PLAT', 'PLAT-1'),
    'idx:ari_cloud_ecosystem__installation_inst-1:PLAT:PLAT-1',
  );
  assert.ok(changeIndexPrefix('inst-1', 'PLAT').startsWith('idx:'));

  await index.upsertEntry({
    installationId: 'inst-1',
    projectKey: 'PLAT',
    issueKey: 'PLAT-1',
    summary: 'Sensor cutover',
    cutover: {
      version: 1,
      updatedAt: '2026-12-01T10:00:00Z',
      change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1'] },
    },
    evaluation: { verdict: 'blocked', findings: [{ severity: 'blocker' }], reviews: [{ status: 'missing' }] },
  });

  await index.upsertEntry({
    installationId: 'inst-1',
    projectKey: 'PLAT',
    issueKey: 'PLAT-2',
    summary: 'Restricted valve cutover',
    cutover: {
      version: 1,
      updatedAt: '2026-12-01T11:00:00Z',
      change: { part: 'VLV-210', fromRevision: 'R1', toRevision: 'R2', effectiveDate: '2026-12-22', sites: ['Plant-2'] },
    },
    evaluation: { verdict: 'review-in-progress', findings: [], reviews: [] },
  });

  const queue = await index.listQueue({ installationId: 'inst-1', projectKey: 'PLAT' });
  assert.equal(queue.items.length, 1);
  assert.equal(queue.items[0].issueKey, 'PLAT-1');
  assert.equal(queue.items[0].part, 'SNS-400');
});
