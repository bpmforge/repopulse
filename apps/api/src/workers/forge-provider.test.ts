import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, type Database } from '@repopulse/shared';
import { credentials } from '@repopulse/auth';
import { DEFAULT_GITHUB_BASE_URL, DEFAULT_GITLAB_BASE_URL } from '@repopulse/forge';
import { CREDENTIAL_UNREADABLE, providerForRepo } from './forge-provider.js';

// Per-connection forge base URL (W14-02).
//
// The defect this closes: providerForRepo built a GitHubProvider for EVERY
// connection regardless of what the row said, so a Gitea connection would have
// ingested through GitHub's API shapes and failed in ways that read as a broken
// instance rather than as the wrong adapter.

const databaseUrl = process.env.DATABASE_URL;
const describeIfLiveInfra = databaseUrl ? describe : describe.skip;
const KEY = Buffer.alloc(32, 7);

describeIfLiveInfra('providerForRepo', () => {
  const db: Database = createDb(databaseUrl as string);
  let workspaceId = 0;
  const repos: Record<string, number> = {};
  const fingerprints: string[] = [];

  const connect = async (
    provider: 'github' | 'gitea' | 'gitlab',
    baseUrl: string | null,
    userId: number,
    tag: string,
    syncStatus = 'live',
  ): Promise<number> => {
    const enc = credentials.encryptCredential(`token-${tag}`, KEY);
    fingerprints.push(enc.fingerprint);
    const [conn] = await db
      .insert(core.forgeConnections)
      .values({
        workspaceId,
        provider,
        authKind: 'pat',
        credentialCiphertext: enc.ciphertext,
        credentialIv: enc.iv,
        keyVersion: enc.keyVersion,
        credentialFingerprint: enc.fingerprint,
        status: 'active',
        createdBy: userId,
        baseUrl,
      })
      .returning();

    const [repo] = await db
      .insert(core.repos)
      .values({
        workspaceId,
        connectionId: conn!.id,
        forgeRepoId: `w14-02-${tag}`,
        org: 'acme',
        name: tag,
        defaultBranch: 'main',
        isPrivate: true,
        isArchived: false,
        syncStatus,
        tier2Auto: false,
      })
      .returning();
    repos[tag] = repo!.id;
    return conn!.id;
  };

  beforeAll(async () => {
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;

    const [user] = await db
      .insert(core.users)
      .values({
        authProvider: 'github',
        authSubject: 'w14-02-user',
        forgeUserId: 'w14-02-user',
        login: 'w14-02-user',
      })
      .onConflictDoUpdate({ target: core.users.forgeUserId, set: { login: 'w14-02-user' } })
      .returning();

    await connect('gitea', 'https://git.example.com', user!.id, 'gitea');
    await connect('github', null, user!.id, 'github-legacy');
    // A SECOND legacy row, untouched until the backfill test: resolving a row
    // stamps it, so a shared fixture would already carry the default by the
    // time that test ran and would have proved nothing.
    await connect('github', null, user!.id, 'github-backfill');
    // W20-07 (UX_TODO INS-73): a gitlab.com connection saved blank, and one the
    // old fallback already broke by stamping the GitHub API host onto it.
    await connect('gitlab', null, user!.id, 'gitlab-blank');
    await connect('gitlab', DEFAULT_GITHUB_BASE_URL, user!.id, 'gitlab-broken');
    // W20-07 (UX_TODO INS-09).
    await connect('github', 'https://ghe.acme.example', user!.id, 'paused', 'paused');
    // W27-42: a connection whose token was sealed under a different TOKEN_ENC_KEY.
    await connect('github', 'https://ghe.acme.example', user!.id, 'other-key');
    const [repo] = await db
      .select({ connectionId: core.repos.connectionId })
      .from(core.repos)
      .where(eq(core.repos.id, repos['other-key']!));
    const foreign = credentials.encryptCredential('token-other-key', Buffer.alloc(32, 9));
    await db
      .update(core.forgeConnections)
      .set({ credentialCiphertext: foreign.ciphertext, credentialIv: foreign.iv })
      .where(eq(core.forgeConnections.id, repo!.connectionId));
  });

  afterAll(async () => {
    for (const id of Object.values(repos)) {
      await db.delete(core.repos).where(eq(core.repos.id, id));
    }
    for (const fingerprint of fingerprints) {
      await db
        .delete(core.forgeConnections)
        .where(eq(core.forgeConnections.credentialFingerprint, fingerprint));
    }
    await db.delete(core.users).where(eq(core.users.forgeUserId, 'w14-02-user'));
  });

  it('builds a GITEA provider for a Gitea connection', async () => {
    const resolved = await providerForRepo({ db, tokenKey: KEY }, workspaceId, repos.gitea!);
    expect(resolved?.provider.constructor.name).toBe('GiteaProvider');
  });

  it('builds a GitHub provider for a GitHub connection, in the same workspace', async () => {
    // The acceptance in one assertion: two forges, one workspace, each getting
    // its own adapter.
    const resolved = await providerForRepo(
      { db, tokenKey: KEY },
      workspaceId,
      repos['github-legacy']!,
    );
    expect(resolved?.provider.constructor.name).toBe('GitHubProvider');
  });

  it('BACKFILLS a legacy connection with the base URL it was created under', async () => {
    // The row was written before W14-02 and has no base_url. Resolving it once
    // stamps the server default onto it, so a later change to FORGE_BASE_URL
    // does not silently move a connection made against a different host.
    await providerForRepo(
      { db, tokenKey: KEY, forgeBaseUrl: 'https://ghe.acme.example' },
      workspaceId,
      repos['github-backfill']!,
    );

    const [repo] = await db
      .select({ connectionId: core.repos.connectionId })
      .from(core.repos)
      .where(eq(core.repos.id, repos['github-backfill']!));
    const [conn] = await db
      .select({ baseUrl: core.forgeConnections.baseUrl })
      .from(core.forgeConnections)
      .where(eq(core.forgeConnections.id, repo!.connectionId));

    expect(conn!.baseUrl).toBe('https://ghe.acme.example');
  });

  it('leaves an explicit per-connection URL alone', async () => {
    await providerForRepo(
      { db, tokenKey: KEY, forgeBaseUrl: 'https://ghe.acme.example' },
      workspaceId,
      repos.gitea!,
    );
    const [repo] = await db
      .select({ connectionId: core.repos.connectionId })
      .from(core.repos)
      .where(eq(core.repos.id, repos.gitea!));
    const [conn] = await db
      .select({ baseUrl: core.forgeConnections.baseUrl })
      .from(core.forgeConnections)
      .where(eq(core.forgeConnections.id, repo!.connectionId));

    // The server default must not overwrite what the connection declared.
    expect(conn!.baseUrl).toBe('https://git.example.com');
  });
  async function storedBaseUrl(tag: string): Promise<string | null> {
    const [repo] = await db
      .select({ connectionId: core.repos.connectionId })
      .from(core.repos)
      .where(eq(core.repos.id, repos[tag]!));
    const [conn] = await db
      .select({ baseUrl: core.forgeConnections.baseUrl })
      .from(core.forgeConnections)
      .where(eq(core.forgeConnections.id, repo!.connectionId));
    return conn!.baseUrl;
  }

  // W20-07 (UX_TODO INS-73). The worker filled a blank URL with FORGE_BASE_URL
  // or the GitHub default whatever the forge, so gitlab.com connections called
  // the GitHub API and every backfill 404'd.
  it('resolves a blank GitLab URL to gitlab.com, not FORGE_BASE_URL or GitHub', async () => {
    const resolved = await providerForRepo(
      { db, tokenKey: KEY, forgeBaseUrl: 'https://ghe.acme.example' },
      workspaceId,
      repos['gitlab-blank']!,
    );
    expect(resolved?.provider.constructor.name).toBe('GitLabProvider');
    expect(await storedBaseUrl('gitlab-blank')).toBe(DEFAULT_GITLAB_BASE_URL);
  });

  it('repairs a GitLab row the old fallback stamped with the GitHub API host', async () => {
    const resolved = await providerForRepo(
      { db, tokenKey: KEY },
      workspaceId,
      repos['gitlab-broken']!,
    );
    expect(resolved?.provider.constructor.name).toBe('GitLabProvider');
    expect(await storedBaseUrl('gitlab-broken')).toBe(DEFAULT_GITLAB_BASE_URL);
  });

  // W20-07 (UX_TODO INS-09): a paused repo makes no forge calls at all.
  it('resolves no provider for a paused repo', async () => {
    expect(await providerForRepo({ db, tokenKey: KEY }, workspaceId, repos.paused!)).toBeNull();
  });

  // W27-42: an undecryptable token used to throw out of every job while the
  // connection stayed active, so every sync failed silently.
  it('marks a connection whose token was sealed under another key as credential_unreadable', async () => {
    const warnings: { obj: object; msg: string }[] = [];
    const log = { warn: (obj: object, msg: string) => warnings.push({ obj, msg }) };
    const resolved = await providerForRepo(
      { db, tokenKey: KEY, log },
      workspaceId,
      repos['other-key']!,
    );
    expect(resolved).toBeNull();
    const [row] = await db
      .select({ id: core.forgeConnections.id, status: core.forgeConnections.status })
      .from(core.forgeConnections)
      .innerJoin(core.repos, eq(core.repos.connectionId, core.forgeConnections.id))
      .where(eq(core.repos.id, repos['other-key']!));
    expect(row?.status).toBe(CREDENTIAL_UNREADABLE);
    // The log names the connection, never the token.
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.obj).toMatchObject({ connectionId: row!.id, workspaceId });
    expect(JSON.stringify(warnings[0])).not.toContain('token-other-key');
    // Its jobs now end quietly instead of throwing again.
    expect(
      await providerForRepo({ db, tokenKey: KEY, log }, workspaceId, repos['other-key']!),
    ).toBeNull();
    expect(warnings).toHaveLength(1);
  });
});
