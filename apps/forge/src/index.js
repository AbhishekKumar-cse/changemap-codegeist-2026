import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';

const resolver = new Resolver();

resolver.define('getIssue', async ({ context }) => {
  const issueKey = context.extension?.issue?.key;
  if (!issueKey) throw new Error('Open ChangeMap from a Jira issue');

  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,issuetype,issuelinks`,
  );
  if (!response.ok) {
    throw new Error(response.status === 403 || response.status === 404
      ? 'You cannot view this issue'
      : `Jira could not load this issue (${response.status})`);
  }

  const issue = await response.json();
  const linkedIssues = (issue.fields.issuelinks ?? [])
    .map((link) => link.outwardIssue ?? link.inwardIssue)
    .filter(Boolean)
    .map((linked) => ({
      key: linked.key,
      summary: linked.fields?.summary ?? '',
      status: linked.fields?.status?.name ?? 'Unknown',
    }));

  return {
    key: issue.key,
    summary: issue.fields.summary,
    status: issue.fields.status?.name ?? 'Unknown',
    type: issue.fields.issuetype?.name ?? 'Issue',
    linkedIssues,
  };
});

export const handler = resolver.getDefinitions();
