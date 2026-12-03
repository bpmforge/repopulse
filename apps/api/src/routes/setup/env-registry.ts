// The env-var registry (W11-02, FR-DEPLOY-*).
//
// ONE source of truth for three things that used to be three: what the app
// reads, what docs/CONFIG.md says it reads, and what the startup check
// enforces. A doc maintained by hand beside code that changes is a doc that is
// wrong within a month, and the customer reading it is on their own
// infrastructure where we cannot see what they set.
//
// A test greps the source for environment reads and fails if any of them is
// missing from this list — so adding a variable without documenting it breaks
// the build rather than shipping quietly. (That grep is why this comment
// describes the two read forms instead of spelling them out: a literal example
// here would match its own gate.)

import { parseTrustProxy } from '../../lib/trust-proxy.js';

export type EnvScope = 'api' | 'worker' | 'web' | 'shared';

export interface EnvVar {
  name: string;
  scope: EnvScope;
  required: boolean;
  purpose: string;
  /** What goes wrong when it is absent or wrong — the useful half. */
  ifWrong: string;
  default?: string;
  /** Never logged, never returned by the setup endpoint. */
  secret?: boolean;
  /** Optional format check, run at startup. Returns an error message or null. */
  validate?: (value: string) => string | null;
}

const isUrl = (value: string): string | null => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? null
      : 'must be an http:// or https:// URL';
  } catch {
    return 'must be a valid absolute URL';
  }
};

const isPostgresUrl = (value: string): string | null =>
  /^postgres(ql)?:\/\//.test(value) ? null : 'must start with postgres:// or postgresql://';

const isRedisUrl = (value: string): string | null =>
  /^rediss?:\/\//.test(value) ? null : 'must start with redis:// or rediss://';

const isHex32 = (value: string): string | null =>
  /^[0-9a-fA-F]{64}$/.test(value)
    ? null
    : 'must be 32 bytes of hex (64 characters) — generate with: openssl rand -hex 32';

const minLength = (n: number) => (value: string) =>
  value.length >= n ? null : `must be at least ${n} characters`;

const isCron = (value: string): string | null =>
  value === 'off' || value.trim().split(/\s+/).length === 5
    ? null
    : "must be a 5-field cron expression, or the literal 'off' to disable";

export const ENV_REGISTRY: readonly EnvVar[] = [
  {
    name: 'DATABASE_URL',
    scope: 'shared',
    required: true,
    purpose: 'Postgres 16 connection string. Every read and write goes here.',
    ifWrong:
      'The API and worker refuse to start. A wrong database means an empty product, not an error page.',
    validate: isPostgresUrl,
    secret: true,
  },
  {
    name: 'REDIS_URL',
    scope: 'shared',
    required: true,
    purpose: 'Redis connection for sessions and the BullMQ queues.',
    ifWrong: 'The API refuses to start; without it nothing is ingested and nobody can log in.',
    validate: isRedisUrl,
    secret: true,
  },
  {
    name: 'SESSION_SECRET',
    scope: 'api',
    required: true,
    purpose: 'Signs session cookies.',
    ifWrong: 'Changing it logs every user out. A short or shared value makes sessions forgeable.',
    validate: minLength(32),
    secret: true,
  },
  {
    name: 'TOKEN_ENC_KEY',
    scope: 'api',
    required: true,
    purpose: 'AES-256-GCM key encrypting forge tokens at rest (Law 9).',
    ifWrong:
      'Boot fails unless it is 32 bytes of hex. LOSING IT makes every stored forge credential undecryptable — they must be re-entered.',
    validate: isHex32,
    secret: true,
  },
  // W20-10 (UX_TODO ADM-45). Read only by the rotate:token-key CLI, never by
  // the running server; supplied on that one command, not kept in .env.
  {
    name: 'NEW_TOKEN_ENC_KEY',
    scope: 'api',
    required: false,
    purpose:
      'The replacement key, for `pnpm rotate:token-key` (deploy/rotate-token-key.sh in a packaged install) only. It re-seals every stored credential from TOKEN_ENC_KEY to this key; then this value becomes TOKEN_ENC_KEY.',
    ifWrong:
      'The rotation refuses to start unless it is 32 bytes of hex. Lost after a rotation and before .env was updated: every stored credential is sealed under a key nobody has, and must be re-entered.',
    validate: isHex32,
    secret: true,
  },
  {
    name: 'API_BASE_URL',
    scope: 'api',
    required: true,
    purpose: 'Where the API is reachable. Builds the OAuth callback URL.',
    ifWrong:
      'OAuth fails after the forge redirects back, because the callback it was told about does not match this.',
    validate: isUrl,
  },
  {
    name: 'PUBLIC_BASE_URL',
    scope: 'api',
    required: true,
    purpose: 'Where users reach the web app. Builds the webhook URL and the post-login redirect.',
    ifWrong: 'Webhooks are registered against the wrong host and deliveries never arrive.',
    validate: isUrl,
  },
  {
    name: 'GITHUB_APP_CLIENT_ID',
    scope: 'api',
    required: false,
    purpose:
      'OAuth client id of YOUR GitHub App. OPTIONAL since D14 — set it only if you want "Sign in with GitHub" offered alongside local accounts and OIDC. GitHub sign-in works with github.com only: on GitHub Enterprise Server, sign people in with OIDC instead (FORGE_BASE_URL does not move sign-in).',
    ifWrong:
      'Forge sign-in is not offered at all when it is absent, which is a supported deployment. Set but wrong, login fails at GitHub with an unhelpful "application not found".',
  },
  {
    name: 'GITHUB_APP_CLIENT_SECRET',
    scope: 'api',
    required: false,
    purpose:
      'OAuth client secret of your GitHub App. Required only alongside GITHUB_APP_CLIENT_ID.',
    ifWrong: 'Login fails at the token exchange, after the user has already approved.',
    secret: true,
  },
  {
    name: 'GITHUB_APP_ID',
    scope: 'api',
    required: false,
    purpose: 'Numeric App id, used for App-authenticated (installation) calls.',
    ifWrong: 'App-token flows are unavailable; PAT connections still work.',
  },
  {
    name: 'FORGE_BASE_URL',
    scope: 'api',
    required: false,
    purpose:
      'Default base URL for a GitHub or Gitea connection saved without one (GitHub Enterprise Server, or your one Gitea). Each connection stores its own kind and base URL (Settings → Connections), so this is optional. Absent means github.com. Never used for GitLab: a GitLab connection saved blank means gitlab.com.',
    ifWrong:
      'Only GitHub/Gitea connections saved with no URL are affected: they point at the wrong host and every sync fails with 404s.',
    validate: isUrl,
  },
  {
    name: 'ADMIN_EMAIL',
    scope: 'api',
    required: false,
    purpose:
      'Email of the first admin account, created on first boot (D14). Without it — and with no other local account — a fresh install has no way in. On an install that signs in with OIDC or GitHub, it is also the ONLY way anyone becomes the first admin: the federated user whose email matches it is made admin on first sign-in, and nobody else is (W20-07).',
    ifWrong:
      'A typo creates an admin nobody can sign in as. The bootstrap is idempotent on "any local account with a password exists", so correcting the value later does NOT create a second admin; use the admin user-creation route instead.',
  },
  {
    name: 'TRUST_PROXY',
    scope: 'api',
    required: false,
    default: '1',
    purpose:
      'How many proxies sit in front of the API, so it reads the real client address from X-Forwarded-For (W20-07). 1 is the shipped stack (browser → nginx → api). Use 2 with your own TLS terminator in front of nginx, false when the API is reachable with no proxy, or a comma-separated list of proxy addresses/CIDRs.',
    ifWrong:
      'Too low and every person shares the proxy address: one sign-in rate limit (10 a minute) for the whole install, and the proxy IP on every audit line. Too high and a client can choose its own address by sending X-Forwarded-For, and walk past the sign-in limit.',
    validate: (value) => {
      const parsed = parseTrustProxy(value);
      return typeof parsed === 'object' ? parsed.error : null;
    },
  },
  {
    name: 'ADMIN_PASSWORD',
    scope: 'api',
    required: false,
    purpose:
      'Password for that first admin. It must be changed at first sign-in before anything else is reachable.',
    ifWrong:
      'Boot FAILS on a password below the minimum length rather than creating a weak admin. Leaving it set afterwards is inert — bootstrap never overwrites a password that has been changed — but remove it anyway; a live credential in a file is a live credential.',
    secret: true,
  },
  {
    name: 'OIDC_ISSUER',
    scope: 'api',
    required: false,
    purpose:
      'Issuer URL of your identity provider, e.g. https://keycloak.example.com/realms/main. Setting the OIDC group at all makes single sign-on the offered option.',
    ifWrong:
      'Boot fails if the group is half-configured — on purpose. A partially configured IdP fails at the callback instead, after the user has already authenticated, which is the worst moment to find out.',
  },
  {
    name: 'OIDC_CLIENT_ID',
    scope: 'api',
    required: false,
    purpose: 'Client id your IdP issued for RepoPulse.',
    ifWrong: 'The IdP rejects the authorization request before the user can approve anything.',
  },
  {
    name: 'OIDC_CLIENT_SECRET',
    scope: 'api',
    required: false,
    purpose: 'Client secret for the token exchange.',
    ifWrong: 'Sign-in fails at the code exchange, after the user has already approved.',
    secret: true,
  },
  {
    name: 'OIDC_REDIRECT_URI',
    scope: 'api',
    required: false,
    purpose: 'Callback URL registered with the IdP — <PUBLIC_BASE_URL>/auth/oidc/callback.',
    ifWrong: 'The IdP refuses to redirect back; most report this as an unregistered redirect URI.',
  },
  {
    name: 'OIDC_SCOPES',
    scope: 'api',
    required: false,
    purpose: 'Scopes requested at sign-in.',
    ifWrong: 'Dropping `openid` means no ID token comes back and sign-in cannot complete.',
    default: 'openid profile email',
  },
  {
    name: 'OIDC_DISPLAY_NAME',
    scope: 'api',
    required: false,
    purpose: 'Label on the sign-in button, so it can read "Log in with Acme SSO".',
    ifWrong: 'Only cosmetic — the button falls back to a generic label.',
    default: 'Single sign-on',
  },
  {
    name: 'FORGE_TOKEN',
    scope: 'api',
    required: false,
    purpose:
      'Read ONLY by the headless `pnpm connect:forge` bootstrap, never by the running server. Supply it on that one command line, not in a file.',
    ifWrong:
      'The bootstrap refuses to run without it and prints where to generate one. A wrong token is reported by name (bad_token / bad_scope / no_repos) before anything is stored, so a bad credential never reaches the database.',
    secret: true,
  },
  {
    name: 'FORGE_ALLOW_INSECURE_LOOPBACK',
    scope: 'api',
    required: false,
    purpose: 'Permits an http:// loopback forge URL. FOR LOCAL DEVELOPMENT ONLY.',
    ifWrong: 'Set in production, it allows an unencrypted forge connection.',
    default: 'unset',
  },
  {
    name: 'PORT',
    scope: 'api',
    required: false,
    purpose: 'API listen port.',
    ifWrong: 'The reverse proxy cannot reach the API.',
    default: '3300',
  },
  {
    name: 'LISTEN_HOST',
    scope: 'shared',
    required: false,
    purpose:
      'Interface the API and the worker /healthz server bind. Loopback by default so a host-run process is not on the LAN; the container images set 0.0.0.0 so the web proxy can reach the api over the compose network (only the web port is published, on REPOPULSE_BIND).',
    ifWrong:
      "0.0.0.0 on a host-run process exposes the API and the worker's /metrics to every network the machine is on. 127.0.0.1 inside a container makes the api unreachable from the web proxy (502).",
    default: '127.0.0.1',
  },
  {
    name: 'NODE_ENV',
    scope: 'shared',
    required: false,
    purpose: "Set to 'production' in a real install: it turns on secure cookies.",
    ifWrong: 'Left unset behind TLS, session cookies are sent without the Secure flag.',
    default: 'development',
  },
  {
    name: 'WORKER_HEALTH_PORT',
    scope: 'worker',
    required: false,
    purpose: 'Port for the worker /healthz endpoint.',
    ifWrong: 'Container health checks fail and the orchestrator restarts a healthy worker.',
    default: '3301',
  },
  {
    name: 'REPORT_PRINT_BASE_URL',
    scope: 'worker',
    required: false,
    purpose:
      'Base URL the report printer loads /print/reports/:id from. The deploy stack sets it to the internal web service (http://web:8080). Unset, PUBLIC_BASE_URL is used.',
    ifWrong:
      'Every report ends "failed" with a navigation error, because the headless browser cannot reach the page it prints.',
  },
  {
    name: 'PLANS_VERIFY_CRON',
    scope: 'worker',
    required: false,
    purpose:
      'When the nightly job checks improvement-plan items against the latest metrics and marks them done or regressed. `off` disables it.',
    ifWrong:
      'Plan items never move to done or regressed, because only this job can set those states.',
    default: '47 5 * * *',
  },
  {
    name: 'DATA_DIR',
    scope: 'shared',
    required: false,
    purpose: 'Writable directory for generated reports.',
    ifWrong: 'Report generation fails at write time, after doing all the work.',
    default: './.data',
  },
  {
    // Read by Node itself at process start, not by our code. Registered so the
    // setup screen and CONFIG.md name the supported way to trust an internal CA.
    name: 'NODE_EXTRA_CA_CERTS',
    scope: 'shared',
    required: false,
    purpose:
      "Path INSIDE the container to a PEM file of extra CA certificates, added to Node's built-in roots. Set it when a self-hosted Gitea, GitLab or GitHub Enterprise (or your OIDC issuer) uses a certificate from an internal CA. In the deploy stack, put the PEM in EXTRA_CA_DIR (default deploy/ca) and set this to /etc/repopulse/ca/<file>.pem.",
    ifWrong:
      'Unset with an internal-CA forge: connecting fails with a TLS error (unable to verify the first certificate / unable to get local issuer certificate). A path that does not exist or is unreadable is only a warning from Node at startup, and the extra CA is silently not trusted.',
    default: 'unset',
  },
  // W20-10 (UX_TODO INS-63). Read by Node's own fetch, not by our code, once
  // NODE_USE_ENV_PROXY=1 (verified on Node 22.23: a CONNECT reaches the proxy
  // with it and never without it). Registered so CONFIG.md says how to run
  // behind a corporate proxy.
  {
    name: 'HTTPS_PROXY',
    scope: 'shared',
    required: false,
    purpose:
      'Outbound proxy for https:// calls from the api and worker (the forge, tarball downloads, hosted models, the OIDC issuer), e.g. http://proxy.corp.example:3128. Honoured only with NODE_USE_ENV_PROXY=1, which the shipped compose file sets.',
    ifWrong:
      'Unset on a server that can only reach the internet through a proxy: connecting a forge times out (reported as cannot reach the host). Set without NODE_USE_ENV_PROXY=1: ignored, with a warning at startup.',
    default: 'unset (direct connections)',
  },
  {
    name: 'HTTP_PROXY',
    scope: 'shared',
    required: false,
    purpose:
      'Outbound proxy for plain http:// calls, e.g. a LAN model host you reach through the proxy. Usually left unset.',
    ifWrong:
      'Set without a matching NO_PROXY entry for the stack itself: internal calls such as http://scan-runner:3310 go to the proxy and fail. Keep the compose default NO_PROXY.',
    default: 'unset',
  },
  {
    name: 'NO_PROXY',
    scope: 'shared',
    required: false,
    purpose:
      'Comma-separated hosts that bypass the proxy. The compose default keeps the stack direct: localhost,127.0.0.1,api,web,postgres,redis,scan-runner. Add LAN hosts (a self-hosted Gitea, an LM Studio box) that the proxy cannot reach.',
    ifWrong:
      'Missing the stack services while HTTP_PROXY is set: scans fail because the worker cannot reach scan-runner. Missing a LAN forge: it is sent to the proxy, which usually cannot reach it.',
    default: 'localhost,127.0.0.1,api,web,postgres,redis,scan-runner (compose)',
  },
  {
    name: 'NODE_USE_ENV_PROXY',
    scope: 'shared',
    required: false,
    purpose:
      "Makes Node's built-in fetch honour HTTPS_PROXY/HTTP_PROXY/NO_PROXY. The shipped compose file sets it to 1 for the api and worker; set it yourself only when running outside that compose file.",
    ifWrong: 'Not 1 while a proxy is set: every outbound call ignores the proxy and goes direct.',
    default: '1 (compose)',
  },
  // W20-10 (UX_TODO ADM-13).
  {
    name: 'REPOPULSE_VERSION',
    scope: 'api',
    required: false,
    purpose:
      'The release this install runs. The compose file passes the image tag through, and Settings → System health shows it, so you know which release you are on before following an upgrade.',
    ifWrong:
      'Cosmetic in the api (it falls back to the package version). In deploy/.env it also picks the image tag, and up.sh refuses dev/latest for pre-built images.',
    default: 'the package version',
  },
  // W20-10 (UX_TODO INS-50).
  {
    name: 'SSO_ALLOWED_GITHUB_ORGS',
    scope: 'api',
    required: false,
    purpose:
      'Comma-separated GitHub organization logins. When set, "Sign in with GitHub" admits only members of at least one of them, checked at every sign-in (needs the read:org scope the sign-in already asks for).',
    ifWrong:
      'Unset on an install with GitHub sign-in: ANY GitHub account can sign in and becomes a member. Set to a wrong org: everyone signing in with GitHub is refused ("not on this install\'s sign-in list"); local accounts still work.',
    default: 'unset (any GitHub account)',
  },
  {
    name: 'SSO_ALLOWED_OIDC_GROUPS',
    scope: 'api',
    required: false,
    purpose:
      "Comma-separated values of the ID token's `groups` claim. When this or SSO_ALLOWED_EMAIL_DOMAINS is set, an OIDC sign-in is admitted only if it matches one of them, at every sign-in. Your IdP must be configured to send a groups claim.",
    ifWrong:
      'Unset with an IdP that accepts more people than should use RepoPulse: all of them can sign in and become members. Set when the IdP sends no groups claim: only the email-domain rule can admit anyone.',
    default: 'unset',
  },
  {
    name: 'SSO_ALLOWED_EMAIL_DOMAINS',
    scope: 'api',
    required: false,
    purpose:
      'Comma-separated email domains (example.com). An OIDC sign-in whose email is in one of them is admitted. An address the IdP marks email_verified=false never matches.',
    ifWrong:
      'Too broad (a public mail domain) admits anyone with an address there. Applies to OIDC only: GitHub sign-in carries no email, so use SSO_ALLOWED_GITHUB_ORGS for it.',
    default: 'unset',
  },
  {
    name: 'SNAPSHOT_ROOT',
    scope: 'worker',
    required: false,
    purpose: 'Scratch directory for C1a scan snapshots. Cleared by the sweeper.',
    ifWrong:
      'Scans fail to extract; a non-ephemeral path retains customer source longer than intended.',
    default: 'the system temp directory',
  },
  {
    name: 'SCAN_RULES_DIR',
    scope: 'worker',
    required: false,
    purpose:
      'Host directory holding the scan rulepacks and the grype vulnerability database, mounted read-only into the --network=none scan container. Filled by deploy/scan-db-sync.sh on the host, on your schedule.',
    ifWrong:
      'Dependency scanning has no CVE data and fails rather than reporting a clean tree. MUST BE ABSOLUTE — a relative path is not resolved against the compose file and the worker will not start. Budget 8 GB: the grype database alone is ~3.2 GB and a refresh briefly holds two, which is also why we fetch it here instead of shipping it.',
    default: '/var/lib/repopulse/scan-rules',
  },
  {
    name: 'SCAN_IMAGE',
    scope: 'worker',
    required: false,
    purpose: 'Container image the sandboxed scanners run in.',
    ifWrong: 'Every tool-based scan fails to start; findings silently stop appearing.',
    default: 'localhost/repopulse/scan:dev',
  },
  {
    name: 'SCAN_THIRD_PARTY_RULES',
    scope: 'worker',
    required: false,
    purpose:
      "Whether the full security scan also runs the imported MIT/Apache third-party rule files listed in rulepacks/third-party/LEDGER.json (W22-07), and the secrets scanner also runs gitleaks' secrets rules from the same ledger. Their findings land in shadow until a rule earns its place. 'on' runs them; off until they have been checked on a live engine.",
    ifWrong:
      "Left 'off', those rules never run and their checks are missing. Turned on before the pack has been checked against the installed Opengrep, a rule the engine rejects can stop a full scan from closing fixed findings.",
    default: 'off',
  },
  {
    name: 'SCAN_RUNNER_URL',
    scope: 'worker',
    required: false,
    purpose:
      'Where the worker reaches the scan-runner sidecar (W17-27), the one container that holds the runtime socket and launches the --network=none scan containers on its behalf. http://host:port; SCAN_RUNNER_SOCKET is the unix-socket alternative. The packaged stack sets it to the scan-runner service on the internal scan network.',
    ifWrong:
      'Every tool-based scan reports the sandbox as unavailable and no findings are persisted; the worker itself never touches the container runtime.',
    default: 'http://scan-runner:3310 in deploy/compose.yaml; unset means no runner',
  },
  {
    name: 'SCAN_RUNNER_TOKEN',
    scope: 'worker',
    required: false,
    purpose:
      'Shared secret between the worker and the scan-runner sidecar. Mandatory whenever the runner listens on TCP (the packaged stack); deploy/configure.mjs generates it and deploy/up.sh refuses to start without it.',
    ifWrong:
      'The runner refuses to start (TCP listener with no token) or answers 401 to every scan request, so scans fail as sandbox-unavailable with no findings.',
    secret: true,
  },
  {
    name: 'AI_PASS_BOOT_RECOVERY',
    scope: 'worker',
    required: false,
    purpose:
      "When the worker starts, close AI passes a stopped worker left 'running' (marked interrupted, in words) and queue 'pending' ones again (W27-22). Without it such a pass reads as running for ever and blocks the repository's next one.",
    ifWrong:
      "Set to 'off' when more than one worker runs: a starting worker cannot tell another worker's live pass from an orphan and would close it. With 'off' on a single worker, a pass cut short by a restart stays 'running' until someone cancels it.",
    default: 'on',
  },
  {
    name: 'AI_PASS_SCHEDULER',
    scope: 'worker',
    required: false,
    purpose:
      "Whether the worker looks for AI-pass schedules that an admin has opted a repository into (W19-12). Nothing is scheduled until an admin enables it per repository and acknowledges where source is sent; 'off' removes the check itself.",
    ifWrong:
      "With 'off', schedules an admin enabled never run (each shows as not running). Left on, it does nothing for a repository that has no enabled schedule.",
    default: 'on',
  },
  {
    name: 'AI_PASS_SCHEDULER_TICK_MS',
    scope: 'worker',
    required: false,
    purpose: 'How often, in milliseconds, the worker looks for due AI-pass schedules.',
    ifWrong:
      'Too long and a schedule runs later than its time; too short only adds idle queries - the per-day and monthly caps still apply.',
    default: '900000',
  },
  {
    name: 'AI_JUDGE',
    scope: 'shared',
    required: false,
    purpose:
      "Whether the worker has the AI judge the open security, performance and slop rule hits after each scan (W22-03). On by default only when every model the triage role routes to is on your network; a hosted link still needs the repository's scheduled-pass opt-in and stays on the monthly call cap. 'off' removes it.",
    ifWrong:
      "With 'off', rule hits are never judged automatically (a person's AI pass still triages). Left on, nothing is sent while no model is configured or AI is switched off for the workspace.",
    default: 'on',
  },
  {
    name: 'AI_JUDGE_MINUTES_PER_DAY',
    scope: 'shared',
    required: false,
    purpose:
      'Default wall-clock minutes local models may spend judging rule hits per workspace over a rolling 24 hours (0 to 1440). A workspace can set its own in Settings (judge_minutes_per_day).',
    ifWrong:
      'Too low and most rule hits wait several scans for a verdict; too high and the local model is busy judging for most of the day. Not a monthly call count: local calls are not on that cap.',
    default: '240',
  },
  {
    name: 'AI_JUDGE_SCAN_MINUTES',
    scope: 'shared',
    required: false,
    purpose:
      'Most minutes one judge run (after one scan) may spend, within the daily minutes (0 to 1440). Time a call spends waiting for a busy model behind scans and other analysis is not counted, up to two extra hours a run (W25-02).',
    ifWrong:
      'Too low and each scan judges only a few hits; too high and one large scan can spend the whole day in one run. A run also stops at its rule hits, so a small repository finishes early.',
    default: '30',
  },
  {
    name: 'AI_JUDGE_FAST_MIN_CONFIDENCE',
    scope: 'shared',
    required: false,
    purpose:
      "Used only when a workspace routes the optional quick first look (Settings → Models → Routing, triage_fast): the least confidence, as a share of the 1-5 scale (0.8 = 4 of 5), at which the smaller model's 'likely false positive' is stored without asking the main triage model (W22-03). Any other answer, an error or a lower confidence goes on to the triage route. Above 0 up to 1.",
    ifWrong:
      'Too low and more rule hits are cleared by the smaller model alone (a real issue may be marked a likely false positive, though its status never changes); too high and almost every hit is asked twice, so judging is slower than with no quick first look.',
    default: '0.8',
  },
  {
    name: 'AI_FIRST_LOOK',
    scope: 'worker',
    required: false,
    purpose:
      "After a repository's first scan, one AI pass reads the files with the most open findings and churn (at most 40 files, 400 KB and 30 model calls) and reports code issues no rule knows about (W25-01). Runs by default when every model it would use is on your network; with a hosted model only for a repository opted in to scheduled AI passes. Always within the monthly call cap. 'off' turns it off.",
    ifWrong:
      "Off and a fresh install shows no AI-raised code findings until someone starts a pass on the repository's AI review tab or saves a schedule; on and the first scan of many repositories queues one pass each, which a one-slot local model works through one at a time.",
    default: 'on',
  },
  {
    name: 'AI_HUNT_INTERVAL_HOURS',
    scope: 'worker',
    required: false,
    purpose:
      "After a repository's first look succeeds, the same AI pass hunts again after a later scan at most once in this many hours (W22-04), reading the files changed since the AI last read them, then files it never read, then files it read before the rolling window. 0 = the first look only. Same caps, egress rules and monthly call cap as the first look.",
    ifWrong:
      'Too low and a busy repository spends its monthly calls on the hunt; too high or 0 and new code is only reviewed when someone starts a pass.',
    default: '24',
  },
  {
    name: 'AI_HUNT_WINDOW_DAYS',
    scope: 'worker',
    required: false,
    purpose:
      "The AI hunt's rolling window (W22-04): a file the AI read within this many days and that has not changed since is not read again; older ones come due. 1 to 365.",
    ifWrong:
      'Too short and the hunt rereads unchanged files instead of new ones; too long and code read once is not looked at again for months.',
    default: '30',
  },
  {
    name: 'AI_HUNT_SKIP_LANGS',
    scope: 'worker',
    required: false,
    purpose:
      "Languages the first look and the AI hunt never read: a comma list of 'javascript', 'typescript' or extensions such as '.vue'; 'none' reads every language (W22-04). Passes a person starts are not affected.",
    ifWrong:
      'JavaScript and TypeScript are left out by default because on the staged benchmark the hunt there cost far more precision than it added recall; with them on, expect more AI findings a person dismisses.',
    default: 'javascript,typescript',
  },
  {
    name: 'AI_QUICK_VERDICTS',
    scope: 'shared',
    required: false,
    purpose:
      "Short yes/no model calls (the CVE second opinion and the AI judge's verdicts on rule hits) ask the model for no long reasoning (reasoning_effort: none) (W25-19). Measured on LM Studio: one CVE check went from 125 s to 17 s with the same verdict. A model that rejects the field is asked again without it. 'off' sends every call with the model's default reasoning.",
    ifWrong:
      'Off and a local reasoning model spends minutes thinking on each yes/no verdict, so CVE checks and the judge take hours on a one-slot host; on and a model whose verdicts need long reasoning may judge less carefully (compare on your model before relying on it).',
    default: 'on',
  },
  {
    name: 'FIRST_LOOK_SECURITY_REASONING',
    scope: 'worker',
    required: false,
    purpose:
      "How much the first look's security review reasons: `low`, `medium` or `full` (the model's default, unbounded). The other first-look areas always answer quickly.",
    ifWrong:
      'Low is fast (about 2 to 3 minutes a call on a local 27B model) and can miss an issue that needs a long chain of reasoning; full found more on gin but took 6 to 14 minutes a call, so the first look reads fewer files in its call budget.',
    default: 'low',
  },
  {
    name: 'FIRST_LOOK_QUICK_REASONING',
    scope: 'worker',
    required: false,
    purpose:
      "How much the first look's areas other than security (performance, code health, best practices, tests, AI slop) reason: `none` or `low` (W27-16).",
    ifWrong:
      'None answers in seconds but a local 27B model returned an empty list on every such call on gin (2026-11-18), so those calls cost prompt time for nothing; low finds more and takes minutes a call.',
    default: 'none',
  },
  {
    name: 'FIRST_LOOK_CALLS',
    scope: 'worker',
    required: false,
    purpose:
      'Most model calls one first look makes, 1 to 30 (W27-16). At most half go to the quick areas; security gets the rest, about 8,000 tokens of code a call.',
    ifWrong:
      "Too low and the security review stops after the first one or two large files (on gin, 7 calls read 2 of 11 picked files and 12 read all 11); too high and a repository's first AI result takes longer on a one-slot local model. Outside 1-30 the default is used.",
    default: '12',
  },
  {
    name: 'AI_JUDGE_REASONING',
    scope: 'worker',
    required: false,
    purpose:
      "How much the AI judge reasons on each verdict over rule hits: `full` (the model's default, unbounded), `medium` or `low` (W27-17). Applies to local models that take a reasoning effort.",
    ifWrong:
      "Full is the measured default: a local 27B model can think for 5 to 16 minutes on one call, so a 30-minute run judges a handful of hits. Lower settings answer faster but are not yet measured for verdict quality; with no reasoning at all the judge dismissed every uncertain hit (W27-06), which is why 'none' is not offered.",
    default: 'full',
  },
  {
    name: 'AI_REVIEW_REASONING',
    scope: 'worker',
    required: false,
    purpose:
      "How much the model reasons on each area call of a pull request, commit-range or folder review: `full` (the model's default, unbounded), `medium` or `low` (W27-26). Applies to local models that take a reasoning effort. The first look after a scan has its own settings.",
    ifWrong:
      'Full is the measured default: on a local 27B model a 3-file pull request took 6 calls and 44 minutes, and found every planted problem. Lower settings answer faster but are not yet measured for what they miss.',
    default: 'full',
  },
  {
    name: 'AI_SMALL_REVIEW_TOKENS',
    scope: 'worker',
    required: false,
    purpose:
      "A pull request, commit-range or incremental review whose code is at most this many tokens (about 4 characters each) is read in ONE model call with every area's checklist, instead of one call per area (W30-10). 0 turns it off. Larger reviews are unchanged.",
    ifWrong:
      'Too high and a big review is crammed into one call, which a smaller model answers less thoroughly; 0 makes every small pull request cost one call per area (six on a typical change). Outside 0-100000 the default is used.',
    default: '8000',
  },
  {
    name: 'AI_JUDGE_SKIP_MIN_VERDICTS',
    scope: 'shared',
    required: false,
    purpose:
      'W30-21: how many AI judge verdicts a rule needs before its record can let its new hits skip the judge (see AI_JUDGE_SKIP_MIN_REAL). 10 to 100000. A skipped hit stays open and unverified, and its screen says why.',
    ifWrong:
      'Too low and a rule is trusted on a handful of answers; too high and the judge keeps spending time on rules it already agrees with. Outside 10-100000 the default is used.',
    default: '50',
  },
  {
    name: 'AI_JUDGE_SKIP_MIN_REAL',
    scope: 'shared',
    required: false,
    purpose:
      "W30-21: the least share of a rule's AI judge verdicts that were real (0.5 to 1) for its new hits to skip the judge, once it has AI_JUDGE_SKIP_MIN_VERDICTS. Verdicts a person dismissed count as not real. When the measured share falls below it, the rule is judged in full again.",
    ifWrong:
      'Too low and hits of a rule that is often wrong go unreviewed. Outside 0.5-1 the default is used.',
    default: '0.95',
  },
  {
    name: 'AI_JUDGE_SKIP_SAMPLE',
    scope: 'shared',
    required: false,
    purpose:
      'W30-21: one new hit in this many of a proven rule is still judged, so its record stays current. 1 turns skipping off (every hit is judged).',
    ifWrong:
      'Too high and a rule that got worse is noticed late; too low and little time is saved. Outside 1-1000 the default is used.',
    default: '10',
  },
  {
    name: 'AI_JUDGE_BATCH_SIZE',
    scope: 'shared',
    required: false,
    purpose:
      "Most rule hits of ONE rule the AI judge asks in one model call (W22-14), 1 to 16. Unset: 16 on a local model (W30-32); on a hosted model the batch follows the routed model's context window (16 at 128k or more, 12 at 64k, 8 at 32k or unknown, else 4; W30-08). Set, it is the size on a local model and a cap on a hosted one. Each hit still gets its own verdict, citations and evidence, checked against its own lines; a hit whose part of the answer is missing or fails the checklist is asked again alone. Fewer hits go in when the model's context window cannot hold them whole. 1 = one hit per call.",
    ifWrong:
      'Too low and a slow local model spends most of each run re-reading the same instructions (about 5 minutes a hit on a 27B model); too high and one call takes long enough to reach the model timeout (LMSTUDIO_REQUEST_TIMEOUT_MS), and a smaller model may mix up hits. Outside 1-16 the default is used.',
    default: 'unset (16 local, by window hosted)',
  },
  {
    name: 'RECONCILE_CRON',
    scope: 'worker',
    required: false,
    purpose: "Nightly reconcile sweep schedule. 'off' disables it.",
    ifWrong: 'Drift between the forge and the warehouse is never corrected.',
    default: '17 3 * * *',
    validate: isCron,
  },
  {
    name: 'SECRETS_HISTORY_CRON',
    scope: 'worker',
    required: false,
    purpose: "Monthly secrets history sweep. 'off' disables it.",
    ifWrong: 'Credentials committed and later deleted are never found.',
    default: '23 4 1 * *',
    validate: isCron,
  },
  {
    name: 'SECURITY_WEEKLY_CRON',
    scope: 'worker',
    required: false,
    purpose: "Weekly full security and code-health pass. 'off' disables it.",
    ifWrong: 'Findings only ever come from pull requests, so unchanged code is never reviewed.',
    default: '41 2 * * 0',
    validate: isCron,
  },
  {
    name: 'PR_SCANS',
    scope: 'shared',
    required: false,
    purpose:
      "Run the pattern scanners (Semgrep, anti-slop, logging, performance; dependency CVEs when a manifest or lockfile changed; container images when turned on) on every pull-request push, over one source archive per head. 'off' leaves PR pushes to the secrets scan and the sensitive-change radar. Set the same value for the worker and the API, so the CI pull does not wait for scanners that do not run.",
    ifWrong:
      'PR pushes get only the secrets scan, and SAST, slop, logging and performance findings arrive with the weekly pass; or, set on one process only, the CI pull waits for scanners that never run.',
    default: 'on',
  },
  {
    name: 'FIRST_SCAN_ON_LIVE',
    scope: 'worker',
    required: false,
    purpose:
      "Start a repository's first security scan when it finishes loading its history. 'off' leaves it to the weekly pass (also off when SECURITY_WEEKLY_CRON is off).",
    ifWrong: 'A new repository shows "has never run" on its Security tab until the weekly pass.',
    default: 'on',
  },
  {
    name: 'SECURITY_CHAIN_CRON',
    scope: 'worker',
    required: false,
    purpose: 'Attack-chain recompute, deliberately an hour after the weekly pass.',
    ifWrong: 'Chains are built from findings the weekly scan is about to replace.',
    default: '41 3 * * 0',
    validate: isCron,
  },
  {
    name: 'REGISTERS_NIGHTLY_CRON',
    scope: 'worker',
    required: false,
    purpose:
      "Nightly W10 register pass (knowledge, supply chain, architecture, test gap). 'off' disables it.",
    ifWrong: 'Register findings never refresh; EOL dates in particular go stale silently.',
    default: '17 3 * * *',
    validate: isCron,
  },
  {
    name: 'EOL_PRODUCTS',
    scope: 'worker',
    required: false,
    purpose: 'Comma-separated endoflife.date products the nightly sync tracks.',
    ifWrong: 'A runtime you use is not tracked, so no EOL finding is ever raised for it.',
    default: 'nodejs,python,go,ruby,php,java,dotnet,debian,ubuntu,alpine,postgresql,redis,nginx',
  },
  {
    name: 'LMSTUDIO_BASE_URLS',
    scope: 'worker',
    required: false,
    purpose:
      'DEPRECATED since W16-08 — configure models in Settings → Models instead, which needs no restart and supports hosted providers as well as LAN ones. Kept so an existing install does not lose its model on upgrade; a configured provider always wins over this. Comma-separated OpenAI-compatible endpoints for Tier-2 analysis (http://host:1234/v1). Absent means no Tier-2: the whole Tier-1 product still works.',
    ifWrong:
      'Scheduled judgement passes skip with reason no_gateway. Pointing at an unreachable host is worse than leaving it unset — the passes then FAIL rather than skip, which is deliberate: a host you configured and cannot reach is a fault, not a choice.',
  },
  {
    name: 'LMSTUDIO_MODEL',
    scope: 'worker',
    required: false,
    purpose:
      'DEPRECATED since W16-08 — see Settings → Models. The loaded model id to request. Use an INSTRUCT or CODER model, e.g. qwen3-coder-30b-a3b-instruct. Required whenever LMSTUDIO_BASE_URLS is set.',
    ifWrong:
      'LM Studio answers 400 "Invalid model identifier" on every call. There is no default because a guessed model name is a guess about your machine; with it unset the gateway refuses to build and says which variable is missing. A REASONING model is the subtler mistake: measured here, qwen3.5-9b spent an entire 4000-token budget on reasoning and returned no answer at all, and at the tier\'s 45000 cap that is twenty minutes per chunk before the request is abandoned. The scanner now reports that by name rather than as a clean result, but the fix is the model: an instruct model answered the same prompt in 12 seconds.',
  },
  {
    name: 'LMSTUDIO_CONCURRENCY',
    scope: 'worker',
    required: false,
    purpose: 'Per-host concurrent Tier-2 request cap (FR-ANALYSIS-8).',
    ifWrong:
      'Set too high, a local model thrashes and calls time out; the scheduler parks instead of queueing invisibly.',
    default: '1',
  },
  {
    name: 'CLAUDE_CLI_PATH',
    scope: 'worker',
    required: false,
    purpose:
      'Where the customer-supplied Claude Code CLI is installed (W19-08). Only used if an admin has accepted the responsibility statement and added a Claude Code CLI connection; RepoPulse does not ship or install the CLI.',
    ifWrong:
      'Wrong, and a CLI connection fails closed with "was not found" naming this path; nothing is sent. Unset, the worker looks for `claude` on its PATH.',
    default: 'claude (looked up on PATH)',
  },
  {
    name: 'LMSTUDIO_REQUEST_TIMEOUT_MS',
    scope: 'worker',
    required: false,
    purpose:
      'Wall-clock budget for ONE Tier-2 completion (W16-39). Raise it for a large reasoning model on a busy host.',
    ifWrong:
      'Too low and a legitimately slow generation is killed mid-answer, which reads as a scanner that found nothing. Too high and a stalled stream leaves the scan sitting at "running" until someone notices. Before this existed the bound was undici\'s 300s header timeout, which killed every checklist against a 27B model at exactly 301s.',
    default: '1200000 (20 minutes)',
  },
  {
    name: 'SESSION_IDLE_MINUTES',
    scope: 'api',
    required: false,
    purpose:
      'Minutes without activity before a sign-in ends (FR-AUTH-2). Every request renews it. Whole number, 5 to 1440.',
    ifWrong:
      'Too short and people are signed out while reading a long page; too long and an unattended browser stays signed in. A value outside 5–1440 is ignored and the default used.',
    default: '15',
  },
  {
    name: 'SESSION_MAX_HOURS',
    scope: 'api',
    required: false,
    purpose:
      'Hours after which a sign-in ends even if it is in use (FR-AUTH-2). Whole number, 1 to 720.',
    ifWrong:
      'Too long and a stolen session cookie stays useful for that long. A value outside 1–720 is ignored and the default used.',
    default: '12',
  },
  {
    name: 'LMSTUDIO_QUEUE_TIMEOUT_MS',
    scope: 'worker',
    required: false,
    purpose:
      'How long a Tier-2 call may wait for its turn on a model host that other scans are using. The request timeout starts only once the call is sent.',
    ifWrong:
      'Too low and scans that overlap fail with "busy with other analysis" instead of waiting their turn. Too high and a scan waits a long time behind others at "running".',
    default: '3600000 (60 minutes)',
  },
  {
    name: 'API_PROXY_TARGET',
    scope: 'web',
    required: false,
    purpose: 'Dev-server proxy target for /api. Not used in a container install.',
    ifWrong: 'The dev server cannot reach the API; production uses nginx instead.',
    default: 'http://localhost:3300',
  },
  {
    name: 'DEMO_GITHUB_PORT',
    scope: 'api',
    required: false,
    purpose: 'Port for the demo-mode fake GitHub. Development only.',
    ifWrong: 'Demo mode fails to start. Not read in a normal install.',
    default: '4010',
  },
  {
    name: 'DEMO_FORGE_PORT',
    scope: 'api',
    required: false,
    purpose: 'Port for the demo-mode fake forge. Development only.',
    ifWrong: 'Demo mode fails to start. Not read in a normal install.',
    default: '4011',
  },
];

export interface EnvProblem {
  name: string;
  reason: string;
}

/**
 * Validates the environment against the registry.
 *
 * Returns EVERY problem rather than throwing on the first: an operator filling
 * in a .env wants the whole list, not one variable per restart cycle.
 */
export function validateEnv(
  env: NodeJS.ProcessEnv,
  scopes: readonly EnvScope[] = ['api', 'shared'],
): EnvProblem[] {
  const problems: EnvProblem[] = [];

  for (const entry of ENV_REGISTRY) {
    if (!scopes.includes(entry.scope)) continue;
    const value = env[entry.name];

    if (value === undefined || value === '') {
      if (entry.required) {
        problems.push({ name: entry.name, reason: `is required — ${entry.purpose}` });
      }
      continue;
    }

    const failure = entry.validate?.(value);
    if (failure) problems.push({ name: entry.name, reason: failure });
  }

  return problems;
}

/** One message naming every variable, for a startup failure an operator can act on. */
export function formatEnvProblems(problems: readonly EnvProblem[]): string {
  return [
    `RepoPulse cannot start: ${problems.length} configuration problem${problems.length === 1 ? '' : 's'}.`,
    ...problems.map((problem) => `  - ${problem.name} ${problem.reason}`),
    '',
    'Every variable is documented in docs/CONFIG.md, with what breaks when it is wrong.',
  ].join('\n');
}
