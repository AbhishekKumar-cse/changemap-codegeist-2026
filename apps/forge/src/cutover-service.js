import {
  buildImpactGraph,
  capturePassportSnapshot,
  computeCutoverEconomics,
  createCutoverRecord,
  cutoverStorageKey,
  evaluateCutover,
  fingerprintForRole,
  normalizeSourceObservation,
  recordCutoverSignoff,
  simulateWhatIf,
  updateCutoverRecord,
  upsertWave,
  validateInventoryEvent,
} from '@changemap/domain';

export function extractConfluencePageId(idOrUrl) {
  const raw = String(idOrUrl ?? '').trim();
  if (/^\d+$/.test(raw)) return raw;
  const match = /\/pages\/(\d+)(?:\/|$|\?)/.exec(raw);
  return match ? match[1] : null;
}

function buildEvidence({ issue, record, lots, documents, inventoryState }) {
  return {
    lots: Array.isArray(lots) ? lots : [],
    issues: (issue.linkedIssues ?? []).map((linked) => ({
      key: linked.key,
      resolved: Boolean(linked.resolved),
      url: linked.url,
    })),
    documents: (documents ?? record?.documentLinks ?? []).map((doc) => ({
      id: doc.id,
      title: doc.title,
      url: doc.url,
      reviewedRevision: doc.reviewedRevision ?? '',
      updatedAt: doc.updatedAt ?? '',
      ...(doc.unavailable ? { unavailable: true } : {}),
    })),
    sources: {
      inventory: {
        available: Boolean(inventoryState?.inventoryConnected),
        error: inventoryState?.inventoryError || '',
      },
      jira: { available: true },
    },
  };
}

function buildSourceObservations({ issue, inventoryState, documents }) {
  const now = new Date().toISOString();
  const observations = [
    normalizeSourceObservation({
      kind: 'jira-issue',
      id: issue.key,
      available: true,
      observedAt: now,
      summary: `${(issue.linkedIssues ?? []).length} linked issues`,
    }),
    normalizeSourceObservation({
      kind: 'remote-inventory',
      id: inventoryState?.part || 'inventory',
      available: Boolean(inventoryState?.inventoryConnected),
      observedAt: now,
      summary: inventoryState?.inventoryConnected
        ? `${(inventoryState?.lots ?? []).length} lots projected`
        : inventoryState?.inventoryError || 'Unavailable',
    }),
  ];
  for (const doc of documents ?? []) {
    observations.push(
      normalizeSourceObservation({
        kind: 'confluence-page',
        id: doc.id,
        available: !doc.unavailable,
        version: doc.reviewedRevision || '',
        observedAt: doc.updatedAt || now,
        uri: doc.url || '',
        summary: doc.unavailable ? 'Unavailable to viewer' : doc.title,
      }),
    );
  }
  return observations;
}

function requireIdentity(context, { requireActor = true } = {}) {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) {
    throw new Error('Open ChangeMap from a Jira issue');
  }
  const installationId = context?.installContext ?? context?.cloudId;
  if (!installationId) {
    throw new Error('Missing Forge installation context');
  }
  const actorAccountId = context?.accountId ?? context?.principal?.accountId ?? '';
  if (requireActor && !actorAccountId) {
    throw new Error('Missing Jira user context');
  }
  return { issueKey, installationId, actorAccountId };
}

export function createCutoverService({
  storage,
  fetchIssue,
  fetchConfluencePage = null,
  createJiraReviewTask = null,
  inventoryClient = null,
  fetchGraphContext = null,
  onIndexChange = null,
}) {
  async function resolveDocuments(record) {
    const links = record?.documentLinks ?? [];
    if (!fetchConfluencePage || links.length === 0) return links;
    return Promise.all(
      links.map(async (doc) => {
        const pageId = extractConfluencePageId(doc.id) ?? extractConfluencePageId(doc.url);
        if (!pageId) return doc;
        try {
          const page = await fetchConfluencePage(pageId);
          return {
            ...doc,
            title: page.title || doc.title,
            url: page.url || doc.url,
            updatedAt: page.updatedAt || doc.updatedAt,
            unavailable: false,
          };
        } catch (error) {
          return {
            ...doc,
            unavailable: true,
            unavailableReason: error.message || 'Unavailable to current user',
          };
        }
      }),
    );
  }

  async function resolveInventory(record) {
    if (!record || !inventoryClient) {
      return {
        part: record?.change?.part || '',
        lots: [],
        inventoryConnected: false,
        inventoryError: 'Remote inventory client is not configured',
      };
    }
    try {
      const response = await inventoryClient.listByPart(record.change.part);
      return {
        part: record.change.part,
        lots: Array.isArray(response?.lots) ? response.lots : [],
        inventoryConnected: true,
        inventoryError: '',
      };
    } catch (error) {
      return {
        part: record.change.part,
        lots: [],
        inventoryConnected: false,
        inventoryError: error.message || 'Remote inventory service unavailable',
      };
    }
  }

  async function buildStateResponse(issue, record, context = null) {
    const graphPromise = fetchGraphContext && context?.cloudId && issue?.id
      ? fetchGraphContext({ cloudId: context.cloudId, issueId: issue.id })
      : Promise.resolve({ available: false, reason: 'Teamwork Graph not configured', connections: [] });

    if (!record) {
      const graph = await graphPromise;
      return {
        issue,
        cutover: null,
        lots: [],
        documents: [],
        graph,
        impactGraph: null,
        sourceObservations: [],
        evaluation: {
          verdict: 'needs-information',
          findings: [],
          reviews: [],
        },
        economics: computeCutoverEconomics({ change: null, lots: [] }),
        inventoryConnected: false,
        inventoryError: '',
      };
    }

    const [documents, inventoryState, graph] = await Promise.all([
      resolveDocuments(record),
      resolveInventory(record),
      graphPromise,
    ]);

    const evidence = buildEvidence({
      issue,
      record,
      lots: inventoryState.lots,
      documents,
      inventoryState,
    });
    const evaluation = evaluateCutover(record.change, evidence, record.signoffs);
    const economics = computeCutoverEconomics({ change: record.change, lots: inventoryState.lots });
    const impactGraph = buildImpactGraph({
      change: record.change,
      lots: inventoryState.lots,
      issues: evidence.issues,
      documents,
      graphConnections: graph?.connections ?? [],
    });
    const sourceObservations = buildSourceObservations({ issue, inventoryState, documents });

    if (onIndexChange && context) {
      await onIndexChange({
        installationId: record.installationId,
        projectKey: issue.projectKey,
        issueKey: issue.key,
        summary: issue.summary,
        cutover: record,
        evaluation,
      });
    }

    return {
      issue,
      cutover: record,
      lots: inventoryState.lots,
      documents,
      graph,
      impactGraph,
      sourceObservations,
      evaluation,
      economics,
      inventoryConnected: inventoryState.inventoryConnected,
      inventoryError: inventoryState.inventoryError,
    };
  }

  async function loadCutoverState(context) {
    const { issueKey, installationId } = requireIdentity(context, { requireActor: false });
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const record = await storage.get(key);
    return buildStateResponse(issue, record ?? null, context);
  }

  async function saveCutover(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    const nextRecord = existing
      ? updateCutoverRecord(existing, { input: payload, actorAccountId })
      : createCutoverRecord({ installationId, issueKey, input: payload, actorAccountId });
    await storage.set(key, nextRecord);
    return buildStateResponse(issue, nextRecord, context);
  }

  async function submitSignoff(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before recording sign-offs');
    }
    const role = payload?.role;
    const assignedOwner = existing.roleOwners?.[role];
    if (assignedOwner && assignedOwner !== actorAccountId) {
      throw new Error(`Only the assigned ${role} owner can sign off`);
    }

    const [documents, inventoryState] = await Promise.all([
      resolveDocuments(existing),
      resolveInventory(existing),
    ]);
    const evidence = buildEvidence({
      issue,
      record: existing,
      lots: inventoryState.lots,
      documents,
      inventoryState,
    });
    const evaluation = evaluateCutover(existing.change, evidence, existing.signoffs);
    const roleReview = evaluation.reviews.find((r) => r.role === role);
    if (roleReview?.status === 'blocked-missing-evidence') {
      throw new Error(`Cannot sign off ${role} while required source evidence is unavailable`);
    }

    const expectedFingerprint = fingerprintForRole(existing.change, evidence, role);
    if (payload?.fingerprint !== expectedFingerprint) {
      throw new Error('Evidence changed since you loaded this panel; refresh and review before signing off');
    }
    const updated = recordCutoverSignoff(existing, {
      role,
      fingerprint: expectedFingerprint,
      actorAccountId,
      actorName: payload?.actorName ?? '',
      note: payload?.note ?? '',
    });
    await storage.set(key, updated);
    return buildStateResponse(issue, updated, context);
  }

  async function importInventoryCsv(context, payload) {
    const { issueKey, installationId } = requireIdentity(context);
    if (!inventoryClient) {
      throw new Error('Remote inventory client is not configured');
    }
    const csv = payload?.csv;
    if (typeof csv !== 'string' || !csv.trim()) {
      throw new Error('CSV text is required');
    }
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    const result = await inventoryClient.importCsv(csv);
    const state = await buildStateResponse(issue, existing ?? null, context);
    return { ...state, lastImport: result };
  }

  async function publishInventoryEvent(context, payload) {
    const { issueKey, installationId } = requireIdentity(context);
    if (!inventoryClient?.publishEvent) {
      throw new Error('Remote inventory event publishing is not configured');
    }
    const event = validateInventoryEvent(payload);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    const queued = await inventoryClient.publishEvent(event);
    const state = await buildStateResponse(issue, existing ?? null, context);
    return { ...state, lastEvent: queued };
  }

  async function runWhatIf(context, mutations) {
    const { issueKey, installationId } = requireIdentity(context, { requireActor: false });
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before running a What-if simulation');
    }
    const [documents, inventoryState] = await Promise.all([
      resolveDocuments(existing),
      resolveInventory(existing),
    ]);
    const evidence = buildEvidence({
      issue,
      record: existing,
      lots: inventoryState.lots,
      documents,
      inventoryState,
    });
    return simulateWhatIf(existing.change, evidence, existing.signoffs, mutations);
  }

  async function saveWave(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before managing rollout waves');
    }
    const now = new Date().toISOString();
    const waves = upsertWave(existing.waves ?? [], payload, { actorAccountId, now });
    const updated = {
      ...existing,
      updatedAt: now,
      updatedBy: actorAccountId,
      waves,
      history: [
        ...(Array.isArray(existing.history) ? existing.history : []),
        {
          type: 'wave-updated',
          site: payload.site,
          status: payload.status,
          at: now,
          actorAccountId,
          summary: `Wave ${payload.site} set to ${payload.status}`,
        },
      ],
    };
    await storage.set(key, updated);
    return buildStateResponse(issue, updated, context);
  }

  async function capturePassport(context) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before capturing a Passport');
    }
    const [documents, inventoryState] = await Promise.all([
      resolveDocuments(existing),
      resolveInventory(existing),
    ]);
    const evidence = buildEvidence({
      issue,
      record: existing,
      lots: inventoryState.lots,
      documents,
      inventoryState,
    });
    const evaluation = evaluateCutover(existing.change, evidence, existing.signoffs);
    const sourceObservations = buildSourceObservations({ issue, inventoryState, documents });
    const now = new Date().toISOString();
    const snapshot = capturePassportSnapshot({
      cutover: existing,
      evaluation,
      waves: existing.waves ?? [],
      sourceObservations,
      actorAccountId,
      now,
    });

    const updated = {
      ...existing,
      updatedAt: now,
      updatedBy: actorAccountId,
      passports: [...(existing.passports ?? []), snapshot],
      history: [
        ...(Array.isArray(existing.history) ? existing.history : []),
        {
          type: 'passport-captured',
          passportId: snapshot.passportId,
          at: now,
          actorAccountId,
          summary: `Captured Passport ${snapshot.passportId} (${snapshot.verdict})`,
        },
      ],
    };
    await storage.set(key, updated);
    return buildStateResponse(issue, updated, context);
  }

  async function createReviewTask(context, payload) {
    const { issueKey, installationId, actorAccountId } = requireIdentity(context);
    if (payload?.confirm !== true) {
      throw new Error('Explicit user confirmation is required to create a review task');
    }
    const role = payload?.role;
    if (!['production', 'quality', 'documentation'].includes(role)) {
      throw new Error(`Unknown reviewer role ${role}`);
    }
    if (!createJiraReviewTask) {
      throw new Error('Jira task creation is not configured');
    }

    const issue = await fetchIssue(issueKey);
    const key = cutoverStorageKey(installationId, issueKey);
    const existing = await storage.get(key);
    if (!existing) {
      throw new Error('Configure the cutover record before creating review tasks');
    }

    const existingTasks = existing.reviewTasks ?? {};
    if (existingTasks[role]?.key) {
      return buildStateResponse(issue, existing, context);
    }

    const createdTask = await createJiraReviewTask({
      parentIssue: issue,
      cutover: existing,
      role,
    });

    const now = new Date().toISOString();
    const updated = {
      ...existing,
      updatedAt: now,
      updatedBy: actorAccountId,
      reviewTasks: {
        ...existingTasks,
        [role]: {
          key: createdTask.key,
          url: createdTask.url,
          createdAt: now,
          actorAccountId,
        },
      },
      history: [
        ...(Array.isArray(existing.history) ? existing.history : []),
        {
          type: 'review-task-created',
          role,
          taskKey: createdTask.key,
          at: now,
          actorAccountId,
          summary: `Created ${role} review task ${createdTask.key}`,
        },
      ],
    };

    await storage.set(key, updated);
    return buildStateResponse(issue, updated, context);
  }

  return {
    loadCutoverState,
    saveCutover,
    submitSignoff,
    importInventoryCsv,
    publishInventoryEvent,
    runWhatIf,
    saveWave,
    capturePassport,
    createReviewTask,
  };
}
