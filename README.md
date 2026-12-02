# ChangeMap

**ChangeMap** is an Atlassian Forge application and event-driven inventory backend for manufacturing changes. Its Jira project page includes a Change Queue and **Portfolio Coordination** view; each change has a workspace for revision impact, reviews, site waves, and evidence snapshots. When part revision **B** replaces revision **A**, ChangeMap answers what stock remains across sites, which linked Jira work blocks cutover, which Confluence instructions need human review, and whether existing role sign-offs (`production`, `quality`, `documentation`) are still valid against the current evidence.

### Portfolio Coordination

The project-level Coordination view checks visible indexed changes for the same part and site with effective dates within 14 days. It highlights different target revisions on the same day, nearby rollout windows, and possible duplicate same-day rollouts. Each alert opens both Jira-linked changes so an engineer can agree on a sequence with the owners. These alerts are review signals; they do not change either change's readiness verdict. The scan covers up to 250 indexed changes in a project and reports when that limit is reached. Changes not yet saved or indexed are not included.

## Architecture

```mermaid
flowchart LR
  Jira["Jira Cloud Issue Panel (Forge Custom UI)"] --> Resolver["Forge Resolver + @forge/kvs"]
  Resolver -->|"Jira / Confluence REST (asUser)"| Atlassian["Jira Issues & Confluence Pages"]
  Resolver -->|"Curated GraphQL (fail-open)"| Graph["Atlassian Teamwork Graph"]
  Rovo["Rovo Agent & rovo:mcp Tools"] -->|"Shared Actions"| Resolver
  Resolver -->|"Forge Remote (FIT JWT)"| Ingest["@changemap/ingest (Fastify API)"]
  Ingest -->|"Produce"| Kafka["Apache Kafka (changemap.inventory.events)"]
  Kafka -->|"Consume & Deduplicate"| Store["PostgreSQL 16 (inventory_lots, inventory_events)"]
  Ingest -->|"Read-Through Cache (30s TTL)"| Redis["Redis 7"]
  Store -->|"Invalidate on Apply"| Redis
```

### Key Engineering Properties
- **Traceable Evidence Propagation:** A CSV snapshot or Kafka inventory event updates a versioned PostgreSQL projection (`applied`, `duplicate`, `stale`, `gap`), which changes the cutover evaluation and invalidates only the affected role's SHA-256 evidence fingerprint (`needs-review`).
- **Tenant Isolation & Auth:** Every remote API call verifies the Atlassian Forge Invocation Token (FIT) via Atlassian's JWKS and derives `installationId` strictly from the verified token.
- **Permission-Respecting Reads & Confirmed Writes:** Jira, Confluence, and Teamwork Graph queries run `api.asUser()`. Unavailable Confluence pages or missing Graph scopes fail open with an explicit UI state. Creating Jira review tasks requires explicit user confirmation and is idempotent per role.
- **Redis Cache Safety:** Redis is used strictly as a short-lived read-through cache (`30s` TTL) invalidated on consumer writes; flushing Redis (`FLUSHALL`) never loses durable inventory state.

## Repository Layout

- [`packages/domain`](packages/domain): Pure ESM domain rules — CSV parser/validator, versioned inventory event projection, cutover evaluation, role evidence fingerprints, and KVS-safe cutover record schemas.
- [`apps/forge`](apps/forge): Forge app (`manifest.yml`, Node 24 resolvers, `@forge/kvs` storage, Vite/React Custom UI, `rovo:agent`, `rovo:mcp`, shared `action`s, and Teamwork Graph client).
- [`apps/ingest`](apps/ingest): Separately hosted Fastify service with FIT JWT verification, PostgreSQL schema/store, Apache Kafka producer/consumer, Redis cache, `Dockerfile`, and Kafka CLI producer (`publish-event.js`).
- [`docker-compose.yml`](docker-compose.yml): Local PostgreSQL 16 (`5434`), Apache Kafka 3.9.0 KRaft (`9092`), and Redis 7 (`6379`).

## Local Development & Verification

### 1. Prerequisites
- Node.js `22.23.4+` or `24.22.1+` (Forge CLI requires Node 22.23.4+ / 24.x).
- Docker Desktop (for local PostgreSQL, Kafka, and Redis).
- Atlassian Forge CLI (`npm install -g @forge/cli`).

### 2. Install & Run Automated Tests
```sh
npm install
npm test
npm run build -w @changemap/forge
```

### 3. Run the Full Local Stack (Postgres + Kafka + Redis + Ingest API)
```sh
cp .env.example .env
docker compose up -d --wait
node --env-file=.env apps/ingest/src/server.js
```

Run the live integration test suite (exercises real PostgreSQL, Apache Kafka, Redis `FLUSHALL` recovery, tenant isolation, and two part scenarios):
```sh
# PowerShell
$env:RUN_INTEGRATION="1"; npm test

# bash/zsh
RUN_INTEGRATION=1 npm test
```

## Demo Scenarios

### Scenario 1: Sensor Assembly Cutover (`SNS-400`, Rev `A` → `B`)
1. Open a Jira issue and configure ChangeMap:
   - **Part ID:** `SNS-400`
   - **Old / New Revision:** `A` → `B`
   - **Effective Date:** `2026-12-20`
   - **Sites:** `Plant-1`
   - **Linked Confluence Doc:** Page ID or Confluence `/pages/<id>` URL
2. Record a **Production** sign-off (status becomes `valid`).
3. Click **Import CSV** and upload:
   ```csv
   part,revision,lot,site,quantity,disposition
   SNS-400,A,LOT-101,Plant-1,12,available
   SNS-400,B,LOT-102,Plant-1,50,available
   ```
   `LOT-101` triggers a `blocker` finding, the verdict becomes **Blocked**, and the `production` sign-off automatically invalidates to **`needs-review`**.
4. Publish a Kafka event (via the panel's **Publish event** form or the CLI below) to consume or quarantine `LOT-101` at `version: 1`:
   ```sh
   node --env-file=.env apps/ingest/src/publish-event.js \
     --installation "<installation-id>" \
     --part SNS-400 --lot LOT-101 --revision A --site Plant-1 \
     --quantity 0 --disposition consumed --version 1
   ```
   Refresh the panel to observe `LOT-101 (v1)` and the updated verdict.

### Scenario 2: Multi-Site Valve Controller (`VLV-210`, Rev `R1` → `R2`)
```csv
part,revision,lot,site,quantity,disposition
VLV-210,R1,LOT-21,Plant-1,8,available
VLV-210,R2,LOT-22,Plant-2,20,available
```
Tests multi-site evaluation (`Plant-1, Plant-2`) and version-ordering protection against `stale` and `gap` events.

## Judge Installation (No Local Docker Required)

1. Warm up the hosted backend (Render Free tier spins down when idle):
   - Open `https://changemap-ingest.onrender.com/ready` and confirm `{"status":"ready","postgres":true,"redis":true}`.
2. Install **ChangeMap (`production v2.0.0`)** into a Jira + Confluence Cloud site using the Developer Console distribution link:
   - [Install ChangeMap onto Jira & Confluence](https://developer.atlassian.com/console/install/57c30b2b-deb0-4ca8-a093-295419f78556?signature=AYABeNr4Pi0z%2ByEcHFn%2BenKcTSMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB80YXqROWBIimtQzMPY28DwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDInc6lbuoJTHW%2BQ4lAIBEIA7yLCFz%2B7zVMejatkVpj6Xp3Qj9jSW3nStSnxt0J99AJ6Oleznuu%2FjNK0fC%2Ba558J1%2BOOTnZ9DtTEWX3AAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF0UMz8JSkl1cKjs9u0L4ShAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMRdfP7I2sErN%2BJif6AgEQgDupXijRrBehx7vq%2Fz1idaouwIEtMOZufGW%2BEbYi6xxZgHVlC6Ryi9agGhdvgXhsFqlvISgDQNV%2FtNFgTAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZHR4eYBOvZB5lDPfJYHJXEAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxIFnJyH57YEKIGbPwCARCAO1ZaJWsvzj2YhCGAzFQA4TbGjNZdmrAs%2FoAjr1v5icYvCekqMxJfsgRC7vV5EyvSp0DyQ11dMrSJyWfdAgAAAAAMAAAQAAAAAAAAAAAAAAAAANyMhP%2BO%2FlXnUe5RuFN%2FGZr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLbjnwph8an9cM0rephklb0XwCzDv7wLbCellbyUJb8wx4CeBYpFjH7Anr0mWcSyFnfgsdLgNbiAbV7s9vWBsxG4tM%3D&product=jira&product=confluence)
3. Open any Jira project → **ChangeMap** (Project Page) or open a Jira issue → **ChangeMap** panel, configure Scenario 1 or Scenario 2, and follow the walkthrough above.

## Hosting `@changemap/ingest` Remotely

To deploy `@changemap/ingest` to any container platform (Railway, Render, Fly.io, Cloud Run, etc.):
1. Build from the repository root using [`apps/ingest/Dockerfile`](apps/ingest/Dockerfile).
2. Provision managed PostgreSQL, Apache Kafka (e.g., Redpanda Cloud / Confluent Cloud / Aiven), and Redis, and set the environment variables documented in [`.env.example`](.env.example).
3. Update `remotes[0].baseUrl` in [`apps/forge/manifest.yml`](apps/forge/manifest.yml) to your HTTPS endpoint, then run:
   ```sh
   cd apps/forge
   forge lint
   forge deploy
   forge install --upgrade --site <your-site>.atlassian.net --product jira
   ```
