import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';
import { createCutoverService } from './cutover-service.js';

const resolver = new Resolver();

async function fetchIssue(issueKey) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,issuetype,issuelinks`,
  );
  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 404
      ? 'You cannot view this issue'
      : `Jira could not load this issue (${response.status})`);
  }

  const issue = await response.json();
  let siteOrigin = '';
  try {
    siteOrigin = new URL(issue.self).origin;
  } catch {
    siteOrigin = '';
  }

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
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name ?? 'Unknown',
    type: issue.fields.issuetype?.name ?? 'Issue',
    linkedIssues,
  };
}

const service = createCutoverService({ storage: kvs, fetchIssue });

resolver.define('getIssue', async ({ context }) => {
  const state = await service.loadCutoverState(context);
  return state.issue;
});

resolver.define('getCutoverState', ({ context }) => service.loadCutoverState(context));
resolver.define('saveCutover', ({ context, payload }) => service.saveCutover(context, payload));
resolver.define('recordSignoff', ({ context, payload }) => service.submitSignoff(context, payload));

export const handler = resolver.getDefinitions();
