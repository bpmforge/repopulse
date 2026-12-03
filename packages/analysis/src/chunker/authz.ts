import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// W22-05: the missing-authorization review. The security checklist names the
// class; this adds what the code map knows about the chunk's files - each
// route and each auth guard the fact pack found, with its line - and asks the
// model to compare every handler with its neighbours' guards and ownership
// checks. Added to a security prompt only when a file in the chunk has a
// route, so code with no handlers pays nothing.

export const AUTHZ_CHECKLIST_VERSION = 'authz.v1';

/** One fact from the code map (code_index_facts), names and lines only. */
export interface RouteFact {
  kind: string;
  framework: string;
  detail: string;
  line: number;
}

export type RouteFacts = ReadonlyMap<string, readonly RouteFact[]>;

const CHECKLIST = join(dirname(fileURLToPath(import.meta.url)), '../../checklists/authz.v1.md');
let cached: string | undefined;

/** Most facts listed per file, so a routes file of hundreds cannot crowd out the code. */
export const AUTHZ_FACTS_PER_FILE = 40;

function factLine(f: RouteFact): string {
  const what = f.kind === 'route' ? `route ${f.detail}` : `auth guard ${f.detail}`;
  return `  - line ${f.line}: ${what} [${f.framework}]`;
}

/**
 * The authorization checklist and the routes and guards of `paths`, or '' when
 * none of them has a route. Pure apart from reading the checklist file once.
 */
export function authorizationAddendum(
  facts: RouteFacts | undefined,
  paths: readonly string[],
): string {
  if (!facts) return '';
  const withRoutes = paths.filter((p) => (facts.get(p) ?? []).some((f) => f.kind === 'route'));
  if (withRoutes.length === 0) return '';
  cached ??= readFileSync(CHECKLIST, 'utf8').trim();
  const listing = withRoutes.map((p) => {
    const mine = (facts.get(p) ?? []).filter((f) => f.kind === 'route' || f.kind === 'auth_guard');
    const shown = mine.slice(0, AUTHZ_FACTS_PER_FILE).map(factLine);
    const more =
      mine.length > shown.length ? [`  - ${mine.length - shown.length} more not listed`] : [];
    return [`- ${p}`, ...shown, ...more].join('\n');
  });
  return [cached, '', 'Routes and guards in these files (from the code map):', ...listing].join(
    '\n',
  );
}
