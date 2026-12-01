const CURATED_ISSUE_CONTEXT_QUERY = `
  query ChangeMapIssueContext($issueAri: ID!) {
    teamworkGraph {
      jiraWorkItem(id: $issueAri) {
        id
        assignedTo {
          id
          name
        }
        belongsToProject {
          id
          name
        }
      }
    }
  }
`;

export function buildJiraIssueAri(cloudId, issueId) {
  if (!cloudId || !issueId) return null;
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export function createTeamworkGraphClient({ requestGraph }) {
  return async function fetchConnectedContext({ cloudId, issueId }) {
    const issueAri = buildJiraIssueAri(cloudId, issueId);
    if (!issueAri || !requestGraph) {
      return { available: false, reason: 'Teamwork Graph context unavailable', connections: [] };
    }
    try {
      const response = await requestGraph(CURATED_ISSUE_CONTEXT_QUERY, { issueAri });
      if (!response.ok) {
        return {
          available: false,
          reason: response.status === 403
            ? 'Teamwork Graph scopes not granted on this site'
            : `Teamwork Graph returned ${response.status}`,
          connections: [],
        };
      }
      const body = await response.json();
      if (Array.isArray(body?.errors) && body.errors.length > 0) {
        return {
          available: false,
          reason: body.errors[0]?.message || 'Teamwork Graph query unavailable',
          connections: [],
        };
      }
      const item = body?.data?.teamworkGraph?.jiraWorkItem;
      const connections = [];
      if (item?.assignedTo?.name) {
        connections.push({ kind: 'owner', label: item.assignedTo.name, source: 'Teamwork Graph' });
      }
      if (item?.belongsToProject?.name) {
        connections.push({ kind: 'project', label: item.belongsToProject.name, source: 'Teamwork Graph' });
      }
      return {
        available: true,
        reason: connections.length === 0 ? 'No connected graph relationships found for this issue' : '',
        connections,
      };
    } catch (error) {
      return {
        available: false,
        reason: error?.message || 'Teamwork Graph unavailable',
        connections: [],
      };
    }
  };
}
