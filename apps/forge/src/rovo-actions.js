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

export function createRovoActions(service, changeIndex = null, publishers = {}) {
  function requireConfirm(payload, actionLabel) {
    if (payload?.confirm !== true && payload?.confirm !== 'true') {
      throw new Error(`Explicit user confirmation (confirm: true) is required before ${actionLabel}`);
    }
  }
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

  async function createRemediationSubtasks(payload, context) {
    requireConfirm(payload, 'creating Jira remediation tasks');
    const ctx = actionContext(context, payload);
    const state = await service.loadCutoverState(ctx);
    if (!state.cutover) {
      throw new Error(`No cutover configured for ${state.issue.key}`);
    }

    const requestedRoles = typeof payload?.roles === 'string' && payload.roles.trim()
      ? payload.roles.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : state.evaluation.reviews.filter((r) => r.status !== 'valid').map((r) => r.role);

    const uniqueRoles = [...new Set(requestedRoles)].filter((r) => ['production', 'quality', 'documentation'].includes(r));
    if (uniqueRoles.length === 0) {
      throw new Error('No open reviewer roles matched (production, quality, documentation)');
    }

    let latestState = state;
    for (const role of uniqueRoles) {
      latestState = await service.createReviewTask(ctx, { role, confirm: true });
    }
    return {
      issueKey: latestState.issue.key,
      confirmed: true,
      rolesProcessed: uniqueRoles,
      reviewTasks: latestState.cutover?.reviewTasks ?? {},
      verdict: latestState.evaluation.verdict,
    };
  }

  async function recordLotDisposition(payload, context) {
    requireConfirm(payload, 'recording an inventory lot disposition');
    const ctx = actionContext(context, payload);
    const state = await service.loadCutoverState(ctx);
    if (!state.cutover) {
      throw new Error(`No cutover configured for ${state.issue.key}`);
    }

    const lotId = typeof payload?.lot === 'string' ? payload.lot.trim() : '';
    const disposition = typeof payload?.disposition === 'string' ? payload.disposition.trim().toLowerCase() : '';
    if (!lotId || !disposition) {
      throw new Error('lot and disposition are required');
    }

    const existingLot = (state.lots ?? []).find((l) => l.lot === lotId);
    const quantity = payload?.quantity !== undefined
      ? Number(payload.quantity)
      : disposition === 'consumed' || disposition === 'scrapped'
        ? 0
        : (existingLot?.quantity ?? 0);

    const eventPayload = {
      eventId: `rovo-${state.issue.key}-${lotId}-${Date.now()}`,
      part: payload?.part?.trim() || existingLot?.part || state.cutover.change.part,
      lot: lotId,
      revision: payload?.revision?.trim() || existingLot?.revision || state.cutover.change.fromRevision,
      site: payload?.site?.trim() || existingLot?.site || state.cutover.change.sites[0] || '',
      quantity,
      disposition,
      unitCost: existingLot?.unitCost ?? 0,
      dailyBurnRate: existingLot?.dailyBurnRate ?? 0,
      version: payload?.version !== undefined ? Number(payload.version) : (existingLot?.version ?? 0) + 1,
    };

    const nextState = await service.publishInventoryEvent(ctx, eventPayload);
    return {
      issueKey: nextState.issue.key,
      confirmed: true,
      lot: lotId,
      disposition,
      quantity,
      verdict: nextState.evaluation.verdict,
      blockerCount: nextState.evaluation.findings.filter((f) => f.severity === 'blocker').length,
      economics: nextState.economics,
    };
  }

  async function publishCutoverPassport(payload, context) {
    requireConfirm(payload, 'publishing a Change Passport release record');
    const ctx = actionContext(context, payload);
    const capturedState = await service.capturePassport(ctx);
    const latestPassport = capturedState.cutover?.passports?.[capturedState.cutover.passports.length - 1];
    if (!latestPassport) {
      throw new Error('Failed to capture Change Passport snapshot');
    }

    const target = typeof payload?.target === 'string' && payload.target.trim()
      ? payload.target.trim().toLowerCase()
      : 'jira-comment';

    const published = {
      issueKey: capturedState.issue.key,
      confirmed: true,
      passportId: latestPassport.passportId,
      verdict: latestPassport.verdict,
      target,
      jiraCommentId: null,
      confluencePageId: null,
      confluenceUrl: null,
    };

    if ((target === 'jira-comment' || target === 'both') && publishers.postPassportComment) {
      const commentRes = await publishers.postPassportComment({
        context: ctx,
        issueKey: capturedState.issue.key,
        passportId: latestPassport.passportId,
        confirm: true,
      });
      published.jiraCommentId = commentRes?.commentId ?? null;
    }

    if ((target === 'confluence-page' || target === 'both') && publishers.publishPassportConfluence) {
      const confRes = await publishers.publishPassportConfluence({
        context: ctx,
        issueKey: capturedState.issue.key,
        passportId: latestPassport.passportId,
        spaceId: payload?.spaceId,
        confirm: true,
      });
      published.confluencePageId = confRes?.pageId ?? null;
      published.confluenceUrl = confRes?.url ?? null;
    }

    return published;
  }

  return {
    getChangeImpact,
    listOpenReviews,
    simulateWhatIf,
    getPortfolioConflicts,
    createRemediationSubtasks,
    recordLotDisposition,
    publishCutoverPassport,
  };
}
