---
name: quality-gate
description: Verify a milestone before it is considered complete. Use before declaring a feature, deployment, or release done.
---

# Quality gate skill

1. Read the milestone acceptance criteria.
2. Run clean install and all relevant lint, unit, integration, and build checks.
3. Test failure paths, unauthenticated access, and permission boundaries.
4. For UI changes, verify mobile layout and key user flows with browser automation where available.
5. For external integrations, test disconnected, invalid-credential, denied-permission, rate-limit, and timeout states.
6. Inspect logs for secrets and personal data.
7. Report exact commands and results. Distinguish tested, partially tested, and untested behavior.
8. Never weaken or delete a test just to get a green result.
