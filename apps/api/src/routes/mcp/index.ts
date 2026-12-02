import type { FastifyInstance } from 'fastify';
import { QueueEvents, type Queue } from 'bullmq';
import { QUEUE, createQueue, createRedisConnection } from '@repopulse/ingest';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Database } from '@repopulse/shared';
import { sendProblem } from '../../lib/problem.js';
import { appVersion } from '../../lib/release.js';
import type { McpCheckJobData } from '../../workers/mcp-check-processor.js';
import {
  checkDiffTool,
  findingsTool,
  packageCheckTool,
  repoRulesTool,
  riskContextTool,
  verifiedPatchTool,
  verifyFixTool,
  type McpScope,
  type ToolAnswer,
} from './tools.js';

// Read-only MCP endpoint (W30-01, PRODUCT_REVIEW_2026-12-01 Part 2).
//
// A coding agent asks Repo Pulse what is open in a file, pull request or
// commit, for the proven fix to a finding, what a repository enforces, and how
// risky a file is to change. It is a pull API like `repopulse check`, not an
// editor client (N-7).
//
// THE GUARANTEES, each enforced below or in the /api/v1 guard:
//   - Auth is a token from Settings -> CI tokens with the scope mcp:read, and
//     nothing else: no session cookie, and that token can call this route only.
//   - Every query is filtered to the token's workspace and its repositories.
//   - It reads only our database: no forge call and no model call (C1).
//   - Nothing writes to a repository, comment or status (D9a). The one row
//     written is verify_fix's record of an agent's attempt (W30-03), and the
//     worker writes it, never this route.
//
// TRANSPORT. MCP Streamable HTTP in stateless mode (protocol 2025-11-25 and
// the versions the SDK negotiates down to): one server per request, plain JSON
// answers rather than an event stream, no session id. A GET (the optional
// server-to-client stream) is answered 405, as the specification allows.

export interface McpRoutesOptions {
  db: Database;
  /** The queue the worker's checks (check_diff, verify_fix, package_check) are asked through. */
  redisUrl?: string;
  /** Injected in tests: runs a check and returns its answer. */
  runCheck?: RunCheck;
}

/** Asks the worker for a check and waits for its answer. */
export type RunCheck = (job: McpCheckJobData) => Promise<unknown>;

/** How long an agent waits for a check before it is told to ask again. */
const CHECK_WAIT_MS = 120_000;

const MCP_READ = { ciToken: { scope: 'mcp:read' as const, rpcRead: true as const } };
// An agent asks more often than a CI pipeline, and it is still a ceiling on a loop.
const MCP_RATE_LIMIT = { max: 600, timeWindow: '1 minute' };

function answer(a: ToolAnswer) {
  return a.ok
    ? { content: [{ type: 'text' as const, text: JSON.stringify(a.data) }] }
    : { content: [{ type: 'text' as const, text: a.reason }], isError: true };
}

/** One MCP server for one request, bound to the caller's scope. */
export function mcpServerFor(
  db: Database,
  scope: McpScope,
  runCheck: RunCheck | null = null,
): McpServer {
  const server = new McpServer(
    { name: 'repopulse', version: appVersion() },
    {
      instructions:
        'Repo Pulse is a self-hosted code security and quality scanner. Every tool reads what Repo Pulse already found; nothing here changes a repository. Name a repository as "org/name".',
    },
  );
  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    'findings',
    {
      title: 'Open findings',
      description:
        'Open findings in a repository: in one file, introduced by one pull request, or seen by a scan at one commit. With none of these, the riskiest open findings in the repository. Each finding carries its evidence, how to fix it, and a ready fix when Repo Pulse has proven one.',
      inputSchema: {
        repo: z.string().min(1).describe('The repository, as "org/name".'),
        file: z.string().min(1).optional().describe('A path from the repository root.'),
        pull_request: z.number().int().positive().optional().describe('A pull request number.'),
        commit: z.string().min(7).max(40).optional().describe('A commit SHA (7 to 40 characters).'),
        include_shadow: z
          .boolean()
          .optional()
          .describe('Also return findings from rules still being measured (shadow rules).'),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: readOnly,
    },
    async (args) => answer(await findingsTool(db, scope, args)),
  );

  server.registerTool(
    'verified_patch',
    {
      title: 'Proven fix for a finding',
      description:
        'The fix Repo Pulse proved for one finding, as a unified diff, with its level of proof in words (for example "rule no longer matches": the rule was re-run on the patched file and no tests were run). Apply it yourself with git apply; Repo Pulse never applies it.',
      inputSchema: {
        finding_id: z.number().int().positive().describe('The finding id from the findings tool.'),
      },
      annotations: readOnly,
    },
    async (args) => answer(await verifiedPatchTool(db, scope, args)),
  );

  server.registerTool(
    'repo_rules',
    {
      title: 'What this repository enforces',
      description:
        'The scanners that run on a repository and the rules that hold findings open in it, each with an example and how to fix it, so code can be written that they would not flag.',
      inputSchema: { repo: z.string().min(1).describe('The repository, as "org/name".') },
      annotations: readOnly,
    },
    async (args) => answer(await repoRulesTool(db, scope, args)),
  );

  server.registerTool(
    'risk_context',
    {
      title: 'How risky a file is to change',
      description:
        'For one file: churn over 90 days, who owns it, its open findings by severity and risk band, and how many findings were fixed or dismissed in it before.',
      inputSchema: {
        repo: z.string().min(1).describe('The repository, as "org/name".'),
        file: z.string().min(1).describe('A path from the repository root.'),
      },
      annotations: readOnly,
    },
    async (args) => answer(await riskContextTool(db, scope, args)),
  );

  if (runCheck) {
    server.registerTool(
      'check_diff',
      {
        title: 'Check a change before committing it',
        description:
          "Runs Repo Pulse's mechanical rules (no model) over a unified diff for a tracked repository and returns the findings the change would ADD, with the matched line. Findings already in the code are not repeated. The change is applied to the last commit Repo Pulse scanned unless base_commit is given; files it cannot apply to are listed, never called clean. The submitted code is deleted when the check ends.",
        inputSchema: {
          repo: z.string().min(1).describe('The repository, as "org/name".'),
          diff: z.string().min(1).describe('A unified diff (git diff output), up to 256 KB.'),
          base_commit: z
            .string()
            .min(7)
            .max(40)
            .optional()
            .describe('The commit the diff was made against.'),
        },
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async (args) => answer(await checkDiffTool(db, scope, args, runCheck)),
    );

    server.registerTool(
      'verify_fix',
      {
        title: 'Prove a fix you wrote',
        description:
          "Re-scans a fix you wrote for one finding, the same way Repo Pulse proves its own fixes: the patch is applied to the commit the finding was found at, and the finding's rule is re-run on the original and the patched file. Answers proven (the finding clears and nothing new fires), not_proven, or new_findings_introduced, with the reason. The attempt is recorded on the finding as submitted by a coding agent. Nothing is applied to any repository; apply a proven patch yourself.",
        inputSchema: {
          finding_id: z
            .number()
            .int()
            .positive()
            .describe('The finding id from the findings tool.'),
          diff: z
            .string()
            .min(1)
            .optional()
            .describe(
              'A unified diff that fixes this finding, against the file at the scanned commit, up to 256 KB.',
            ),
          test_result: z
            .object({
              before: z.enum(['pass', 'fail']).describe('The shipped test on the original code.'),
              after: z.enum(['pass', 'fail']).describe('The shipped test with the fix applied.'),
              commit_sha: z
                .string()
                .regex(/^[0-9a-fA-F]{7,64}$/)
                .describe('The commit you ran the test on.'),
            })
            .optional()
            .describe(
              "Instead of a diff: your own run of the test that shipped with this finding's kept fix. Fails before and passes after raises the fix to the top level of proof. Repo Pulse runs no tests.",
            ),
        },
        // It records the attempt in Repo Pulse; it changes nothing outside it.
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (args) => answer(await verifyFixTool(db, scope, args, runCheck)),
    );

    server.registerTool(
      'package_check',
      {
        title: 'Is this package real, safe and current',
        description:
          "Before adding a dependency: whether the registry lists the name (or it looks like a popular package's typo), whether it is known malware (OpenSSF), and its known vulnerabilities at the version given, with CISA KEV (exploited) and EPSS. Answered from the databases Repo Pulse already synced; nothing is fetched. status 'incomplete' names each check that could not run, and 'unsupported' means the ecosystem cannot be read: neither means clean. Ecosystems: npm, pypi, go, cargo, rubygems, maven (name as group:artifact).",
        inputSchema: {
          ecosystem: z.string().min(1).max(32).describe('npm, pypi, go, cargo, rubygems or maven.'),
          name: z.string().min(1).max(214).describe('The package name as the registry spells it.'),
          version: z
            .string()
            .min(1)
            .max(100)
            .optional()
            .describe(
              'The version you mean to add; without it, vulnerabilities are not looked up.',
            ),
        },
        annotations: readOnly,
      },
      async (args) => answer(await packageCheckTool(scope, args, runCheck)),
    );
  }

  return server;
}

export default async function mcpRoutes(
  app: FastifyInstance,
  opts: McpRoutesOptions,
): Promise<void> {
  const { db } = opts;
  let queue: Queue | undefined;
  let events: QueueEvents | undefined;
  let connection: ReturnType<typeof createRedisConnection> | undefined;
  const redisUrl = opts.redisUrl;
  const runCheck: RunCheck | null =
    opts.runCheck ??
    (redisUrl
      ? async (data) => {
          connection ??= createRedisConnection(redisUrl);
          queue ??= createQueue(QUEUE.mcpCheck, connection);
          if (!events) {
            events = new QueueEvents(QUEUE.mcpCheck, {
              connection: createRedisConnection(redisUrl),
            });
            await events.waitUntilReady();
          }
          const job = await queue.add(data.kind, data);
          return job.waitUntilFinished(events, CHECK_WAIT_MS);
        }
      : null);
  app.addHook('onClose', async () => {
    await events?.close();
    await queue?.close();
    await connection?.quit();
  });

  app.post(
    '/mcp',
    { config: { ...MCP_READ, rateLimit: MCP_RATE_LIMIT } },
    async (request, reply) => {
      // The /api/v1 guard has already refused anything but an mcp:read token for
      // this route; a request that reached here without one is a session, and a
      // session cannot use this endpoint.
      const token = request.ciToken;
      if (!token || request.workspace === undefined) {
        sendProblem(request, reply, 401, 'An MCP token is required', {
          detail: 'Create a token with the mcp:read scope in Settings -> CI tokens.',
        });
        return reply;
      }
      const server = mcpServerFor(
        db,
        { workspaceId: request.workspace.id, repoIds: token.repoIds, tokenId: token.id },
        runCheck,
      );
      // No sessionIdGenerator: stateless, no session id is issued or required.
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        const headers = new Headers();
        for (const [k, v] of Object.entries(request.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(', '));
        }
        const res = await transport.handleRequest(
          new Request(`http://localhost${request.url}`, { method: 'POST', headers }),
          { parsedBody: request.body },
        );
        reply.code(res.status);
        res.headers.forEach((value, key) => {
          if (key === 'content-length') return;
          void reply.header(key, value);
        });
        const text = await res.text();
        return reply.send(text === '' ? undefined : text);
      } finally {
        await transport.close();
        await server.close();
      }
    },
  );

  // No server-to-client stream in stateless mode (Streamable HTTP: 405).
  app.get('/mcp', { config: { ciToken: { scope: 'mcp:read' } } }, async (_request, reply) => {
    void reply.header('allow', 'POST');
    sendProblem(_request, reply, 405, 'Method Not Allowed', {
      detail: 'This MCP endpoint answers POST only (stateless Streamable HTTP).',
    });
    return reply;
  });
}
