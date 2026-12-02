import { describe, expect, it } from 'vitest';
import { loadPopular } from '../slopsquat/popular.js';
import { indexFromLines, type PackageIndex } from '../slopsquat/registry-index.js';
import type { MaliciousIndex } from './malicious.js';
import type { DependencyMatch } from './matches.js';
import { packageCheck, packagePurl, PackageCheckInputError } from './package-check.js';
import type { GrypeOnSbomResult } from './tools.js';

// package_check (W30-04): answers from the synced databases only. The index,
// the malicious feed and grype are stubbed; what is under test is the verdict
// and that a check that could not run is never read as clean.

const popular = loadPopular();
const index: PackageIndex = {
  dir: 'fixture',
  generated: '2026-12-01',
  ecosystems: {
    npm: indexFromLines('npm', ['lodash', 'left-pad', 'evil-pkg', '@acme/util']),
    cargo: indexFromLines('cargo', ['fresh-crate\t2026-11-20T00:00:00Z\t12']),
  },
  missing: {},
};
const malicious: { ok: true; index: MaliciousIndex; ageDays: number } = {
  ok: true,
  ageDays: 0,
  index: {
    generated: '2026-12-01',
    source: 'fixture',
    entries: {
      npm: { 'evil-pkg': [{ id: 'MAL-2026-1', summary: 'Steals tokens.', versions: null }] },
    },
  },
};

function match(over: Partial<DependencyMatch>): DependencyMatch {
  return {
    vulnerabilityId: 'GHSA-xxxx',
    ids: [],
    cveId: null,
    severityLabel: 'High',
    severity: 4,
    kev: false,
    epss: null,
    purl: null,
    packageName: 'lodash',
    packageVersion: '4.17.15',
    packageType: 'npm',
    locations: [],
    fixVersions: [],
    matchType: 'exact-direct-match',
    ...over,
  };
}

const grypeWith =
  (matches: DependencyMatch[], seen: Record<string, unknown>[] = []) =>
  async (doc: Record<string, unknown>): Promise<GrypeOnSbomResult> => {
    seen.push(doc);
    return { status: 'succeeded', matches, matchFunnel: null, toolVersions: {} };
  };

const base = { index, popular, malicious, now: new Date('2026-12-02T00:00:00Z') };

describe('packageCheck', () => {
  it('a real package: known vulnerabilities at this version, KEV first, with EPSS and fixes', async () => {
    const seen: Record<string, unknown>[] = [];
    const r = await packageCheck({
      ...base,
      ecosystem: 'npm',
      name: 'lodash',
      version: '4.17.15',
      grype: grypeWith(
        [
          match({
            vulnerabilityId: 'GHSA-a',
            cveId: 'CVE-2020-1',
            epss: 0.02,
            fixVersions: ['4.17.19'],
          }),
          match({
            vulnerabilityId: 'GHSA-b',
            cveId: 'CVE-2021-2',
            kev: true,
            epss: 0.9,
            severity: 5,
          }),
        ],
        seen,
      ),
    });
    expect(r).toMatchObject({ status: 'complete', exists: 'yes', look_alike: null, malicious: [] });
    expect(r.vulnerabilities!.map((v) => [v.cve, v.kev, v.epss])).toEqual([
      ['CVE-2021-2', true, 0.9],
      ['CVE-2020-1', false, 0.02],
    ]);
    expect(r.concerns[0]).toMatch(/being exploited \(CISA KEV\): CVE-2021-2/);
    expect(r.concerns[1]).toMatch(/fixed in 4\.17\.19/);
    // One component, by package URL: what grype matches on, offline.
    expect(seen[0]).toMatchObject({
      components: [{ name: 'lodash', version: '4.17.15', purl: 'pkg:npm/lodash@4.17.15' }],
    });
  });

  it('a name the registry does not list, shaped like a popular one', async () => {
    const r = await packageCheck({
      ...base,
      ecosystem: 'npm',
      name: 'lodahs',
      version: '1.0.0',
      grype: grypeWith([]),
    });
    expect(r).toMatchObject({ status: 'complete', exists: 'no', look_alike: { of: 'lodash' } });
    expect(r.concerns[0]).toMatch(/does not list "lodahs".*perhaps "lodash"/);
  });

  it('known malware, at every version when the advisory names none', async () => {
    const r = await packageCheck({
      ...base,
      ecosystem: 'npm',
      name: 'evil-pkg',
      version: '2.0.0',
      grype: grypeWith([]),
    });
    expect(r.malicious).toEqual([{ id: 'MAL-2026-1', summary: 'Steals tokens.' }]);
    expect(r.concerns[0]).toMatch(/^Known malicious \(MAL-2026-1\)/);
  });

  it('a young, rarely downloaded crate is said so, where the index carries the dates', async () => {
    const r = await packageCheck({
      ...base,
      ecosystem: 'crates.io',
      name: 'fresh_crate',
      version: '0.1.0',
      grype: grypeWith([]),
    });
    expect(r).toMatchObject({
      ecosystem: 'cargo',
      exists: 'yes',
      young: true,
      low_downloads: true,
      downloads: 12,
    });
  });

  it('a check that could not run makes the answer incomplete, never clean', async () => {
    const r = await packageCheck({
      ...base,
      index: {
        dir: 'x',
        generated: null,
        ecosystems: {},
        missing: { npm: 'no package-name index is synced here' },
      },
      malicious: { ok: false, reason: 'The OpenSSF malicious-package index is not synced here.' },
      ecosystem: 'npm',
      name: 'left-pad',
    });
    expect(r.status).toBe('incomplete');
    expect(r).toMatchObject({ exists: 'not_checked', malicious: null, vulnerabilities: null });
    expect(r.not_checked.map((n) => n.check)).toEqual(['exists', 'malicious', 'vulnerabilities']);
    expect(r.not_checked[2]!.reason).toMatch(/No version was given/);

    const broken = await packageCheck({
      ...base,
      ecosystem: 'npm',
      name: 'lodash',
      version: '4.17.21',
      grype: async () => ({
        status: 'failed',
        matches: [],
        matchFunnel: null,
        toolVersions: {},
        error: 'database is 9 days old',
      }),
    });
    expect(broken).toMatchObject({ status: 'incomplete', vulnerabilities: null });
    expect(broken.not_checked[0]!.reason).toMatch(/9 days old/);
  });

  it('an ecosystem the scanners cannot read answers unsupported, with nothing called clean', async () => {
    const r = await packageCheck({ ...base, ecosystem: 'hex', name: 'phoenix', version: '1.7.0' });
    expect(r).toMatchObject({
      status: 'unsupported',
      exists: 'not_checked',
      malicious: null,
      vulnerabilities: null,
    });
    expect(r.not_checked).toHaveLength(3);
  });

  it('refuses a version that is not one', async () => {
    await expect(
      packageCheck({ ...base, ecosystem: 'npm', name: 'lodash', version: '1.0; rm -rf' }),
    ).rejects.toBeInstanceOf(PackageCheckInputError);
  });
});

describe('packagePurl', () => {
  it('names each ecosystem the way grype matches it', () => {
    expect(packagePurl('npm', '@acme/util', '1.0.0')).toBe('pkg:npm/%40acme/util@1.0.0');
    expect(packagePurl('pypi', 'Django_Rest', '3.0')).toBe('pkg:pypi/django-rest@3.0');
    expect(packagePurl('go', 'github.com/gin-gonic/gin', 'v1.9.0')).toBe(
      'pkg:golang/github.com/gin-gonic/gin@v1.9.0',
    );
    expect(packagePurl('maven', 'org.apache.logging.log4j:log4j-core', '2.14.1')).toBe(
      'pkg:maven/org.apache.logging.log4j/log4j-core@2.14.1',
    );
    expect(packagePurl('maven', 'log4j-core', '2.14.1')).toBeNull();
    expect(packagePurl('rubygems', 'rails', '7.0.0')).toBe('pkg:gem/rails@7.0.0');
  });
});
