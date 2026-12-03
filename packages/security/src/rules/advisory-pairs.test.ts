import { describe, expect, it } from 'vitest';
import { fixPairSchema } from '../benchmark/fixer.js';
import { osvFixCommits, pairsFromCommit } from './advisory-pairs.js';

const FIX = 'c'.repeat(40);
const PARENT = 'd'.repeat(40);
const osv = (over: Record<string, unknown> = {}) => ({
  id: 'GHSA-xxxx-yyyy-zzzz',
  aliases: ['CVE-2099-0001'],
  database_specific: { cwe_ids: ['CWE-79'] },
  affected: [{ package: { ecosystem: 'npm' } }],
  references: [
    { type: 'ADVISORY', url: 'https://nvd.nist.gov/vuln/detail/CVE-2099-0001' },
    { type: 'FIX', url: `https://github.com/owner/proj/commit/${FIX}` },
  ],
  ...over,
});

describe('advisories to fix pairs (W30-28)', () => {
  it('takes the one GitHub fix commit and the one CWE from an advisory', () => {
    expect(osvFixCommits(osv())).toEqual([
      {
        advisory: 'CVE-2099-0001',
        cwe: 79,
        repository: 'owner/proj',
        commit: FIX,
        ecosystem: 'npm',
      },
    ]);
    // Two CWEs, no CWE, two fix commits, or a non-commit fix link: no pair.
    expect(osvFixCommits(osv({ database_specific: { cwe_ids: ['CWE-79', 'CWE-80'] } }))).toEqual(
      [],
    );
    expect(osvFixCommits(osv({ database_specific: {} }))).toEqual([]);
    expect(
      osvFixCommits(
        osv({
          references: [
            { type: 'FIX', url: `https://github.com/owner/proj/commit/${FIX}` },
            { type: 'FIX', url: `https://github.com/owner/proj/commit/${PARENT}` },
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      osvFixCommits(
        osv({ references: [{ type: 'FIX', url: 'https://github.com/owner/proj/pull/9' }] }),
      ),
    ).toEqual([]);
  });

  it('reads a WEB-typed commit link as the fix when no FIX one exists (the GHSA export never types FIX)', () => {
    const web = (url: string) => ({ type: 'WEB', url });
    const commit = `https://github.com/owner/proj/commit/${FIX}`;
    expect(osvFixCommits(osv({ references: [web(commit)] }))).toEqual([
      {
        advisory: 'CVE-2099-0001',
        cwe: 79,
        repository: 'owner/proj',
        commit: FIX,
        ecosystem: 'npm',
      },
    ]);
    // The same commit linked twice is still one commit.
    expect(osvFixCommits(osv({ references: [web(commit), web(`${commit}/`)] }))).toHaveLength(1);
    // Two different WEB commits: a fix in pieces, no pair.
    expect(
      osvFixCommits(
        osv({
          references: [web(commit), web(`https://github.com/owner/proj/commit/${PARENT}`)],
        }),
      ),
    ).toEqual([]);
    // A FIX-typed commit wins over WEB links.
    expect(
      osvFixCommits(
        osv({
          references: [
            web(`https://github.com/owner/proj/commit/${PARENT}`),
            { type: 'FIX', url: commit },
          ],
        }),
      ).map((r) => r.commit),
    ).toEqual([FIX]);
    // A WEB link that is not a commit is not a fix.
    expect(
      osvFixCommits(osv({ references: [web('https://github.com/owner/proj/pull/9')] })),
    ).toEqual([]);
  });

  it('makes a pair per changed source file, never from tests, and only with a licence and one parent', () => {
    const [ref] = osvFixCommits(osv());
    const facts = {
      parent: PARENT,
      licence: 'MIT',
      files: [
        { filename: 'lib/render.js', status: 'modified', changes: 12 },
        { filename: 'test/render.test.js', status: 'modified', changes: 40 },
        { filename: 'CHANGELOG.md', status: 'modified', changes: 2 },
        { filename: 'lib/new.js', status: 'added', changes: 30 },
      ],
    };
    const pairs = pairsFromCommit(ref!, facts);
    expect(pairs.map((p) => [p.id, p.file, p.language])).toEqual([
      ['cve-2099-0001', 'lib/render.js', 'javascript'],
    ]);
    expect(pairs[0]!.source).toEqual({
      repository: 'owner/proj',
      licence: 'MIT',
      vulnerable_commit: PARENT,
      fixed_commit: FIX,
    });
    expect(() => fixPairSchema.parse(pairs[0])).not.toThrow();
    expect(pairsFromCommit(ref!, { ...facts, licence: null })).toEqual([]);
    expect(pairsFromCommit(ref!, { ...facts, licence: 'NOASSERTION' })).toEqual([]);
    expect(pairsFromCommit(ref!, { ...facts, parent: null })).toEqual([]);
  });
});
