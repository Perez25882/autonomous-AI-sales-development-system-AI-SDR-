# Checklist: M1 to M9

- [x] Database tables, row-level security and business rules
- [x] Owner sign-in by password or emailed link
- [x] Leads, companies, contacts, services, activities, import and export
- [x] Research service, evidence and map search
- [x] Scoring and service recommendations
- [x] AI gateway with limits, evaluation and fallback
- [x] Drafts, approval, sending, replies, follow-ups and opt-outs
- [x] Concept demos with checks and private links
- [x] MCP tools
- [x] Datasets, learned scoring and fine-tuning program
- [x] Analytics, activity log, settings and connection tests
- [x] Unit, integration, browser, accessibility and Python tests
- [x] Deployment files and documents
- [x] One local command for every check, `npm run verify`, as the release gate
- [ ] Live services and deployment. **Owner**
- [ ] Licence. **Owner**

## Decisions
- **Local verification is the release gate.** CI is optional and no CI service is paid for.
- **Supabase only.** Firebase would be a second copy of the same data.
- **No queue service.** Jobs are database rows with locks; volume does not justify more.
- **Email is the only automatic channel.** Other channels are written here, sent by the owner, and recorded. Their official APIs need approvals and consent that do not exist yet.
- **OpenStreetMap for discovery.** It is open data with clear terms. Its coverage varies by place, including in Ghana.
- **Rules before models for opt-outs.** A model may add to what the rules catch, never override it.
- **Follow-ups become drafts.** The schedule never sends.
