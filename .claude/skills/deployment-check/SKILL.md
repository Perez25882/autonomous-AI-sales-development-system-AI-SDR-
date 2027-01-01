---
name: deployment-check
description: Prepare and verify a Vercel, Supabase, or Render deployment without exposing secrets or claiming unverified success.
---

# Deployment check skill

1. Inspect the deployment target, project root, build command, output settings, and runtime version.
2. Confirm required environment variable names from `.env.example`; never ask the owner to paste secret values into chat.
3. Confirm secrets are configured in the provider dashboard and are server-side only.
4. Verify Supabase migrations and row-level security before using real records.
5. Deploy a preview first. Do not promote to production without owner approval.
6. Open the actual deployment and verify health, authentication, and a representative workflow.
7. Report the exact deployment URL only after it is returned by the provider and verified.
8. Explain cold starts, sleep, quotas, and other free-tier limitations that affect reliability.
