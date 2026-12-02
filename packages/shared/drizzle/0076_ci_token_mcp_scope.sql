-- W30-01 (2026-12-02): a read-only token scope for the MCP endpoint.
--
-- mcp:read lets a coding agent call POST /api/v1/mcp and nothing else; a
-- pr_findings:read token still reads pull-request findings and nothing else.
-- Both stay read-only by construction (no write scope exists).
ALTER TABLE "ci_tokens" DROP CONSTRAINT "ci_tokens_scope_check";
ALTER TABLE "ci_tokens" ADD CONSTRAINT "ci_tokens_scope_check" CHECK ("scope" in ('pr_findings:read', 'mcp:read'));
