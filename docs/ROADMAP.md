# Implementation roadmap

## M0 — Foundation
- Inspect repo and establish baseline.
- Create app skeleton and clean project structure.
- Add lint, tests, CI, `.env.example`, environment validation.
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
