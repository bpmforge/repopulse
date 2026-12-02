import { describe, expect, it } from 'vitest';
import { complianceSectionsFrom } from './compliance.js';
import type { ReportSection } from '../types/index.js';

// W30-19. One summary and one table per framework; nothing reads as passed.

const table = (sections: ReportSection[], id: string) =>
  sections.find((s) => s.kind === 'table' && s.id === id) as
    Extract<ReportSection, { kind: 'table' }> | undefined;

describe('complianceSectionsFrom', () => {
  const sections = complianceSectionsFrom({
    findings: [
      { id: 11, ruleId: 'bpm-c-gets', dimension: 'sast', state: 'open' },
      { id: 12, ruleId: null, dimension: 'secrets', state: 'fixed' },
      { id: 13, ruleId: 'no-cwe-rule', dimension: 'sast', state: 'open' },
    ],
    ranRepos: new Map([
      ['semgrep', 2],
      ['secrets', 1],
    ]),
    repoCount: 2,
  });

  it('has a section per framework', () => {
    for (const key of ['owasp_top10_2025', 'asvs_403', 'pci_dss_401']) {
      expect(
        sections.some((s) => s.kind === 'summary' && s.id === `compliance_${key}_summary`),
      ).toBe(true);
      expect(table(sections, `compliance_${key}`), key).toBeDefined();
    }
  });

  it('lists open and fixed findings by requirement, and who assessed it', () => {
    const pci = table(sections, 'compliance_pci_dss_401')!;
    const row = (id: string) => pci.rows.find((r) => r[0] === id)!;
    expect(row('6.2.4 (data structures)')).toEqual([
      '6.2.4 (data structures)',
      expect.any(String),
      'open findings',
      '#11',
      '—',
      'semgrep (2 of 2)',
    ]);
    expect(row('8.6.2')[2]).toBe('no open findings');
    expect(row('8.6.2')[4]).toBe('#12');
    // The dependency scanner never ran: not assessed, with the reason.
    expect(String(row('6.3.3')[2])).toMatch(/^not assessed: .*dependency_cve/);
  });

  it('never says pass, and counts the findings it could not map', () => {
    const statuses = sections
      .filter((s): s is Extract<ReportSection, { kind: 'table' }> => s.kind === 'table')
      .flatMap((t) => t.rows.map((r) => String(r[t.columns.indexOf('Status')])));
    for (const s of statuses) {
      expect(s).toMatch(/^(open findings|no open findings|not assessed: .+)$/);
    }
    const summary = sections.find((s) => 'id' in s && s.id === 'compliance_owasp_top10_2025_summary');
    expect(summary && 'markdown' in summary ? summary.markdown : '').toContain(
      '1 finding in scope carries no CWE and is not mapped to any requirement.',
    );
  });

  it('names the unassessed ASVS requirements by chapter instead of tabling them', () => {
    const asvs = table(sections, 'compliance_asvs_403')!;
    expect(asvs.rows.every((r) => !String(r[3]).startsWith('not assessed'))).toBe(true);
    const rest = sections.find((s) => 'id' in s && s.id === 'compliance_asvs_403_not_assessed');
    expect(rest && 'markdown' in rest ? rest.markdown : '').toMatch(
      /^\*\*Not assessed \(\d+\)\.\*\*/,
    );
  });

  it('says "not assessed" for a framework when nothing ran and nothing is open', () => {
    const none = complianceSectionsFrom({ findings: [], ranRepos: new Map(), repoCount: 1 });
    const asvs = none.find((s) => 'id' in s && s.id === 'compliance_asvs_403');
    expect(asvs?.kind).toBe('no_data');
    const pci = table(none, 'compliance_pci_dss_401')!;
    expect(pci.rows.every((r) => String(r[2]).startsWith('not assessed'))).toBe(true);
  });
});
