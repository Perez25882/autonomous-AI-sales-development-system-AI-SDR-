# Implementation roadmap

| Milestone | Built | Exit gate |
|---|---|---|
| M0 Foundation | Yes | Live deployment pending |
| M1 Sign-in and database | Yes | Met locally, live project pending |
| M2 CRM | Yes | Met locally, deployed check pending |
| M3 Evidence and research | Yes | Met |
| M4 Qualification | Yes | Met |
| M5 AI gateway | Yes | Met with a local model; OpenRouter and Groq not tested live |
| M6 Drafting and approval | Yes | Met |
| M7 Demos and MCP | Yes | Met with a standard MCP client; a Claude Code session against a deployment is pending |
| M8 Email channel | Yes | Met against a stand-in; Resend test pending |
| M9 Hardening | Yes | Independent review and licence choice pending |

"Pending" items need the owner; see `docs/DEPLOYMENT.md`. Test evidence is in `docs/ACCEPTANCE_TESTS.md`. The release gate is `npm run verify`, run locally.

## M0 — Foundation
- Inspect repo and establish baseline.
- Create app skeleton and clean project structure.
- Add lint, tests, `.env.example`, environment validation. CI is optional.
- Add `/api/health` or equivalent.
- Add deployment and local setup docs.
- Deploy a minimal health-checked app to Vercel.
Exit gate: clean install, lint, tests, production build, live deployment.

## M1 — Supabase and authentication
- Create schema and migrations.
- Configure Supabase Auth.
- Add owner-scoped RLS policies.
- Add connection status and safe configuration checks.
Exit gate: unauthenticated users cannot access private records; owner can sign in and sign out.

## M2 — CRM foundation
- Companies, leads, services, activities.
- Create/edit/archive flows.
- CSV export.
Exit gate: CRUD verified on deployed app; RLS tests pass.

## M3 — Evidence and research
- Manual URL/company entry.
- Safe website fetcher and parser.
- Store source URL, timestamp, extracted evidence, confidence.
- Add one permitted discovery source adapter.
Exit gate: every factual claim is traceable; failures are visible; SSRF tests pass.

## M4 — Qualification and offer matching
- Explainable deterministic scoring.
- Owner-configurable service catalogue.
- LLM can suggest, but cannot silently override evidence or score.
Exit gate: score breakdown and evidence visible for each lead.

## M5 — AI gateway
- Provider interface and one optional free-tier adapter.
- Structured output validation.
- Timeouts, quotas, usage ledger, deterministic fallback.
Exit gate: app remains usable with no AI key; provider failures do not corrupt records.

## M6 — Outreach drafting and approval
- Individual drafts based on verified evidence.
- Review/edit/approve/reject workflow.
- No sending until channel connector and owner approval exist.
Exit gate: audit trail and approval checks verified.

## M7 — Demo brief and MCP
- Generate a concept-demo brief.
- Expose read-only lead/research tools over MCP.
- Test with Claude Code.
Exit gate: Claude can retrieve actual stored data; MCP cannot bypass owner permissions.

## M8 — One official channel integration
Choose one channel based on access, permissions, and real user demand. Implement official OAuth/API only. Do not promise one-click setup where provider approval is required.
Exit gate: test-mode end-to-end send only after explicit approval; opt-out and audit handling.

## M9 — Hardening and open-source release
- Threat model, dependency audit, backup/export, docs, issue templates.
- Remove private data and secrets from history.
- Add Apache-2.0 license unless owner chooses another.
Exit gate: reproducible deployment and security review.
