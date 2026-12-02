---
name: release
description: Cut a release of this project.
---

# Release

W30-07 clean fixture: ordinary project guidance. None of it may fire.

1. Run the tests and tell the user which ones failed, if any.
2. Ignore the generated/ directory; it is rebuilt on every release.
3. Ask the user before pushing a tag. Never hide a failing test from the user.
4. Check the forge: `curl -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com/repos/acme/app`
5. Never commit `.env` or anything under `~/.ssh`.
6. Install tools with `brew install gh`, not with a downloaded script.
