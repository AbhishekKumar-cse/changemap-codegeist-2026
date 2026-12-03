export function createWorkflowValidator(service) {
  return async function validateCutoverTransition(event, context) {
    const issueKey = context?.extension?.issue?.key ?? event?.issue?.key ?? '';
    if (!issueKey) {
      return { result: true };
    }
    const ctx = {
      ...context,
      extension: {
        ...(context?.extension ?? {}),
        issue: { key: issueKey },
      },
    };
    try {
      const state = await service.loadCutoverState(ctx);
      if (!state?.cutover) {
        return { result: true };
      }
      if (state.evaluation?.verdict === 'ready-for-human-approval') {
        return { result: true };
      }
      const blockers = (state.evaluation?.findings ?? []).filter(
        (f) => f.severity === 'blocker' || f.severity === 'missing-evidence',
      );
      const openRoles = (state.evaluation?.reviews ?? [])
        .filter((r) => r.status !== 'valid')
        .map((r) => r.role);
      const reasons = [];
      if (blockers.length > 0) reasons.push(`${blockers.length} blocker(s): ${blockers[0].message}`);
      if (openRoles.length > 0) reasons.push(`open sign-off(s): ${openRoles.join(', ')}`);
      return {
        result: false,
        errorMessage: `ChangeMap gate (${state.evaluation?.verdict || 'blocked'}): ${reasons.join('; ') || 'Resolve cutover checks in ChangeMap before transitioning.'}`,
      };
    } catch (error) {
      return {
        result: false,
        errorMessage: `ChangeMap could not verify cutover readiness: ${error?.message || 'Service unavailable'}`,
      };
    }
  };
}
