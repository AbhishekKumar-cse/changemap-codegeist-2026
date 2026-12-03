const ENRICHED_ISSUE_CONTEXT_QUERY = `
  query ChangeMapEnrichedIssueContext($issueAri: ID!) {
    teamworkGraph {
      jiraWorkItem(id: $issueAri) {
        id
        assignedTo {
          id
          name
        }
        createdBy {
          id
          name
        }
        belongsToProject {
          id
          name
        }
        blocks {
          edges {
            node {
              id
              summary
            }
          }
        }
        isBlockedBy {
          edges {
            node {
              id
              summary
            }
          }
        }
      }
    }
  }
`;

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

function extractGraphConnections(item) {
  const connections = [];
  if (item?.assignedTo?.name) {
    connections.push({ kind: 'owner', label: item.assignedTo.name, source: 'Teamwork Graph' });
  }
  if (item?.createdBy?.name && item.createdBy.name !== item?.assignedTo?.name) {
    connections.push({ kind: 'author', label: item.createdBy.name, source: 'Teamwork Graph' });
  }
  if (item?.belongsToProject?.name) {
    connections.push({ kind: 'project', label: item.belongsToProject.name, source: 'Teamwork Graph' });
  }
  for (const edge of item?.blocks?.edges ?? []) {
    const node = edge?.node;
    if (node?.summary || node?.id) {
      connections.push({
        kind: 'blocks',
        label: node.summary || node.id,
        source: 'Teamwork Graph',
      });
    }
  }
  for (const edge of item?.isBlockedBy?.edges ?? []) {
    const node = edge?.node;
    if (node?.summary || node?.id) {
      connections.push({
        kind: 'blocked-by',
        label: node.summary || node.id,
        source: 'Teamwork Graph',
      });
    }
  }
  return connections;
}

export function createTeamworkGraphClient({ requestGraph }) {
  return async function fetchConnectedContext({ cloudId, issueId }) {
    const issueAri = buildJiraIssueAri(cloudId, issueId);
    if (!issueAri || !requestGraph) {
      return { available: false, reason: 'Teamwork Graph context unavailable', connections: [] };
    }
    try {
      let response = await requestGraph(ENRICHED_ISSUE_CONTEXT_QUERY, { issueAri });
      if (!response.ok) {
        return {
          available: false,
          reason: response.status === 403
            ? 'Teamwork Graph scopes not granted on this site'
            : `Teamwork Graph returned ${response.status}`,
          connections: [],
        };
      }
      let body = await response.json();
      let mode = 'enriched';

      // Fall back gracefully to base Teamwork Graph query if tenant schema rejects optional edges
      if (Array.isArray(body?.errors) && body.errors.length > 0) {
        response = await requestGraph(CURATED_ISSUE_CONTEXT_QUERY, { issueAri });
        if (!response.ok) {
          return {
            available: false,
            reason: `Teamwork Graph returned ${response.status}`,
            connections: [],
          };
        }
        body = await response.json();
        mode = 'core';
      }

      if (Array.isArray(body?.errors) && body.errors.length > 0) {
        return {
          available: false,
          reason: body.errors[0]?.message || 'Teamwork Graph query unavailable',
          connections: [],
        };
      }
      const item = body?.data?.teamworkGraph?.jiraWorkItem;
      const connections = extractGraphConnections(item);
      return {
        available: true,
        mode,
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
