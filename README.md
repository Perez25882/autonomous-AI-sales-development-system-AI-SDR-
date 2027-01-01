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
Milestone 0 (foundation) is implemented: app shell, environment validation, health endpoint, tests, and CI. It has **not been deployed**. Everything in the release objective above is still to be built; see `docs/ROADMAP.md` and `docs/checklists/M0.md`.

## Local setup
Requires Node.js 24 (see `.nvmrc`; 22.13 or later also works) and npm.

```bash
npm ci
cp .env.example .env.local   # optional: the app runs with no configuration
npm run dev                  # http://localhost:3000
```

| Command | Purpose |
|---|---|
| `npm run lint` | ESLint; warnings fail |
| `npm test` | Unit tests |
| `npm run build` | Production build; fails on invalid configuration |
| `npm run test:e2e` | Browser tests against the production build, so run `npm run build` first |
| `npm run check` | All of the above, in order |

Browser tests need Chromium once: `npx playwright install chromium`.

### Layout
- `src/app/`: pages and the `/api/health` route
- `src/lib/`: environment validation, status reporting, logging
- `tests/unit/`, `tests/e2e/`: Vitest and Playwright tests

### Health endpoint
`GET /api/health` returns 200 when configuration is valid and 503 when it is not. `configured_unverified` means settings are present but no connection has been tested. The response never includes variable names or values; the server log names the variable to fix.
