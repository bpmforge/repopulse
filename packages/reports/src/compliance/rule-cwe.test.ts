import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  asvsRequirements,
  parseCsv,
  plainAsvsText,
  ruleCweModule,
  ruleCwesFromPacks,
  top10Cwes,
} from './extract-sources.js';
import { RULE_CWES } from './rule-cwe.data.js';

// W30-19. The rule-to-CWE table is generated from the security packs; this
// fails when a pack changes and `compliance:extract` was not run.

describe('rule-cwe.data.ts', () => {
  it('matches the shipped security packs', () => {
    const fromPacks = Object.fromEntries(ruleCwesFromPacks().map((r) => [r.ruleId, r.cwes]));
    expect(RULE_CWES).toEqual(fromPacks);
    expect(Object.keys(RULE_CWES).length).toBeGreaterThan(100);
  });

  it('reads one-line and list CWEs, and leaves out a rule with none', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rule-cwe-'));
    writeFileSync(
      path.join(dir, 'a.yaml'),
      [
        'rules:',
        '  - id: one',
        '    metadata:',
        "      cwe: 'CWE-89: SQL Injection'",
        '  - id: list',
        '    metadata:',
        '      cwe:',
        '        - "CWE-79: XSS"',
        '        - CWE-80',
        '      owasp: A03',
        '  - id: none',
        '    metadata: {}',
      ].join('\n'),
    );
    expect(ruleCwesFromPacks(dir)).toEqual([
      { ruleId: 'list', cwes: [79, 80] },
      { ruleId: 'one', cwes: [89] },
    ]);
    expect(ruleCweModule([{ ruleId: 'one', cwes: [89] }])).toContain('"one": [\n    89\n  ]');
  });
});

describe('source extraction', () => {
  it('reads only the "List of Mapped CWEs" of a Top 10 page', () => {
    const page = [
      'Intro mentions [CWE-1 Something](x).',
      '## List of Mapped CWEs',
      '* [CWE-89 Improper Neutralization](https://cwe.mitre.org/data/definitions/89.html)',
      '* [CWE-20 Improper Input Validation](https://cwe.mitre.org/data/definitions/20.html)',
    ].join('\n');
    expect(top10Cwes(page)).toEqual([20, 89]);
  });

  it('parses quoted CSV fields with commas, quotes and newlines', () => {
    expect(parseCsv('a,b\n"x, ""y""","multi\nline"\n')).toEqual([
      ['a', 'b'],
      ['x, "y"', 'multi\nline'],
    ]);
  });

  it('turns an ASVS row into a requirement with its level and CWEs', () => {
    const csv = [
      'chapter_id,chapter_name,section_id,section_name,req_id,req_description,level1,level2,level3,cwe,nist',
      'V2,Authentication,V2.1,Password,V2.1.1,"Verify passwords are long. ([C6](https://x))",✓,✓,✓,521,5.1.1.2',
      'V1,Arch,V1.1,SDLC,V1.1.1,Verify an SDLC.,,✓,✓,,',
    ].join('\n');
    expect(asvsRequirements(csv)).toEqual([
      {
        id: 'V2.1.1',
        chapter: 'V2 Authentication',
        text: 'Verify passwords are long.',
        level: 1,
        cwes: [521],
      },
      { id: 'V1.1.1', chapter: 'V1 Arch', text: 'Verify an SDLC.', level: 2, cwes: [] },
    ]);
    expect(plainAsvsText('See [the cheat sheet](https://x) now')).toBe('See the cheat sheet now');
  });
});
