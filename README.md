# ChangeMap

ChangeMap is a Forge app in development for manufacturing revision cutovers. It will trace old-revision inventory, linked Jira work, Confluence instructions, and reviewer decisions.

## Current build

- `packages/domain`: CSV validation, inventory event projection, impact findings, and revision-bound review fingerprints.
- `apps/forge`: a Jira issue panel that reads the current issue and its linked work. The app has **not** been registered, deployed, or installed yet.

## Local development

Use a [Forge CLI supported Node.js version](https://developer.atlassian.com/platform/forge/getting-started/) (Node 24.22.1 or later, or Node 22.23.4 or later).

```sh
npm install
npm test
npm run build -w @changemap/forge
```

The Forge manifest in `apps/forge/manifest.yml` has no app ID yet. After authenticating the Forge CLI with your own Atlassian developer account, run `forge register` from `apps/forge`, then `forge lint`, `forge deploy`, and `forge install` for your development site. Never commit an Atlassian API token or put it in an issue.
