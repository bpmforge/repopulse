import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { core } from '@repopulse/shared';
import { oauth } from '@repopulse/auth';

// D9a stays exactly as it was (W18-18 acceptance: "no forge write scope added").
//
// The CI pull model exists so that RepoPulse NEVER has to write: the customer's
// own CI fails its build and posts its own comment with its own token. This
// file pins every place a write capability could creep in — the scopes we ask
// a forge for, the forge client's verbs, the token kind this ticket added, and
// the CLI — so adding one is a deliberate, reviewed change to this file and to
// the founding brief, not a side effect.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
  return out;
}

describe('D9a: RepoPulse holds no forge write scope (W18-18)', () => {
  it('the sign-in OAuth app asks for read scopes only', () => {
    const url = new URL(
      oauth.buildAuthorizeUrl(
        { clientId: 'c', clientSecret: 's', redirectUri: 'http://x/cb' },
        'st',
      ),
    );
    const scopes = (url.searchParams.get('scope') ?? '').split(/\s+/);
    expect(scopes).toEqual(['read:user', 'read:org']);
  });

  it('SC-25 still lists only read App permissions', () => {
    const doc = read('docs/SECURITY_CONTROLS.md');
    const sc25 = doc.slice(doc.indexOf('**SC-25'), doc.indexOf('## Web/auth surface'));
    const list = sc25.slice(sc25.indexOf('(`contents:read'), sc25.indexOf('+ webhook'));
    const granted = [...list.matchAll(/([a-z_]+):([a-z]+)/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(granted).toEqual([
      'contents:read',
      'metadata:read',
      'pull_requests:read',
      'checks:read',
      'deployments:read',
      'issues:read',
      // W18-24: read-only, for code-scanning alerts (added by the owner's decision).
      'security_events:read',
    ]);
  });

  it('the documented forge token scopes are unchanged and read-only (webhook caveat aside)', () => {
    const doc = read('docs/INSTALL.md');
    // The token-scope table only: the same forge names head other tables (webhook signatures).
    const table = doc.slice(doc.indexOf('| Forge | Token | Scopes |'));
    const rows = table
      .slice(0, table.indexOf('\n\n'))
      .split('\n')
      .filter((l) => /^\| (GitHub|GitLab|Gitea) \|/.test(l))
      .map((l) => l.split('|')[3]?.trim());
    expect(rows).toEqual([
      '`repo` (read), `read:org`',
      '`read_api`',
      '`read:repository`, `read:organization`, `read:user`, `read:issue`',
    ]);
  });

  it('the forge port has no write operation beyond the pre-existing push-webhook registration', () => {
    const src = read('packages/forge/src/provider.ts');
    const body = src.slice(src.indexOf('export interface ForgeProvider'));
    // Optional methods (`name?(`) count too, so none can slip in unlisted.
    const methods = [...body.matchAll(/^ {2}([a-zA-Z]+)\??\(/gm)].map((m) => m[1]);
    expect(methods).toEqual([
      'listRepos',
      'getRepo',
      'listCommits',
      'getCommitFiles',
      'listPullRequests',
      'getPullRequest',
      'getPullRequestFiles',
      'listReviews',
      'listReviewComments', // optional, a read
      'listReviewRequests', // optional, a read (W20-24)
      'listCheckRuns',
      'listReleases',
      'listDeployments',
      'listIssues',
      'getFileContent',
      // W23-03 incremental scanning: optional, both reads (a compare and a commit's tree id).
      'compareCommits',
      'getCommitTreeSha',
      'getTarball',
      'listCodeScanningAlerts', // optional, a read
      // W20-25 (UX_TODO ADM-50): optional, a read of the token's owner and expiry.
      'getTokenInfo',
      'registerWebhook',
      // W20-15 (UX_TODO X-27): uninstall removes the push hook RepoPulse itself
      // registered, matched by its delivery URL. Same hook scope as
      // registration; it undoes the one pre-existing write, adds no new one.
      'deleteWebhooks',
      'verifyWebhook',
    ]);
  });

  it('the forge clients send a non-GET only to GraphQL (a read) or to register or remove the push webhook', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(ROOT, 'packages/forge/src'))) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/.test(line)) return;
        const near = lines.slice(i, i + 3).join('\n');
        // W20-15 (X-27): DELETE is allowed only on one hook by id (uninstall).
        const isDelete = /method:\s*['"]DELETE['"]/.test(line);
        const allowed = isDelete ? /\/hooks\/\$\{hook\.id\}`/ : /\/graphql`|\/hooks`/;
        if (!allowed.test(near)) offenders.push(`${path.relative(ROOT, file)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('the CI token kind has no write scope to grant', () => {
    // W30-01 added the coding agent's MCP read scope; still nothing that writes.
    expect([...core.CI_TOKEN_SCOPES]).toEqual(['pr_findings:read', 'mcp:read']);
    for (const s of core.CI_TOKEN_SCOPES) expect(s).toMatch(/:read$/);
  });

  it('the CI pull code never imports the forge client', () => {
    for (const rel of [
      'apps/api/src/routes/pulls/index.ts',
      'apps/api/src/routes/pulls/new-findings.ts',
      'apps/api/src/routes/admin/ci-tokens/index.ts',
      'apps/api/src/lib/ci-token.ts',
      // W30-01: the MCP endpoint reads our database only.
      'apps/api/src/routes/mcp/index.ts',
      'apps/api/src/routes/mcp/tools.ts',
      // W30-31: the proven fix `repopulse fix apply` reads.
      'apps/api/src/routes/patches/index.ts',
    ]) {
      expect(read(rel)).not.toMatch(/from '@repopulse\/forge/);
    }
  });

  it('the CLI reads with GET, and its one POST records a test result in RepoPulse', () => {
    const cli = read('tools/repopulse-cli/repopulse.mjs');
    expect([...cli.matchAll(/method:\s*'([A-Z]+)'/g)].map((m) => m[1])).toEqual(['GET', 'POST']);
    // W30-25: `fix report`, to RepoPulse's own endpoint; never a forge.
    expect(cli).toContain('/api/v1/findings/${config.finding}/fix/test-result');
  });
});
