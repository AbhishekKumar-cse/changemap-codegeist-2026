---
name: cutover-readiness
description: Diagnose manufacturing ECO cutover blockers across ERP inventory, Jira dependencies, Confluence SOPs, and Teamwork Graph, then simulate and execute confirmation-gated remediation.
---

# ChangeMap Cutover Readiness Workflow

Use this skill whenever an engineer asks about a hardware or manufacturing revision cutover (`REV A -> REV B`), factory lot exposure, Change Passport sign-off readiness, or portfolio wave conflicts across Jira issues.

## Diagnostic Sequence
1. Call `get-change-impact` with `issueKey` to retrieve the cutover specification, remote inventory lots, blocker findings, Teamwork Graph owners, and current readiness verdict.
2. Call `list-open-reviews` if any role (`production`, `quality`, `documentation`) lacks a current fingerprint signature.
3. Call `get-portfolio-conflicts` with `projectKey` when checking whether parallel ECOs collide on the same part and plant within 14 days.

## Counterfactual Simulation Before Action
- Run `simulate-what-if` before recommending inventory disposition changes or bulk task creation so the operator sees exact before/after verdict impact without mutating live data.
- Never present a simulated `ready-for-human-approval` state as live release authorization.

## Confirmation-Gated Remediation Rules
- Only invoke write tools (`create-remediation-subtasks`, `record-lot-disposition`, `publish-cutover-passport`) AFTER summarizing the proposed change (lot ID, new disposition/quantity, roles, or target Jira/Confluence destination) and receiving explicit user approval (`confirm: true`).
- Cite exact lot IDs, site names, Jira issue keys, Confluence document titles, and financial exposure metrics from tool outputs.
