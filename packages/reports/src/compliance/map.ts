import { ASVS_403, OWASP_TOP10_2025, SOURCES_RETRIEVED } from './sources.data.js';
import { RULE_CWES } from './rule-cwe.data.js';

// Findings mapped to OWASP Top 10, ASVS and PCI DSS (W30-19, REPORTS.md §9).
//
// THE CWE IS THE JOIN. A finding is mapped through the weakness class its rule
// names (the rulepacks' `metadata.cwe`), and a requirement through the CWEs its
// framework lists for it. Nothing is mapped by title or by guess: a finding
// whose rule names no CWE is reported as "not mapped", and a requirement no
// shipped rule's CWE reaches reads "not assessed", never "passed".
//
// Two classes of finding carry no rule CWE and are mapped by what they are:
// a leaked secret is CWE-798 (hard-coded credentials) and a vulnerable
// dependency CWE-1395 (dependency on a vulnerable third-party component).
//
// Sources: OWASP Top 10:2025 and ASVS 4.0.3 publish their own CWE lists,
// extracted verbatim (sources.data.ts). PCI DSS publishes none, so the PCI
// table below is Repo Pulse's own reading of requirement 6.2.4's attack
// classes and three neighbouring requirements, and every page that shows it
// says so.

export const COMPLIANCE_MAPPING_VERSION = 'compliance.v1';

export type FrameworkKey = 'owasp_top10_2025' | 'asvs_403' | 'pci_dss_401';

export interface FrameworkRequirement {
  id: string;
  title: string;
  /** ASVS level (1-3); absent elsewhere. */
  level?: 1 | 2 | 3;
  cwes: readonly number[];
}

export interface Framework {
  key: FrameworkKey;
  name: string;
  /** Where the requirement-to-CWE table comes from, in one sentence. */
  source: string;
  requirements: readonly FrameworkRequirement[];
}

/** Scanner keys whose successful run assesses a class of CWE (security-posture reads scan_runs). */
export const SECRET_CWE = 798;
export const DEPENDENCY_CWE = 1395;

const PCI_SOURCE =
  "Repo Pulse's own mapping, not the PCI Security Standards Council's: PCI DSS v4.0.1 names classes of attack, not CWEs. Requirement 6.2.4 is split into its listed attack classes.";

/**
 * PCI DSS v4.0.1, the requirements a code scan can speak to. The titles
 * paraphrase the requirement; the CWEs are Repo Pulse's reading of which
 * weakness classes each one is about. Everything else PCI DSS asks for
 * (network, physical, policy, people) is out of a code scanner's reach and is
 * not listed as if it had been checked.
 */
export const PCI_DSS_401: readonly FrameworkRequirement[] = [
  {
    id: '6.2.4 (injection)',
    title:
      'Injection attacks: SQL, LDAP, XPath, command, parameter, object and other injection flaws',
    cwes: [74, 77, 78, 88, 89, 90, 91, 93, 94, 95, 113, 117, 470, 502, 643, 917, 943, 1336],
  },
  {
    id: '6.2.4 (data structures)',
    title: 'Attacks on data and data structures: buffers, pointers, input data, shared data',
    cwes: [
      20, 119, 120, 121, 122, 125, 129, 131, 134, 170, 190, 197, 242, 400, 401, 415, 416, 467, 476,
      611, 690, 770, 776, 787, 915, 1321,
    ],
  },
  {
    id: '6.2.4 (cryptography)',
    title:
      'Attacks on cryptography usage: weak, insecure or inappropriate algorithms, modes or implementations',
    cwes: [
      261, 295, 297, 321, 323, 324, 325, 326, 327, 328, 329, 330, 331, 335, 336, 337, 338, 340, 347,
      757, 759, 760, 780, 916, 1204, 1240,
    ],
  },
  {
    id: '6.2.4 (business logic)',
    title:
      'Attacks on business logic, including cross-site scripting (XSS) and cross-site request forgery (CSRF)',
    cwes: [79, 80, 83, 87, 346, 352, 601, 918, 942, 1021, 1385],
  },
  {
    id: '6.2.4 (access control)',
    title: 'Attacks on access control: bypassing identification, authentication or authorization',
    cwes: [
      22, 23, 36, 73, 250, 276, 284, 285, 287, 306, 307, 384, 521, 552, 614, 639, 732, 862, 863,
      1004, 1275,
    ],
  },
  {
    id: '6.3.3',
    title:
      'System components are protected from known vulnerabilities by installing security patches and updates',
    cwes: [1035, 1104, DEPENDENCY_CWE],
  },
  {
    id: '8.6.2',
    title:
      'Passwords for application and system accounts are not hard-coded in scripts, configuration files or source code',
    cwes: [259, 260, 321, SECRET_CWE],
  },
  {
    id: '4.2.1',
    title:
      'Strong cryptography protects cardholder data in transmission over open, public networks',
    cwes: [295, 297, 319, 326, 757],
  },
];

export const FRAMEWORKS: readonly Framework[] = [
  {
    key: 'owasp_top10_2025',
    name: 'OWASP Top 10:2025',
    source: `OWASP's own CWE list for each category (owasp.org/Top10/2025), retrieved ${SOURCES_RETRIEVED}.`,
    requirements: OWASP_TOP10_2025.map((c) => ({ id: c.id, title: c.title, cwes: c.cwes })),
  },
  {
    key: 'asvs_403',
    name: 'OWASP ASVS 4.0.3',
    source: `The CWE column of ASVS 4.0.3's own requirement table, retrieved ${SOURCES_RETRIEVED}. ASVS 5.0 publishes no CWE mapping, so 4.0.3 is used.`,
    requirements: ASVS_403.map((r) => ({ id: r.id, title: r.text, level: r.level, cwes: r.cwes })),
  },
  { key: 'pci_dss_401', name: 'PCI DSS v4.0.1', source: PCI_SOURCE, requirements: PCI_DSS_401 },
];

/**
 * The CWEs a finding is about: its rule's, or its class's for secrets and
 * dependencies. Empty = not mapped. Pure.
 */
export function cwesOfFinding(
  f: { ruleId: string | null; dimension: string },
  ruleCwes: Readonly<Record<string, readonly number[]>> = RULE_CWES,
): readonly number[] {
  if (f.ruleId && ruleCwes[f.ruleId]) return ruleCwes[f.ruleId]!;
  if (f.dimension === 'secrets') return [SECRET_CWE];
  if (f.dimension === 'dependency') return [DEPENDENCY_CWE];
  return [];
}

/**
 * Which scanner's successful run assesses a CWE: the dependency scanner for
 * component CWEs, the secrets scanner for hard-coded credentials, and the
 * security pack (semgrep) for any CWE one of its rules names. Null = nothing
 * the product ships checks it. Pure.
 */
export function scannersForCwe(cwe: number, ruleCwes = RULE_CWES): string[] {
  const out: string[] = [];
  if (cwe === DEPENDENCY_CWE) out.push('dependency_cve');
  if (cwe === SECRET_CWE) out.push('secrets');
  if (Object.values(ruleCwes).some((list) => list.includes(cwe))) out.push('semgrep');
  return out;
}

export interface MappedFinding {
  id: number;
  ruleId: string | null;
  dimension: string;
  /** 'open' (open or confirmed) or 'fixed' (resolved within the window). */
  state: 'open' | 'fixed';
}

export type RequirementStatus = 'open_findings' | 'no_open_findings' | 'not_assessed';

export interface RequirementRow {
  id: string;
  title: string;
  level?: 1 | 2 | 3;
  status: RequirementStatus;
  open: number[];
  fixed: number[];
  /** Why a requirement is not assessed, in words; null when it is. */
  notAssessedWhy: string | null;
  /** The scanners whose runs assessed it. */
  assessedBy: string[];
}

/**
 * Every requirement of a framework with its open and fixed findings, and
 * whether anything assessed it. A requirement is assessed when a CWE it lists
 * is checked by a scanner that completed a run over the repositories in
 * scope. One with no findings and nothing assessing it is NOT ASSESSED; one
 * with no findings that was assessed reads "no open findings", which is a
 * statement about this scan, not a pass. Pure.
 */
export function mapFramework(
  framework: Framework,
  findings: readonly MappedFinding[],
  ranScanners: ReadonlySet<string>,
  ruleCwes = RULE_CWES,
): RequirementRow[] {
  const byCwe = new Map<number, MappedFinding[]>();
  for (const f of findings) {
    for (const cwe of cwesOfFinding(f, ruleCwes)) {
      (byCwe.get(cwe) ?? byCwe.set(cwe, []).get(cwe)!).push(f);
    }
  }
  return framework.requirements.map((req) => {
    const hits = new Map<number, MappedFinding>();
    for (const cwe of req.cwes) for (const f of byCwe.get(cwe) ?? []) hits.set(f.id, f);
    const all = [...hits.values()].sort((a, b) => a.id - b.id);
    const open = all.filter((f) => f.state === 'open').map((f) => f.id);
    const fixed = all.filter((f) => f.state === 'fixed').map((f) => f.id);
    const checkers = new Set(req.cwes.flatMap((c) => scannersForCwe(c, ruleCwes)));
    const assessedBy = [...checkers].filter((s) => ranScanners.has(s)).sort();
    const notAssessedWhy =
      checkers.size === 0
        ? req.cwes.length === 0
          ? 'the framework lists no weakness class for it that a code scan can check'
          : 'no rule Repo Pulse ships checks the weakness classes it lists'
        : assessedBy.length === 0
          ? `the scanners that check it (${[...checkers].sort().join(', ')}) have not completed a run here`
          : null;
    // Findings decide "open" even when the run that raised them is older than
    // the window: an open finding is open.
    const status: RequirementStatus =
      open.length > 0 ? 'open_findings' : notAssessedWhy ? 'not_assessed' : 'no_open_findings';
    return {
      id: req.id,
      title: req.title,
      ...(req.level ? { level: req.level } : {}),
      status,
      open,
      fixed,
      notAssessedWhy: open.length > 0 ? null : notAssessedWhy,
      assessedBy,
    };
  });
}
