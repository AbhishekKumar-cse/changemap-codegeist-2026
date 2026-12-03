import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfluencePublisher, renderConfluencePassportStorage } from '../src/confluence-publisher.js';

test('Confluence Passport publisher escapes XHTML, creates a page from linked space, and updates in place', async () => {
  const map = new Map();
  const storage = {
    async get(k) { return map.get(k); },
    async set(k, v) { map.set(k, structuredClone(v)); },
  };
  const calls = [];
  const publisher = createConfluencePublisher({
    storage,
    confluenceApi: {
      async listSpaces() {
        return [{ id: '9001', key: 'ENG', name: 'Engineering', type: 'global' }];
      },
      async getPage(pageId) {
        calls.push(['getPage', pageId]);
        return { id: pageId, spaceId: '9001', version: { number: 2 } };
      },
      async createPage(body) {
        calls.push(['createPage', body]);
        return {
          id: '77701',
          spaceId: body.spaceId,
          title: body.title,
          _links: { base: 'https://example.atlassian.net/wiki', webui: '/spaces/ENG/pages/77701' },
        };
      },
      async updatePage(pageId, body) {
        calls.push(['updatePage', pageId, body]);
        return {
          id: pageId,
          spaceId: '9001',
          title: body.title,
          _links: { base: 'https://example.atlassian.net/wiki', webui: '/spaces/ENG/pages/77701' },
        };
      },
    },
  });

  const sampleCutover = {
    version: 3,
    change: { part: 'SNS-400', fromRevision: 'A', toRevision: 'B', effectiveDate: '2026-12-20', sites: ['Plant-1 & 2'] },
    documentLinks: [{ id: '3833857', title: 'Assembly SOP' }],
    passports: [
      { passportId: 'pp-101', verdict: 'review-in-progress', cutoverVersion: 3, policyVersion: '2026-12-01.1', capturedAt: '2026-12-03T12:00:00Z', findings: [], waves: [] },
    ],
    history: [],
  };

  const html = renderConfluencePassportStorage({
    issue: { key: 'PLAT-1', summary: 'Cutover <Alpha & Beta>' },
    cutover: sampleCutover,
    passport: sampleCutover.passports[0],
    lots: [{ lot: 'LOT-1', revision: 'A', site: 'Plant-1', quantity: 5, disposition: 'consumed', version: 2 }],
    evaluation: { reviews: [{ role: 'production', status: 'valid', fingerprint: 'fp-123' }] },
    economics: { scrapExposureUsd: 0, legacyUnits: 0, totalDailyBurn: 0, daysUntilCutover: 17, requiredBurnPerDay: 0 },
  });
  assert.ok(html.includes('Cutover &lt;Alpha &amp; Beta&gt;'));
  assert.ok(html.includes('ac:name="status"'));

  const first = await publisher.publishPassportPage({
    state: {
      issue: { key: 'PLAT-1', summary: 'Sensor Rev B' },
      cutover: sampleCutover,
      lots: [],
      evaluation: { reviews: [] },
      economics: {},
    },
    installationId: 'inst-1',
    actorAccountId: 'user-1',
  });
  assert.equal(first.published, true);
  assert.equal(first.pageId, '77701');
  assert.equal(calls.some((c) => c[0] === 'createPage'), true);

  const updatedCutover = await storage.get('cutover:inst-1:PLAT-1');
  assert.equal(updatedCutover.confluencePassport.pageId, '77701');

  const second = await publisher.publishPassportPage({
    state: {
      issue: { key: 'PLAT-1', summary: 'Sensor Rev B' },
      cutover: updatedCutover,
      lots: [],
      evaluation: { reviews: [] },
      economics: {},
    },
    installationId: 'inst-1',
    actorAccountId: 'user-1',
  });
  assert.equal(second.pageId, '77701');
  assert.equal(calls.some((c) => c[0] === 'updatePage'), true);
});
