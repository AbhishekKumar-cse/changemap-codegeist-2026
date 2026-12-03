import api, { invokeRemote, route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import Resolver from '@forge/resolver';
import { createChangeIndex, installationIndexPrefix } from './change-index.js';
import { createConfluencePublisher } from './confluence-publisher.js';
import { createCutoverService } from './cutover-service.js';
import { createDriftMonitor } from './drift-monitor.js';
import { createRovoActions } from './rovo-actions.js';
import { createTeamworkGraphClient } from './teamwork-graph.js';
import { createWorkflowValidator } from './workflow-validator.js';

const ResolverClass = Resolver.default ?? Resolver;
const resolver = new ResolverClass();

function originFromUrl(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return '';
  }
}

async function fetchIssueWithClient(jiraRequest, issueKey) {
  const response = await jiraRequest(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,issuetype,issuelinks,project`,
  );
  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 404
      ? 'You cannot view this issue'
      : `Jira could not load this issue (${response.status})`);
  }

  const issue = await response.json();
  const siteOrigin = originFromUrl(issue.self);

  const linkedIssues = (issue.fields.issuelinks ?? [])
    .map((link) => link.outwardIssue ?? link.inwardIssue)
    .filter(Boolean)
    .map((linked) => ({
      key: linked.key,
      summary: linked.fields?.summary ?? '',
      status: linked.fields?.status?.name ?? 'Unknown',
      resolved: linked.fields?.status?.statusCategory?.key === 'done',
      ...(siteOrigin ? { url: `${siteOrigin}/browse/${linked.key}` } : {}),
    }));

  return {
    id: issue.id,
    key: issue.key,
    projectKey: issue.fields.project?.key ?? '',
    summary: issue.fields.summary,
    status: issue.fields.status?.name ?? 'Unknown',
    type: issue.fields.issuetype?.name ?? 'Issue',
    siteOrigin,
    linkedIssues,
  };
}

function fetchIssue(issueKey) {
  return fetchIssueWithClient((path, opts) => api.asUser().requestJira(path, opts), issueKey);
}

function fetchIssueAsApp(issueKey) {
  return fetchIssueWithClient((path, opts) => api.asApp().requestJira(path, opts), issueKey);
}

async function fetchConfluencePageWithClient(confluenceRequest, pageId) {
  const response = await confluenceRequest(
    route`/wiki/api/v2/pages/${pageId}`,
  );
  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 404
      ? 'You do not have access to this Confluence page'
      : `Confluence could not load page ${pageId} (${response.status})`);
  }
  const page = await response.json();
  return {
    id: String(page.id ?? pageId),
    spaceId: page.spaceId ? String(page.spaceId) : '',
    title: page.title ?? `Page ${pageId}`,
    version: page.version,
    updatedAt: page.version?.createdAt ?? '',
    url: page._links?.base && page._links?.webui ? `${page._links.base}${page._links.webui}` : undefined,
  };
}

function fetchConfluencePage(pageId) {
  return fetchConfluencePageWithClient((path, opts) => api.asUser().requestConfluence(path, opts), pageId);
}

function fetchConfluencePageAsApp(pageId) {
  return fetchConfluencePageWithClient((path, opts) => api.asApp().requestConfluence(path, opts), pageId);
}

async function postAdfComment({ jiraRequest, issueKey, lines }) {
  const adfBody = {
    body: {
      type: 'doc',
      version: 1,
      content: lines.map((line) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: line }],
      })),
    },
  };
  const res = await jiraRequest(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(adfBody),
  });
  if (!res.ok) {
    throw new Error(`Could not post comment to ${issueKey} (${res.status})`);
  }
  return res.json();
}

async function createJiraReviewTask({ parentIssue, cutover, role }) {
  if (!parentIssue.projectKey) {
    throw new Error('Parent issue project key is unavailable');
  }
  const createRes = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: parentIssue.projectKey },
        issuetype: { name: 'Task' },
        summary: `[ChangeMap ${role}] Review ${cutover.change.part} (${cutover.change.fromRevision} -> ${cutover.change.toRevision})`,
      },
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Could not create Jira review task (${createRes.status})`);
  }
  const created = await createRes.json();

  await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: { name: 'Relates' },
      inwardIssue: { key: created.key },
      outwardIssue: { key: parentIssue.key },
    }),
  });

  return {
    key: created.key,
    url: parentIssue.siteOrigin ? `${parentIssue.siteOrigin}/browse/${created.key}` : undefined,
  };
}

const tunnelHeaders = process.env.TUNNEL_BYPASS === 'true' ? { 'bypass-tunnel-reminder': 'true' } : {};

const inventoryClient = {
  async listByPart(part) {
    const response = await invokeRemote('changemap-ingest', {
      path: `/v1/inventory?part=${encodeURIComponent(part)}`,
      method: 'GET',
      headers: tunnelHeaders,
    });
    if (!response.ok) {
      throw new Error(`Remote inventory returned ${response.status}`);
    }
    return response.json();
  },
  async listEvents(part, limit = 15) {
    try {
      const qs = new URLSearchParams();
      if (part) qs.set('part', part);
      qs.set('limit', String(limit));
      const response = await invokeRemote('changemap-ingest', {
        path: `/v1/inventory/events?${qs.toString()}`,
        method: 'GET',
        headers: tunnelHeaders,
      });
      if (!response.ok) return { part: part || null, events: [] };
      return response.json();
    } catch {
      return { part: part || null, events: [] };
    }
  },
  async importCsv(csv) {
    const response = await invokeRemote('changemap-ingest', {
      path: '/v1/inventory/import',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...tunnelHeaders,
      },
      body: JSON.stringify({ csv }),
    });
    if (!response.ok) {
      throw new Error(`Remote CSV import failed (${response.status})`);
    }
    return response.json();
  },
  async publishEvent(event) {
    const response = await invokeRemote('changemap-ingest', {
      path: '/v1/inventory/events',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...tunnelHeaders,
      },
      body: JSON.stringify(event),
    });
    if (!response.ok) {
      throw new Error(`Remote event publish failed (${response.status})`);
    }
    return response.json();
  },
};

const fetchGraphContext = createTeamworkGraphClient({
  requestGraph: (query, variables) => api.asUser().requestGraph(query, variables),
});

function queryIndexByPrefix(prefix, { cursor, limit = 25 } = {}) {
  let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(limit);
  if (cursor) q = q.cursor(cursor);
  return q.getMany();
}

const changeIndex = createChangeIndex({
  storage: kvs,
  queryByPrefix: queryIndexByPrefix,
  filterVisibleIssues: async (issueKeys) => {
    if (issueKeys.length === 0) return [];
    const jql = `key in (${issueKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',')})`;
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, fields: ['key'], maxResults: issueKeys.length }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.issues ?? []).map((item) => item.key);
  },
});

const confluencePublisher = createConfluencePublisher({
  storage: kvs,
  confluenceApi: {
    async listSpaces() {
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=25`);
      if (!res.ok) {
        throw new Error(res.status === 403
          ? 'Grant Confluence space permission (read:space:confluence) to list spaces'
          : `Confluence could not list spaces (${res.status})`);
      }
      const data = await res.json();
      return (data.results ?? []).map((sp) => ({
        id: String(sp.id),
        key: sp.key,
        name: sp.name,
        type: sp.type || 'global',
      }));
    },
    async getPage(pageId) {
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
      if (!res.ok) return null;
      return res.json();
    },
    async createPage(body) {
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(res.status === 403
          ? 'Grant Confluence page write permission (write:page:confluence) to publish Passports'
          : `Could not create Confluence Passport page (${res.status})`);
      }
      return res.json();
    },
    async updatePage(pageId, body) {
      const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(`Could not update Confluence Passport page (${res.status})`);
      }
      return res.json();
    },
  },
});

const driftMonitor = createDriftMonitor({
  storage: kvs,
  queryByPrefix: queryIndexByPrefix,
  fetchIssue: fetchIssueAsApp,
  fetchConfluencePage: fetchConfluencePageAsApp,
  inventoryClient,
  onIndexChange: (entry) => changeIndex.upsertEntry(entry),
  postDriftComment: ({
    issueKey,
    part,
    fromRevision,
    toRevision,
    prevVerdict,
    nextVerdict,
    blockerCount,
    topFindingMessage,
    reason,
  }) => postAdfComment({
    jiraRequest: (path, opts) => api.asApp().requestJira(path, opts),
    issueKey,
    lines: [
      `[ChangeMap Drift Alert] Readiness regressed for ${part} (${fromRevision} -> ${toRevision})`,
      `Verdict: ${prevVerdict} -> ${nextVerdict} | Active blockers: ${blockerCount} | Trigger: ${reason}`,
      ...(topFindingMessage ? [`Primary blocker: ${topFindingMessage}`] : []),
    ],
  }),
});

const service = createCutoverService({
  storage: kvs,
  fetchIssue,
  fetchConfluencePage,
  createJiraReviewTask,
  inventoryClient,
  fetchGraphContext,
  onIndexChange: (entry) => changeIndex.upsertEntry(entry),
});

function contextWithIssue(context, payload) {
  const issueKey = context?.extension?.issue?.key ?? (typeof payload?.issueKey === 'string' ? payload.issueKey.trim() : '');
  if (!issueKey) return context;
  return {
    ...context,
    extension: {
      ...(context?.extension ?? {}),
      issue: { key: issueKey },
    },
  };
}

resolver.define('getIssue', async ({ context, payload }) => {
  const state = await service.loadCutoverState(contextWithIssue(context, payload));
  return state.issue;
});

resolver.define('listChangeQueue', async ({ context, payload }) => {
  const installationId = context?.installContext ?? context?.cloudId;
  const projectKey = context?.extension?.project?.key ?? (typeof payload?.projectKey === 'string' ? payload.projectKey.trim() : '');
  if (!installationId || !projectKey) {
    throw new Error('Open ChangeMap from a Jira project to view the Change Queue');
  }
  return changeIndex.listQueue({
    installationId,
    projectKey,
    cursor: payload?.cursor,
    limit: payload?.limit ?? 25,
  });
});

resolver.define('listPortfolioConflicts', async ({ context, payload }) => {
  const installationId = context?.installContext ?? context?.cloudId;
  const projectKey = context?.extension?.project?.key ?? (typeof payload?.projectKey === 'string' ? payload.projectKey.trim() : '');
  if (!installationId || !projectKey) {
    throw new Error('Open ChangeMap from a Jira project to review portfolio conflicts');
  }
  return changeIndex.listPortfolioConflicts({ installationId, projectKey });
});

resolver.define('getConnectionsHealth', async ({ context }) => {
  let remoteOk = false;
  let remoteMessage = '';
  try {
    const res = await invokeRemote('changemap-ingest', {
      path: '/health',
      method: 'GET',
      headers: { 'bypass-tunnel-reminder': 'true' },
    });
    remoteOk = res.ok;
    remoteMessage = res.ok ? 'Connected (FIT remote)' : `HTTP ${res.status}`;
  } catch (error) {
    remoteMessage = error?.message || 'Remote unreachable';
  }
  return {
    siteUrl: context?.siteUrl ?? '',
    remoteInventory: { ok: remoteOk, message: remoteMessage },
  };
});

resolver.define('getCutoverState', ({ context, payload }) => service.loadCutoverState(contextWithIssue(context, payload)));
resolver.define('saveCutover', ({ context, payload }) => service.saveCutover(contextWithIssue(context, payload), payload));
resolver.define('recordSignoff', ({ context, payload }) => service.submitSignoff(contextWithIssue(context, payload), payload));
resolver.define('importInventoryCsv', ({ context, payload }) => service.importInventoryCsv(contextWithIssue(context, payload), payload));
resolver.define('publishInventoryEvent', ({ context, payload }) => service.publishInventoryEvent(contextWithIssue(context, payload), payload));
resolver.define('runWhatIf', ({ context, payload }) => service.runWhatIf(contextWithIssue(context, payload), payload?.mutations ?? payload));
resolver.define('saveWave', ({ context, payload }) => service.saveWave(contextWithIssue(context, payload), payload));
resolver.define('capturePassport', ({ context, payload }) => service.capturePassport(contextWithIssue(context, payload)));
resolver.define('createReviewTask', ({ context, payload }) => service.createReviewTask(contextWithIssue(context, payload), payload));
resolver.define('listStreamEvents', async ({ payload }) => inventoryClient.listEvents(payload?.part || '', payload?.limit ?? 12));

async function publishPassportCommentInternal({ ctx, passportId = '' }) {
  const state = await service.loadCutoverState(ctx);
  const issueKey = state.issue?.key;
  if (!issueKey) {
    throw new Error('Issue key is required');
  }
  const passports = state.cutover?.passports ?? [];
  const target = passportId
    ? passports.find((p) => p.passportId === passportId)
    : passports[passports.length - 1];
  if (!target) {
    throw new Error('Capture a Change Passport snapshot before posting a comment');
  }

  const lines = [
    `ChangeMap Release Passport: ${target.passportId}`,
    `Part: ${state.cutover?.change?.part || '—'} (${state.cutover?.change?.fromRevision || '?'} -> ${state.cutover?.change?.toRevision || '?'})`,
    `Verdict: ${target.verdict} (Cutover v${target.cutoverVersion}, Policy ${target.policyVersion})`,
    `Captured: ${target.capturedAt} | Findings: ${target.findings?.length ?? 0} | Waves: ${target.waves?.length ?? 0}`,
  ];

  const created = await postAdfComment({
    jiraRequest: (path, opts) => api.asUser().requestJira(path, opts),
    issueKey,
    lines,
  });
  return { posted: true, commentId: created?.id ?? '', passportId: target.passportId };
}

async function publishPassportConfluenceInternal({ ctx, passportId = '', spaceId = '' }) {
  const installationId = ctx?.installContext ?? ctx?.cloudId;
  if (!installationId) {
    throw new Error('Missing Forge installation context');
  }
  const state = await service.loadCutoverState(ctx);
  return confluencePublisher.publishPassportPage({
    state,
    installationId,
    spaceId,
    passportId,
    actorAccountId: ctx?.accountId ?? ctx?.principal?.accountId ?? '',
  });
}

resolver.define('postPassportComment', async ({ context, payload }) => {
  if (payload?.confirm !== true) {
    throw new Error('Explicit confirmation is required before posting to Jira comments');
  }
  return publishPassportCommentInternal({
    ctx: contextWithIssue(context, payload),
    passportId: payload?.passportId,
  });
});

resolver.define('listConfluenceSpaces', async () => {
  return confluencePublisher.listSpaces();
});

resolver.define('publishPassportConfluence', async ({ context, payload }) => {
  if (payload?.confirm !== true) {
    throw new Error('Explicit confirmation is required before publishing to Confluence');
  }
  const ctx = contextWithIssue(context, payload);
  const res = await publishPassportConfluenceInternal({
    ctx,
    passportId: payload?.passportId,
    spaceId: payload?.spaceId,
  });
  const updatedState = await service.loadCutoverState(ctx);
  return { ...res, state: updatedState };
});

function macroConfigKey(context) {
  const installationId = context?.installContext ?? context?.cloudId ?? 'default';
  const contentId = context?.extension?.content?.id ?? 'page';
  const localId = context?.localId ?? 'macro';
  return `macro:${installationId}:${contentId}:${localId}`;
}

resolver.define('getMacroConfig', async ({ context }) => {
  const nativeIssueKey = context?.extension?.config?.issueKey;
  if (nativeIssueKey) {
    return { issueKey: nativeIssueKey, source: 'macro-param' };
  }
  const saved = await kvs.get(macroConfigKey(context));
  return saved ?? { issueKey: '', source: 'unbound' };
});

resolver.define('saveMacroConfig', async ({ context, payload }) => {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim().toUpperCase() : '';
  if (!issueKey) {
    throw new Error('issueKey is required');
  }
  const value = {
    issueKey,
    updatedAt: new Date().toISOString(),
    source: 'kvs',
  };
  await kvs.set(macroConfigKey(context), value);
  return value;
});

resolver.define('searchCutoverIssues', async ({ context }) => {
  const installationId = context?.installContext ?? context?.cloudId;
  if (!installationId) return { items: [] };
  const page = await queryIndexByPrefix(installationIndexPrefix(installationId), { limit: 50 });
  const rawItems = (page?.results ?? []).map((row) => row.value).filter(Boolean);
  if (rawItems.length === 0) return { items: [] };
  const jql = `key in (${rawItems.map((item) => `"${String(item.issueKey).replace(/"/g, '')}"`).join(',')})`;
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields: ['key'], maxResults: rawItems.length }),
  });
  if (!res.ok) return { items: [] };
  const data = await res.json();
  const visible = new Set((data.issues ?? []).map((i) => i.key));
  const items = rawItems
    .filter((item) => visible.has(item.issueKey))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { items };
});

resolver.define('runDriftCheck', async ({ context, payload }) => {
  const installationId = context?.installContext ?? context?.cloudId;
  const projectKey = context?.extension?.project?.key ?? (typeof payload?.projectKey === 'string' ? payload.projectKey.trim() : '');
  if (!installationId || !projectKey) {
    throw new Error('Project key is required to run drift check');
  }
  return driftMonitor.scanProject({
    installationId,
    projectKey,
    reason: 'manual-control-tower-check',
    postComments: payload?.postComments === true,
  });
});

export const handler = resolver.getDefinitions();

const rovoActions = createRovoActions(service, changeIndex, {
  postPassportComment: ({ context, passportId }) => publishPassportCommentInternal({ ctx: context, passportId }),
  publishPassportConfluence: ({ context, passportId, spaceId }) => publishPassportConfluenceInternal({ ctx: context, passportId, spaceId }),
});

export async function getChangeImpact(payload, context) {
  return rovoActions.getChangeImpact(payload, context);
}

export async function listOpenReviews(payload, context) {
  return rovoActions.listOpenReviews(payload, context);
}

export async function simulateCutoverWhatIf(payload, context) {
  return rovoActions.simulateWhatIf(payload, context);
}

export async function getPortfolioConflicts(payload, context) {
  return rovoActions.getPortfolioConflicts(payload, context);
}

export async function createRemediationSubtasks(payload, context) {
  return rovoActions.createRemediationSubtasks(payload, context);
}

export async function recordLotDisposition(payload, context) {
  return rovoActions.recordLotDisposition(payload, context);
}

export async function publishCutoverPassport(payload, context) {
  return rovoActions.publishCutoverPassport(payload, context);
}

export async function onJiraIssueUpdated(event, context) {
  return driftMonitor.handleJiraIssueUpdated(event, context);
}

export async function onScheduledDriftScan(event, context) {
  return driftMonitor.handleScheduledScan(event, context);
}

const workflowValidator = createWorkflowValidator(service);

export async function validateCutoverTransition(event, context) {
  return workflowValidator(event, context);
}
