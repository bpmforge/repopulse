import { normalizePackageName, REGISTRY_NAME, type SlopEcosystem } from '../slopsquat/names.js';
import { loadPopular, type PopularLists } from '../slopsquat/popular.js';
import {
  loadPackageIndex,
  packageIndexDir,
  type PackageIndex,
} from '../slopsquat/registry-index.js';
import { nearMiss } from '../slopsquat/similarity.js';
import { LOW_DOWNLOADS, YOUNG_DAYS } from '../slopsquat/detect.js';
import { loadMaliciousIndex, matchMalicious, type IndexLoad } from './malicious.js';
import { runGrypeOnSbom, type GrypeOnSbomResult } from './tools.js';

// package_check (W30-04): is this package real, safe and current?
//
// A coding agent asks before it adds a dependency. Every answer comes from the
// databases deploy/scan-db-sync.sh already synced HOST-SIDE: the package-name
// index and popular lists (slopsquat), the OpenSSF malicious-package index, and
// the grype vulnerability database (which carries CISA KEV and EPSS). Nothing
// is fetched at request time: grype runs in the sandbox with --network=none on
// a one-component SBOM, exactly as a stored-SBOM rematch does.
//
// Each check that could not run is named in `not_checked`, and the answer is
// then `incomplete`. An ecosystem the scanners cannot read is `unsupported`.
// Neither is ever reported as clean.

export const PACKAGE_CHECK_ECOSYSTEMS = [
  'npm',
  'pypi',
  'go',
  'cargo',
  'rubygems',
  'maven',
] as const;

const ALIASES: Record<string, SlopEcosystem> = {
  npm: 'npm',
  pypi: 'pypi',
  python: 'pypi',
  pip: 'pypi',
  go: 'go',
  golang: 'go',
  cargo: 'cargo',
  'crates.io': 'cargo',
  rust: 'cargo',
  rubygems: 'rubygems',
  gem: 'rubygems',
  ruby: 'rubygems',
  maven: 'maven',
};

/** OSV ecosystem names, as the malicious-package index keys them. */
const OSV_ECOSYSTEM: Record<SlopEcosystem, string> = {
  npm: 'npm',
  pypi: 'PyPI',
  go: 'Go',
  cargo: 'crates.io',
  rubygems: 'RubyGems',
  maven: 'Maven',
};

/** No whitespace or control characters, and the npm length limit. */
const validName = (n: string) =>
  n.length > 0 &&
  n.length <= 214 &&
  !/\s/.test(n) &&
  [...n].every((ch) => ch.charCodeAt(0) >= 0x20);
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._+~:-]{0,99}$/;

export function packageCheckEcosystem(raw: string): SlopEcosystem | null {
  return ALIASES[raw.trim().toLowerCase()] ?? null;
}

/** The package URL grype matches on. Maven names are "group:artifact". */
export function packagePurl(eco: SlopEcosystem, name: string, version: string): string | null {
  const enc = (s: string) => encodeURIComponent(s);
  const v = `@${enc(version)}`;
  switch (eco) {
    case 'npm':
      return name.startsWith('@')
        ? name.split('/').length === 2
          ? `pkg:npm/${enc(name.split('/')[0]!)}/${enc(name.split('/')[1]!)}${v}`
          : null
        : `pkg:npm/${enc(name)}${v}`;
    case 'pypi':
      return `pkg:pypi/${enc(normalizePackageName('pypi', name))}${v}`;
    case 'go':
      return `pkg:golang/${name.split('/').map(enc).join('/')}${v}`;
    case 'cargo':
      return `pkg:cargo/${enc(name)}${v}`;
    case 'rubygems':
      return `pkg:gem/${enc(name)}${v}`;
    case 'maven': {
      const [group, artifact, extra] = name.split(':');
      if (!group || !artifact || extra !== undefined) return null;
      return `pkg:maven/${enc(group)}/${enc(artifact)}${v}`;
    }
  }
}

export interface PackageVulnerability {
  id: string;
  cve: string | null;
  severity: number;
  severity_label: string;
  /** CISA Known Exploited Vulnerabilities: exploitation has been reported. */
  kev: boolean;
  /** 0-1 exploit prediction, or null when the database has none. */
  epss: number | null;
  fix_versions: string[];
}

export interface PackageCheckResult {
  ecosystem: string;
  name: string;
  version: string | null;
  status: 'complete' | 'incomplete' | 'unsupported';
  /** Whether the registry lists the name; 'not_checked' when it could not be told. */
  exists: 'yes' | 'no' | 'not_checked';
  registry: string | null;
  /** The popular package this name imitates, when it looks like one. */
  look_alike: { of: string; pattern: string; distance: number } | null;
  /** Registry metadata, where the index carries it (crates.io, Go). */
  first_published: string | null;
  downloads: number | null;
  young: boolean;
  low_downloads: boolean;
  /** OpenSSF malicious-package advisories; null when not checked. */
  malicious: { id: string; summary: string }[] | null;
  /** Known vulnerabilities at this version; null when not checked. */
  vulnerabilities: PackageVulnerability[] | null;
  not_checked: { check: 'exists' | 'malicious' | 'vulnerabilities'; reason: string }[];
  /** One plain sentence per concern, most serious first. Empty when there is none. */
  concerns: string[];
}

export interface PackageCheckArgs {
  ecosystem: string;
  name: string;
  version?: string;
  /** Test seams; production reads the synced directories and runs grype. */
  index?: PackageIndex;
  popular?: PopularLists;
  malicious?: IndexLoad;
  grype?: (document: Record<string, unknown>) => Promise<GrypeOnSbomResult>;
  image?: string;
  now?: Date;
}

const DAY_MS = 86_400_000;
const GRYPE_WALL_CLOCK_MS = 90_000;

export async function packageCheck(args: PackageCheckArgs): Promise<PackageCheckResult> {
  const name = args.name.trim();
  const version = args.version?.trim() || null;
  const eco = packageCheckEcosystem(args.ecosystem);
  const blank: PackageCheckResult = {
    ecosystem: eco ?? args.ecosystem,
    name,
    version,
    status: 'unsupported',
    exists: 'not_checked',
    registry: eco ? REGISTRY_NAME[eco] : null,
    look_alike: null,
    first_published: null,
    downloads: null,
    young: false,
    low_downloads: false,
    malicious: null,
    vulnerabilities: null,
    not_checked: [],
    concerns: [],
  };
  if (!eco) {
    const reason = `Repo Pulse cannot check ${args.ecosystem} packages; it reads ${PACKAGE_CHECK_ECOSYSTEMS.join(', ')}.`;
    return {
      ...blank,
      not_checked: (['exists', 'malicious', 'vulnerabilities'] as const).map((check) => ({
        check,
        reason,
      })),
    };
  }
  if (!validName(name)) throw new PackageCheckInputError('That is not a package name.');
  if (version !== null && !VERSION_RE.test(version)) {
    throw new PackageCheckInputError('That is not a version.');
  }
  const out: PackageCheckResult = { ...blank, status: 'complete' };
  const normalized = normalizePackageName(eco, name);
  const now = args.now ?? new Date();

  // 1. Is it real, and does it look like a popular package?
  const popular = (args.popular ?? loadPopular(packageIndexDir()))[eco];
  const index = args.index ?? loadPackageIndex();
  const isPopular = popular.rank.has(normalized);
  const list = index.ecosystems[eco];
  if (isPopular) out.exists = 'yes';
  else if (list) out.exists = list.has(normalized) ? 'yes' : 'no';
  else {
    out.not_checked.push({
      check: 'exists',
      reason: index.missing[eco] ?? `the package-name index has no ${eco} list`,
    });
  }
  const near = isPopular ? null : nearMiss(eco, name, popular);
  if (near) out.look_alike = { of: near.target, pattern: near.pattern, distance: near.distance };
  const meta = list && out.exists === 'yes' ? list.meta(normalized) : null;
  if (meta) {
    out.first_published = meta.created;
    out.downloads = meta.downloads;
    out.young =
      meta.created !== null && now.getTime() - Date.parse(meta.created) < YOUNG_DAYS * DAY_MS;
    out.low_downloads = meta.downloads !== null && meta.downloads < LOW_DOWNLOADS;
  }

  // 2. Is it known malware?
  const mal = args.malicious ?? loadMaliciousIndex();
  if (mal.ok) {
    out.malicious = matchMalicious(
      [{ ecosystem: OSV_ECOSYSTEM[eco], name, version, purl: '', file: null }],
      mal.index,
    ).map((h) => ({ id: h.advisory.id, summary: h.advisory.summary }));
  } else {
    out.not_checked.push({ check: 'malicious', reason: mal.reason });
  }

  // 3. Known vulnerabilities at this version, with KEV and EPSS.
  const purl = version !== null ? packagePurl(eco, name, version) : null;
  if (version === null) {
    out.not_checked.push({
      check: 'vulnerabilities',
      reason: 'No version was given, so known vulnerabilities were not looked up.',
    });
  } else if (purl === null) {
    out.not_checked.push({
      check: 'vulnerabilities',
      reason:
        eco === 'maven'
          ? 'A Maven package is named "group:artifact".'
          : 'A scoped npm package is named "@scope/name".',
    });
  } else {
    const document = {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      version: 1,
      components: [{ type: 'library', name, version, purl }],
    };
    const grype =
      args.grype ??
      ((doc: Record<string, unknown>) =>
        runGrypeOnSbom({
          document: doc,
          image: args.image ?? process.env.SCAN_IMAGE ?? 'localhost/repopulse/scan:dev',
          budget: { wallClockMs: GRYPE_WALL_CLOCK_MS },
        }));
    let result: GrypeOnSbomResult;
    try {
      result = await grype(document);
    } catch (err) {
      result = {
        status: 'failed',
        matches: [],
        matchFunnel: null,
        toolVersions: {},
        error: err instanceof Error ? err.message : String(err),
      };
    }
    if (result.status === 'succeeded') {
      out.vulnerabilities = result.matches
        .map((m) => ({
          id: m.vulnerabilityId,
          cve: m.cveId,
          severity: m.severity,
          severity_label: m.severityLabel,
          kev: m.kev,
          epss: m.epss,
          fix_versions: m.fixVersions,
        }))
        .sort(
          (a, b) =>
            Number(b.kev) - Number(a.kev) ||
            b.severity - a.severity ||
            (b.epss ?? -1) - (a.epss ?? -1),
        );
    } else {
      out.not_checked.push({
        check: 'vulnerabilities',
        reason: `The vulnerability database could not be read: ${result.error ?? 'grype failed'}.`,
      });
    }
  }

  if (out.not_checked.length > 0) out.status = 'incomplete';
  out.concerns = concernsOf(out);
  return out;
}

function concernsOf(r: PackageCheckResult): string[] {
  const c: string[] = [];
  for (const m of r.malicious ?? []) {
    c.push(`Known malicious (${m.id}): installing it is the compromise. ${m.summary}`.trim());
  }
  if (r.exists === 'no') {
    c.push(
      `${r.registry} does not list "${r.name}". A name nobody published can be registered by anyone; check the spelling${r.look_alike ? `, perhaps "${r.look_alike.of}"` : ''}.`,
    );
  } else if (r.look_alike) {
    c.push(
      `The name looks like the popular "${r.look_alike.of}" (${r.look_alike.pattern}); make sure it is the one you meant.`,
    );
  }
  const kev = (r.vulnerabilities ?? []).filter((v) => v.kev);
  if (kev.length > 0) {
    c.push(
      `${kev.length} known vulnerabilit${kev.length === 1 ? 'y is' : 'ies are'} being exploited (CISA KEV): ${kev.map((v) => v.cve ?? v.id).join(', ')}.`,
    );
  }
  const other = (r.vulnerabilities ?? []).filter((v) => !v.kev);
  if (other.length > 0) {
    const fixes = [...new Set((r.vulnerabilities ?? []).flatMap((v) => v.fix_versions))];
    c.push(
      `${other.length} other known vulnerabilit${other.length === 1 ? 'y' : 'ies'} at ${r.version}${fixes.length > 0 ? `; fixed in ${fixes.slice(0, 3).join(', ')}` : ''}.`,
    );
  }
  if (r.young) c.push(`First published under ${YOUNG_DAYS} days ago (${r.first_published}).`);
  if (r.low_downloads) c.push(`Fewer than ${LOW_DOWNLOADS} downloads so far.`);
  return c;
}

export class PackageCheckInputError extends Error {}
