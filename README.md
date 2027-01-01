# Personal Revenue Operations Platform — Starter Blueprint

Working name: **TBD**. Do not hard-code JARVIS or invent a final brand.

This repository is intended to become an open-source, evidence-driven platform that discovers potential customers, researches their public business needs, prepares tailored service proposals and demos, and manages approved outreach.

## Non-negotiable principles
- No fabricated companies, contacts, findings, replies, metrics, or completed actions.
- Every lead and claim must retain its source URL, retrieval time, and supporting evidence.
- No bulk scraping of restricted platforms or bypassing login, rate limits, CAPTCHAs, robots rules, or platform terms.
- No unsolicited automated DMs. Use official APIs and permission-based workflows.
- Human approval is required before any external message is sent or demo is published.
- Never store platform passwords, session cookies, or Claude authentication tokens.
- Never commit `.env`, API keys, OAuth tokens, personal data, browser profiles, or prospect datasets.
- Every integration must be optional and clearly report whether it is configured, connected, limited, or unavailable.
- A feature is not complete until tests and a real end-to-end verification pass.

## First release objective
Deliver a usable private deployment that can:
1. Authenticate its owner.
2. Search supported public sources for businesses.
3. Save a lead with evidence and provenance.
4. Research a business website and identify specific, verifiable opportunities.
5. Score and prioritise leads with explainable rules.
6. Generate a tailored service recommendation and draft outreach.
7. Create a clearly labelled, non-affiliated demo brief.
8. Track status, notes, and outcomes.
9. Export records.
10. Require approval before sending anything externally.

Do not attempt full autonomous sales in release one.

## Initial stack
- Frontend and application API: Next.js (JavaScript) on Vercel.
- Database, authentication, storage: Supabase.
- Research and agent services: Python + FastAPI, deployed to Render only when needed.
- Scheduled jobs for the initial free deployment: GitHub Actions or Supabase-supported scheduling; keep schedules conservative and observable.
- Browser verification: Playwright.
- AI: provider-neutral adapter. Start with an optional OpenRouter free-model adapter and deterministic fallbacks. No provider is mandatory for core CRUD, search records, scoring, or tests.
- MCP: expose narrowly scoped, read-only-by-default tools to Claude Code. Require explicit confirmation for writes and external actions.

Keep the first deployment simple. Do not add Redis, Celery, Kubernetes, vector databases, or microservices until measured requirements justify them.

## Deployment model
- Vercel: web app and lightweight server routes.
- Supabase: Postgres, Auth, Storage.
- Render: optional Python API for longer-running research jobs. Free services may sleep; design for cold starts and do not promise always-on execution.
- GitHub: source of truth, issues, pull requests, CI.

## Project status
The whole workflow is built and tested on one machine, including the real database, sign-in server and research service. It is **not deployed**, and the live outside services still have to be connected by the owner. `docs/ACCEPTANCE_TESTS.md` says what has been tested, what stood in for an outside service, and what has not been tested.

| Area | What it does |
|---|---|
| Leads | Add by hand, import CSV, or search OpenStreetMap; duplicates are refused |
| Research | Reads a few public pages of a website and records each observation with its page, time, excerpt and confidence |
| Scoring | Five explained factors, and services recommended from your own catalogue |
| Outreach | Drafts from evidence; you edit, approve or reject; email goes through Resend, other channels are sent by you and recorded |
| Replies | Collected by webhook or pasted in, labelled, and opt-outs are honoured at once |
| Demos | Concept page from stated requirements, labelled as unaffiliated, checked, and shared only by an expiring private link |
| Learning | Outcomes, frozen datasets, model evaluation, and optional fine-tuning. See `docs/LEARNING.md` |
| Agents | Narrow MCP tools. None can approve, send, or share |

Everything works without an AI provider. Templates and rules are used instead.

## Local setup
Requires Node.js 24 (see `.nvmrc`; 22.13 or later also works), npm, Docker, and [uv](https://docs.astral.sh/uv/) for the Python service.

```bash
npm ci
npm run dev                  # http://localhost:3000, shows what is not configured
```

To use it with real data, follow `docs/DEPLOYMENT.md` for Supabase, then `cp .env.example .env.local` and fill in the core group.

| Command | Purpose |
|---|---|
| `docker compose up --detach --wait` | Start the test database and sign-in server |
| `npm run lint` | ESLint; warnings fail |
| `npm test` | Unit tests, and integration tests against the test database |
| `npm run build` | Production build; fails on invalid configuration |
| `npm run test:e2e` | Browser tests against the production build; run `npm run build` first |
| `npm run check` | The four checks above, in order |
| `npm run db:migrate` | Apply migrations, using `MIGRATION_DATABASE_URL` |
| `uv run pytest` in `services/research` | Research service tests |

Browser tests need Chromium once: `npx playwright install chromium`.

### Layout
- `src/app/`: pages, server actions and API routes
- `src/server/`: everything that touches data or outside services
- `src/lib/`: pure logic, such as scoring, drafting and validation
- `db/migrations/`: database tables, permissions and rules
- `services/research/`: Python service that reads websites and searches the map
- `services/training/`: optional fine-tuning program, run on your own machine
- `tests/`: unit, integration and browser tests

### Health endpoint
`GET /api/health` returns 200 when configuration is valid and 503 when it is not. `configured_unverified` means settings are present but no connection has been tested; Settings in the app tests each one. The response never includes variable names or values.

## Documents
`docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`, `docs/SECURITY.md`, `docs/LEARNING.md`, `docs/ACCEPTANCE_TESTS.md`, `docs/ROADMAP.md`.

## Licence
None has been chosen yet, so others have no right to reuse this code although it is public. `docs/ROADMAP.md` proposes Apache-2.0; the owner decides.
