import { describe, expect, it } from 'vitest';
import {
  FRAMEWORKS,
  PCI_DSS_401,
  cwesOfFinding,
  mapFramework,
  scannersForCwe,
  type Framework,
  type MappedFinding,
} from './map.js';
import { ASVS_403, OWASP_TOP10_2025 } from './sources.data.js';

// W30-19. Findings reach requirements only through a CWE; a requirement
// nothing assessed reads "not assessed", never as passed.

const fw: Framework = {
  key: 'pci_dss_401',
  name: 'Test',
  source: 'test',
  requirements: [
    { id: 'R-sql', title: 'SQL', cwes: [89] },
    { id: 'R-secret', title: 'Secrets', cwes: [798] },
    { id: 'R-deps', title: 'Deps', cwes: [1395] },
    { id: 'R-none', title: 'Nothing ships for it', cwes: [99999] },
    { id: 'R-policy', title: 'A policy', cwes: [] },
  ],
};
const rules = { 'r-sql': [89] };
const f = (id: number, over: Partial<MappedFinding> = {}): MappedFinding => ({
  id,
  ruleId: 'r-sql',
  dimension: 'sast',
  state: 'open',
  ...over,
});

describe('the published tables', () => {
  it('holds the ten Top 10:2025 categories and the 286 ASVS 4.0.3 requirements', () => {
    expect(OWASP_TOP10_2025.map((c) => c.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `A${String(i + 1).padStart(2, '0')}:2025`),
    );
    expect(ASVS_403).toHaveLength(286);
    // Spot checks against the sources.
    expect(OWASP_TOP10_2025.find((c) => c.id === 'A05:2025')!.cwes).toContain(89);
    expect(OWASP_TOP10_2025.find((c) => c.id === 'A03:2025')!.cwes).toContain(1395);
    expect(ASVS_403.find((r) => r.id === 'V2.10.4')!.cwes).toEqual([798]);
  });

  it('gives PCI requirements stable ids and never an empty weakness list', () => {
    expect(new Set(PCI_DSS_401.map((r) => r.id)).size).toBe(PCI_DSS_401.length);
    for (const r of PCI_DSS_401) expect(r.cwes.length).toBeGreaterThan(0);
    expect(FRAMEWORKS.find((x) => x.key === 'pci_dss_401')!.source).toMatch(/own mapping/);
  });
});

describe('cwesOfFinding', () => {
  it('reads the rule, then the class for secrets and dependencies, and never guesses', () => {
    expect(cwesOfFinding({ ruleId: 'bpm-c-gets', dimension: 'sast' })).toEqual([242]);
    expect(cwesOfFinding({ ruleId: 'gitleaks-aws', dimension: 'secrets' })).toEqual([798]);
    expect(cwesOfFinding({ ruleId: null, dimension: 'dependency' })).toEqual([1395]);
    expect(cwesOfFinding({ ruleId: 'unknown-rule', dimension: 'sast' })).toEqual([]);
    expect(cwesOfFinding({ ruleId: null, dimension: 'iac' })).toEqual([]);
  });

  it('names the scanner that checks each class', () => {
    expect(scannersForCwe(1395)).toEqual(['dependency_cve']);
    expect(scannersForCwe(798)).toContain('secrets');
    expect(scannersForCwe(89)).toEqual(['semgrep']);
    expect(scannersForCwe(99999)).toEqual([]);
  });
});

describe('mapFramework', () => {
  const ran = new Set(['semgrep', 'secrets', 'dependency_cve']);

  it('lists open and fixed findings by requirement', () => {
    const rows = mapFramework(fw, [f(3), f(1, { state: 'fixed' }), f(2)], ran, rules);
    const sql = rows.find((r) => r.id === 'R-sql')!;
    expect(sql).toMatchObject({ status: 'open_findings', open: [2, 3], fixed: [1] });
    expect(sql.assessedBy).toEqual(['semgrep']);
  });

  it('says no open findings when a scanner ran and raised nothing still open', () => {
    const rows = mapFramework(fw, [f(1, { state: 'fixed' })], ran, rules);
    expect(rows.find((r) => r.id === 'R-sql')!.status).toBe('no_open_findings');
    expect(rows.find((r) => r.id === 'R-deps')!.status).toBe('no_open_findings');
  });

  it('is NOT ASSESSED, with the reason, when nothing checks it or its scanner never ran', () => {
    const rows = mapFramework(fw, [], new Set(['semgrep']), rules);
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(by('R-none')).toMatchObject({ status: 'not_assessed' });
    expect(by('R-none').notAssessedWhy).toMatch(/no rule Repo Pulse ships/);
    expect(by('R-policy').notAssessedWhy).toMatch(/lists no weakness class/);
    expect(by('R-deps').status).toBe('not_assessed');
    expect(by('R-deps').notAssessedWhy).toMatch(/dependency_cve.*not completed a run/);
    expect(by('R-sql').status).toBe('no_open_findings');
  });

  it('an open finding wins over "not assessed": it is open whatever ran', () => {
    const rows = mapFramework(fw, [f(9)], new Set(), rules);
    expect(rows.find((r) => r.id === 'R-sql')).toMatchObject({
      status: 'open_findings',
      notAssessedWhy: null,
    });
  });

  it('maps a secret to every framework requirement about hard-coded credentials', () => {
    const secret: MappedFinding = { id: 5, ruleId: null, dimension: 'secrets', state: 'open' };
    for (const framework of FRAMEWORKS) {
      const hit = mapFramework(framework, [secret], ran).filter((r) => r.open.includes(5));
      expect(hit.length, framework.name).toBeGreaterThan(0);
    }
  });
});
