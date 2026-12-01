import assert from 'node:assert/strict';
import test from 'node:test';
import { createCutoverService } from '../src/cutover-service.js';
import { createRovoActions } from '../src/rovo-actions.js';

test('Rovo and MCP actions validate issueKey, respect user permissions, and return cutover impact', async () => {
  const map = new Map();
  const storage = {
    async get(key) { return map.get(key); },
    async set(key, val) { map.set(key, structuredClone(val)); },
  };

  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => {
      if (key === 'SECRET-1') {
        throw new Error('You cannot view this issue');
      }
      return {
        id: '10001',
        key,
        projectKey: 'PLAT',
        summary: 'Sensor cutover',
        status: 'In Progress',
        type: 'Task',
        linkedIssues: [],
      };
    },
    inventoryClient: {
      async listByPart() {
        return {
          part: 'SNS-400',
          lots: [{ part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', version: 0 }],
        };
      },
    },
  });

  const baseCtx = {
    installContext: 'ari:cloud:ecosystem::installation/inst-1',
    cloudId: 'cloud-1',
    accountId: 'user-1',
  };

  await service.saveCutover(
    { ...baseCtx, extension: { issue: { key: 'PLAT-1' } } },
    { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1'], documentLinks: [] },
  );

  const actions = createRovoActions(service);

  await assert.rejects(() => actions.getChangeImpact({}, baseCtx), /issueKey is required/);
  await assert.rejects(() => actions.getChangeImpact({ issueKey: 'SECRET-1' }, baseCtx), /cannot view/);

  const impact = await actions.getChangeImpact({ issueKey: 'PLAT-1' }, baseCtx);
  assert.equal(impact.issueKey, 'PLAT-1');
  assert.equal(impact.verdict, 'blocked');
  assert.equal(impact.findings.length, 1);
  assert.equal(impact.lots.length, 1);

  const reviews = await actions.listOpenReviews({ issueKey: 'PLAT-1' }, baseCtx);
  assert.equal(reviews.openReviews.length, 3);
  assert.equal(reviews.verdict, 'blocked');
});
