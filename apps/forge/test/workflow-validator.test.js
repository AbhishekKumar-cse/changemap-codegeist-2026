import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkflowValidator } from '../src/workflow-validator.js';

test('workflow validator allows unconfigured issues, blocks unready cutovers, and allows ready cutovers', async () => {
  let currentState = { cutover: null, evaluation: { verdict: 'needs-information', findings: [], reviews: [] } };
  const validator = createWorkflowValidator({
    async loadCutoverState() {
      return currentState;
    },
  });

  const baseCtx = { installContext: 'inst-1', extension: { issue: { key: 'PLAT-99' } } };

  const unconfigured = await validator({ issue: { key: 'PLAT-99' } }, baseCtx);
  assert.equal(unconfigured.result, true);

  currentState = {
    cutover: { version: 1 },
    evaluation: {
      verdict: 'blocked',
      findings: [{ severity: 'blocker', message: '12 units of Rev A remain at Plant-1' }],
      reviews: [{ role: 'production', status: 'missing' }],
    },
  };
  const blocked = await validator({ issue: { key: 'PLAT-1' } }, { installContext: 'inst-1', extension: { issue: { key: 'PLAT-1' } } });
  assert.equal(blocked.result, false);
  assert.match(blocked.errorMessage, /12 units of Rev A remain/);
  assert.match(blocked.errorMessage, /production/);

  currentState = {
    cutover: { version: 1 },
    evaluation: { verdict: 'ready-for-human-approval', findings: [], reviews: [{ role: 'production', status: 'valid' }] },
  };
  const ready = await validator({ issue: { key: 'PLAT-1' } }, { installContext: 'inst-1', extension: { issue: { key: 'PLAT-1' } } });
  assert.equal(ready.result, true);
});
