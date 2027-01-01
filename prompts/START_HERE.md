# First Claude Code cloud-session prompt

Read `CLAUDE.md`, `README.md`, and every document in `docs/` before making changes.

We are building an evidence-first, open-source prospecting and digital-services operations platform. The product name is intentionally undecided.

Your first task is M0 only. Do not implement lead scraping, AI agents, social integrations, outbound messaging, or demo generation yet.

First inspect the repository and report:
- existing files and framework
- current branch and git status
- available runtime/tool versions
- existing tests and deployment configuration
- any secrets or risky files detected (report filenames only; never print secret values)

Then propose the smallest M0 implementation. Implement it only after the inspection. Create a feature branch. Add a minimal mobile-responsive landing/dashboard shell, health endpoint, environment validation, lint/test/build scripts, CI workflow, `.env.example`, and deployment instructions only if those are missing.

Run all checks. Do not claim success without command output. Do not skip failing tests. Do not push secrets. Do not push directly to `main`.

At the end, provide:
1. files created/changed
2. commands run and exact results
3. unresolved issues
4. required manual setup
5. branch and commit/PR URL if one exists
6. live preview URL only if a real deployment was completed and verified

Stop after M0 and wait for owner review.
