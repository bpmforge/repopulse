import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regenerates the compliance source tables (W30-19, REPORTS.md §9).
//
//   pnpm --filter @repopulse/reports compliance:extract
//
// Fetches the two published sources and writes sources.data.ts; reads the
// shipped security rulepacks and writes rule-cwe.data.ts. Run it when OWASP or
// ASVS publish a new version (then bump COMPLIANCE_MAPPING_VERSION) or when a
// rulepack gains or loses a rule (rule-cwe.test.ts fails until it is run).
//
// Dev tooling: it reads public documentation, never a forge API or a customer
// repository.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RULEPACKS = path.resolve(HERE, '../../../security/rulepacks');

const TOP10_BASE = 'https://raw.githubusercontent.com/OWASP/Top10/master/2025/docs/en/';
const TOP10_PAGES: [string, string][] = [
  ['A01', 'Broken Access Control'],
  ['A02', 'Security Misconfiguration'],
  ['A03', 'Software Supply Chain Failures'],
  ['A04', 'Cryptographic Failures'],
  ['A05', 'Injection'],
  ['A06', 'Insecure Design'],
  ['A07', 'Authentication Failures'],
  ['A08', 'Software or Data Integrity Failures'],
  ['A09', 'Security Logging and Alerting Failures'],
  ['A10', 'Mishandling of Exceptional Conditions'],
];
const ASVS_CSV =
  'https://raw.githubusercontent.com/OWASP/ASVS/v4.0.3/4.0/docs_en/OWASP%20Application%20Security%20Verification%20Standard%204.0.3-en.csv';

/** The CWE ids listed under a Top 10 page's "List of Mapped CWEs". Pure. */
export function top10Cwes(page: string): number[] {
  const list = page.split('## List of Mapped CWEs')[1] ?? '';
  return [...new Set([...list.matchAll(/\[CWE-(\d+)\s/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
}

/** RFC 4180-ish CSV: quoted fields, doubled quotes, commas and newlines inside quotes. Pure. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f !== ''));
}

/** ASVS's description with its markdown links reduced to their text. Pure. */
export function plainAsvsText(text: string): string {
  return text
    .replace(/\s*\((\[[^\]]*\]\([^)]*\)(,\s*)?)+\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim();
}

export interface AsvsRequirement {
  id: string;
  chapter: string;
  text: string;
  level: 1 | 2 | 3;
  cwes: number[];
}

export function asvsRequirements(csv: string): AsvsRequirement[] {
  const [head, ...rows] = parseCsv(csv.replace(/^\uFEFF/, ''));
  const col = (name: string) => head!.indexOf(name);
  return rows.map((r) => ({
    id: r[col('req_id')]!,
    chapter: `${r[col('chapter_id')]} ${r[col('chapter_name')]}`,
    text: plainAsvsText(r[col('req_description')]!),
    level: r[col('level1')]?.trim() ? 1 : r[col('level2')]?.trim() ? 2 : 3,
    cwes: [...(r[col('cwe')] ?? '').matchAll(/\d+/g)].map((m) => Number(m[0])),
  }));
}

// --- the rulepacks -------------------------------------------------------

export interface RuleCwe {
  ruleId: string;
  cwes: number[];
}

const ID_LINE = /^\s*-\s+id:\s*["']?([^"'\s#]+)/;
const CWE_LINE = /^\s*cwe:\s*(.*)$/;

/**
 * Every rule in the security packs (rulepacks/semgrep) with the CWE its
 * metadata names. The packs write `cwe: 'CWE-89: SQL Injection'` on one line;
 * a list form (`cwe:` then `- CWE-89`) is read too. Rules without a CWE are
 * left out: they are not mapped, never guessed. Pure over the directory.
 */
export function ruleCwesFromPacks(dir: string = path.join(RULEPACKS, 'semgrep')): RuleCwe[] {
  const out = new Map<string, Set<number>>();
  for (const name of readdirSync(dir).sort()) {
    if (!/\.ya?ml$/.test(name)) continue;
    let current: string | null = null;
    let inList = false;
    for (const line of readFileSync(path.join(dir, name), 'utf8').split('\n')) {
      const id = ID_LINE.exec(line);
      if (id?.[1]) {
        current = id[1];
        inList = false;
        continue;
      }
      if (!current) continue;
      const cwe = CWE_LINE.exec(line);
      if (cwe) {
        const found = [...(cwe[1] ?? '').matchAll(/CWE-(\d+)/g)].map((m) => Number(m[1]));
        inList = found.length === 0;
        for (const n of found)
          (out.get(current) ?? out.set(current, new Set()).get(current)!).add(n);
        continue;
      }
      if (inList) {
        const item = /^\s*-\s*["']?CWE-(\d+)/.exec(line);
        if (item)
          (out.get(current) ?? out.set(current, new Set()).get(current)!).add(Number(item[1]));
        else inList = false;
      }
    }
  }
  return [...out]
    .map(([ruleId, set]) => ({ ruleId, cwes: [...set].sort((a, b) => a - b) }))
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
}

export function ruleCweModule(rules: readonly RuleCwe[]): string {
  return [
    '// GENERATED by `pnpm --filter @repopulse/reports compliance:extract` from the',
    '// security packs (packages/security/rulepacks/semgrep). rule-cwe.test.ts fails',
    '// when a pack changes and this is not regenerated.',
    '',
    `export const RULE_CWES: Readonly<Record<string, readonly number[]>> = ${JSON.stringify(
      Object.fromEntries(rules.map((r) => [r.ruleId, r.cwes])),
      null,
      2,
    )};`,
    '',
  ].join('\n');
}

async function main(): Promise<void> {
  const date = new Date().toISOString().slice(0, 10);
  const categories = [];
  for (const [id, title] of TOP10_PAGES) {
    const file = `${id}_2025-${title.replace(/ /g, '_')}.md`;
    const res = await fetch(TOP10_BASE + encodeURIComponent(file));
    if (!res.ok) throw new Error(`${file}: ${res.status}`);
    categories.push({ id: `${id}:2025`, title, cwes: top10Cwes(await res.text()) });
  }
  const asvs = await fetch(ASVS_CSV);
  if (!asvs.ok) throw new Error(`ASVS CSV: ${asvs.status}`);
  const requirements = asvsRequirements(await asvs.text());
  writeFileSync(
    path.join(HERE, 'sources.data.ts'),
    [
      '// GENERATED by `pnpm --filter @repopulse/reports compliance:extract`',
      '// (extract-sources.ts, docs/design/REPORTS.md §9). Do not edit by hand.',
      '//',
      '// OWASP Top 10:2025: each category\'s "List of Mapped CWEs", from',
      `//   ${TOP10_BASE}`,
      `//   retrieved ${date}.`,
      '// OWASP ASVS 4.0.3: the requirement table with its CWE column, from',
      `//   ${ASVS_CSV}`,
      `//   retrieved ${date}. 4.0.3, not 5.0: ASVS 5.0 publishes no CWE mapping.`,
      '',
      `export const SOURCES_RETRIEVED = '${date}';`,
      '',
      `export const OWASP_TOP10_2025: readonly { id: string; title: string; cwes: readonly number[] }[] = ${JSON.stringify(categories, null, 2)};`,
      '',
      `export const ASVS_403: readonly { id: string; chapter: string; text: string; level: 1 | 2 | 3; cwes: readonly number[] }[] = ${JSON.stringify(requirements, null, 2)};`,
      '',
    ].join('\n'),
  );
  writeFileSync(path.join(HERE, 'rule-cwe.data.ts'), ruleCweModule(ruleCwesFromPacks()));
  console.log(
    `${categories.length} Top 10 categories, ${requirements.length} ASVS requirements, ${ruleCwesFromPacks().length} rules with a CWE`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
