function actionContext(context, payload) {
  const issueKey = typeof payload?.issueKey === 'string' ? payload.issueKey.trim() : '';
  if (!issueKey) {
    throw new Error('issueKey is required');
  }
  return {
    ...context,
    extension: {
      ...(context?.extension ?? {}),
      issue: { key: issueKey },
    },
  };
}

export function createRovoActions(service, changeIndex = null) {
  async function getChangeImpact(payload, context) {
    const state = await service.loadCutoverState(actionContext(context, payload));
    return {
      issueKey: state.issue.key,
      summary: state.issue.summary,
      verdict: state.evaluation.verdict,
      inventoryConnected: state.inventoryConnected,
      cutover: state.cutover?.change ?? null,
      lots: state.lots,
      findings: state.evaluation.findings,
      reviews: state.evaluation.reviews,
      graph: state.graph,
    };
  }

  async function listOpenReviews(payload, context) {
    const state = await service.loadCutoverState(actionContext(context, payload));
    const openReviews = state.evaluation.reviews.filter((review) => review.status !== 'valid');
    return {
      issueKey: state.issue.key,
      verdict: state.evaluation.verdict,
      openReviews,
      reviewTasks: state.cutover?.reviewTasks ?? {},
    };
  }

  async function simulateWhatIf(payload, context) {
    const ctx = actionContext(context, payload);
    const state = await service.loadCutoverState(ctx);
    const lotId = typeof payload?.lotId === 'string' ? payload.lotId.trim() : '';
    const disposition = typeof payload?.disposition === 'string' && payload.disposition.trim()
      ? payload.disposition.trim()
      : 'consumed';

    const targetLots = lotId
      ? [{ lot: lotId, disposition, ...(disposition === 'consumed' ? { quantity: 0 } : {}) }]
      : state.lots
          .filter((l) => state.cutover && l.revision === state.cutover.change.fromRevision && l.quantity > 0)
          .map((l) => ({ lot: l.lot, disposition, ...(disposition === 'consumed' ? { quantity: 0 } : {}) }));

    const mutations = {
      lotUpdates: targetLots,
      resolvedIssueKeys: payload?.resolveOpenIssues ? (state.issue?.linkedIssues ?? []).map((i) => i.key) : [],
      reviewedDocIds: payload?.markDocsReviewed ? (state.documents ?? []).map((d) => d.id) : [],
    };

    const result = await service.runWhatIf(ctx, mutations);
    return {
      issueKey: state.issue.key,
      simulated: true,
      advisoryOnly: true,
      canSignOff: false,
      baseVerdict: result.baseVerdict,
      simulatedVerdict: result.simulatedVerdict,
      baseBlockerCount: result.baseBlockerCount,
      simulatedBlockerCount: result.simulatedBlockerCount,
      findings: result.evaluation?.findings ?? [],
    };
  }

  async function getPortfolioConflicts(payload, context) {
    if (!changeIndex?.listPortfolioConflicts) {
      throw new Error('Portfolio conflict index is not configured');
    }
    const installationId = context?.installContext ?? context?.cloudId;
    if (!installationId) {
      throw new Error('Missing Forge installation context');
    }
    const projectKey = (
      typeof payload?.projectKey === 'string' && payload.projectKey.trim()
        ? payload.projectKey.trim()
        : context?.extension?.project?.key ?? ''
    ).toUpperCase();
    if (!projectKey) {
      throw new Error('projectKey is required');
    }
    const result = await changeIndex.listPortfolioConflicts({ installationId, projectKey });
    return {
      projectKey: result.projectKey,
      analyzedCount: result.analyzedCount,
      alertCount: result.alerts.length,
      alerts: result.alerts,
      truncated: result.truncated,
    };
  }

  return {
    getChangeImpact,
    listOpenReviews,
    simulateWhatIf,
    getPortfolioConflicts,
  };
}
