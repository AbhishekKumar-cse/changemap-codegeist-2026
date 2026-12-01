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

export function createRovoActions(service) {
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

  return { getChangeImpact, listOpenReviews };
}
