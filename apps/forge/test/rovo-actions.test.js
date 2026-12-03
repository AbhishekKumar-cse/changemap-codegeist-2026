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

  const actions = createRovoActions(service, {
    async listPortfolioConflicts({ projectKey }) {
      return {
        projectKey,
        analyzedCount: 2,
        alerts: [{ id: 'clash-1', part: 'SNS-400', kind: 'revision-collision', severity: 'high' }],
        truncated: false,
      };
    },
  });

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

  const sim = await actions.simulateWhatIf({ issueKey: 'PLAT-1', disposition: 'consumed' }, baseCtx);
  assert.equal(sim.simulated, true);
  assert.equal(sim.canSignOff, false);
  assert.equal(sim.baseBlockerCount, 1);
  assert.equal(sim.simulatedBlockerCount, 0);
  assert.equal(sim.simulatedVerdict, 'review-in-progress');

  await assert.rejects(() => actions.getPortfolioConflicts({}, baseCtx), /projectKey is required/);
  const conflicts = await actions.getPortfolioConflicts({ projectKey: 'plat' }, baseCtx);
  assert.equal(conflicts.projectKey, 'PLAT');
  assert.equal(conflicts.alertCount, 1);
});

test('Rovo and MCP confirmation-gated write actions require confirm=true and mutate safely', async () => {
  const map = new Map();
  const storage = {
    async get(key) { return map.get(key); },
    async set(key, val) { map.set(key, structuredClone(val)); },
  };
  let lots = [
    { part: 'SNS-400', lot: 'LOT-101', revision: 'A', site: 'Plant-1', quantity: 12, disposition: 'available', unitCost: 48, dailyBurnRate: 1.5, version: 1 },
  ];
  const createdTasks = [];
  const publishedComments = [];
  const publishedPages = [];

  const service = createCutoverService({
    storage,
    fetchIssue: async (key) => ({
      id: '10001',
      key,
      projectKey: 'PLAT',
      summary: 'Sensor cutover',
      status: 'In Progress',
      type: 'Task',
      linkedIssues: [],
    }),
    createJiraReviewTask: async ({ role }) => {
      const key = `PLAT-${createdTasks.length + 20}`;
      createdTasks.push({ role, key });
      return { key, url: `https://example.atlassian.net/browse/${key}` };
    },
    inventoryClient: {
      async listByPart() {
        return { part: 'SNS-400', lots };
      },
      async publishEvent(event) {
        lots = lots.map((l) => (l.lot === event.lot ? { ...l, ...event } : l));
        return { outcome: 'applied', event };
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

  const actions = createRovoActions(service, null, {
    async postPassportComment({ issueKey, passportId }) {
      publishedComments.push({ issueKey, passportId });
      return { posted: true, commentId: 'cmt-99', passportId };
    },
    async publishPassportConfluence({ issueKey, passportId }) {
      publishedPages.push({ issueKey, passportId });
      return { published: true, pageId: 'pg-99', url: 'https://example.atlassian.net/wiki/pages/99', passportId };
    },
  });

  await assert.rejects(
    () => actions.createRemediationSubtasks({ issueKey: 'PLAT-1' }, baseCtx),
    /Explicit user confirmation/,
  );
  const subtasks = await actions.createRemediationSubtasks({ issueKey: 'PLAT-1', roles: 'production,quality', confirm: true }, baseCtx);
  assert.equal(subtasks.confirmed, true);
  assert.deepEqual(subtasks.rolesProcessed, ['production', 'quality']);
  assert.equal(createdTasks.length, 2);

  await assert.rejects(
    () => actions.recordLotDisposition({ issueKey: 'PLAT-1', lot: 'LOT-101', disposition: 'consumed' }, baseCtx),
    /Explicit user confirmation/,
  );
  const mutated = await actions.recordLotDisposition({ issueKey: 'PLAT-1', lot: 'LOT-101', disposition: 'consumed', confirm: true }, baseCtx);
  assert.equal(mutated.confirmed, true);
  assert.equal(mutated.quantity, 0);
  assert.equal(mutated.blockerCount, 0);
  assert.equal(mutated.verdict, 'review-in-progress');

  const passportRes = await actions.publishCutoverPassport({ issueKey: 'PLAT-1', target: 'both', confirm: true }, baseCtx);
  assert.equal(passportRes.confirmed, true);
  assert.equal(passportRes.jiraCommentId, 'cmt-99');
  assert.equal(passportRes.confluencePageId, 'pg-99');
  assert.equal(publishedComments.length, 1);
  assert.equal(publishedPages.length, 1);
});
