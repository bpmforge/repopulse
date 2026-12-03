import path from 'node:path';
import { transformSync } from 'esbuild';

// A patch that leaves the file unparseable is refused (W30-22).
//
// WHAT WENT WRONG WITHOUT IT. The verifier re-runs the rules over the patched
// file and calls the patch verified when the finding no longer fires. A rule
// engine that cannot parse a file does not fire on it: Opengrep logs a parse
// error and moves on, with no finding. So a patch that broke the file's syntax
// "cleared" its finding, and every other finding in the file with it (shown in
// parse-check.test.ts against judgePatch, before this check existed).
//
// THE CHECK. Before the rules run, the patched file is parsed by a real
// parser for its language. A file that parsed before the patch and does not
// after is refused with the parser's own message. A language with no parser
// here is recorded as "parse not checked" on the patch record, never as
// parsed.
//
// Parsers: esbuild (already the runtime's TypeScript loader, via tsx) for
// JavaScript and TypeScript in all their file forms, and JSON.parse for JSON.

export type ParseCheck =
  | { status: 'parsed'; language: string }
  | { status: 'broken'; language: string; reason: string }
  | { status: 'not_checked'; language: string | null; reason: string };

type Loader = 'js' | 'jsx' | 'ts' | 'tsx';

const LOADERS: Record<string, { loader: Loader; language: string }> = {
  '.js': { loader: 'jsx', language: 'JavaScript' },
  '.mjs': { loader: 'js', language: 'JavaScript' },
  '.cjs': { loader: 'js', language: 'JavaScript' },
  '.jsx': { loader: 'jsx', language: 'JavaScript' },
  '.ts': { loader: 'ts', language: 'TypeScript' },
  '.mts': { loader: 'ts', language: 'TypeScript' },
  '.cts': { loader: 'ts', language: 'TypeScript' },
  '.tsx': { loader: 'tsx', language: 'TypeScript' },
};

/** The first parse error in `source`, or null when it parses. Throws for no parser. */
function parseError(file: string, source: string): { language: string; error: string | null } {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.json') {
    try {
      JSON.parse(source);
      return { language: 'JSON', error: null };
    } catch (err) {
      return { language: 'JSON', error: err instanceof Error ? err.message : String(err) };
    }
  }
  const spec = LOADERS[ext];
  if (!spec) throw new NoParser(ext);
  try {
    transformSync(source, { loader: spec.loader, sourcefile: file, logLevel: 'silent' });
    return { language: spec.language, error: null };
  } catch (err) {
    const first = (err as { errors?: { text: string; location?: { line: number } | null }[] })
      .errors?.[0];
    const where = first?.location ? ` (line ${first.location.line})` : '';
    return {
      language: spec.language,
      error: first ? `${first.text}${where}` : err instanceof Error ? err.message : String(err),
    };
  }
}

class NoParser extends Error {
  constructor(readonly ext: string) {
    super(`no parser for ${ext || 'files without an extension'}`);
  }
}

/** True when this file's language has a parser here. */
export function canParse(file: string): boolean {
  const ext = path.extname(file).toLowerCase();
  return ext === '.json' || ext in LOADERS;
}

/**
 * Checks the patched file parses. `broken` only when the original parsed and
 * the patched file does not: a file that was already unparseable before the
 * patch says nothing about the patch.
 */
export function checkPatchParses(args: {
  file: string;
  before: string;
  after: string;
}): ParseCheck {
  let after: { language: string; error: string | null };
  try {
    after = parseError(args.file, args.after);
  } catch (err) {
    return {
      status: 'not_checked',
      language: null,
      reason: `Parse not checked: ${err instanceof Error ? err.message : String(err)}.`,
    };
  }
  if (after.error === null) return { status: 'parsed', language: after.language };
  const before = parseError(args.file, args.before);
  if (before.error !== null) {
    return {
      status: 'not_checked',
      language: after.language,
      reason: `Parse not checked: the original ${after.language} file does not parse either (${before.error}).`,
    };
  }
  return {
    status: 'broken',
    language: after.language,
    reason: `The patched file is no longer valid ${after.language}: ${after.error}. A rule engine skips a file it cannot parse, so the finding would only seem to clear.`,
  };
}
