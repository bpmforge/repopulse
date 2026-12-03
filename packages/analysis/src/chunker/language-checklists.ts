import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// W22-04: per-language checklists for the security review. The security
// checklist names the classes every language shares (injection, missing
// authorization, secrets...); these name the ones a language adds: memory
// safety in C and C++, unsafe and FFI in Rust, WebView bridges and device
// storage in Swift and Kotlin apps, XXE and deserialization in Java web code.
// One is added to a security prompt only when the chunk holds a file of its
// language, so a Go chunk pays nothing for them. Each is a versioned file like
// the main checklists; the version travels in LANGUAGE_CHECKLIST_VERSION.

export const LANGUAGE_CHECKLIST_VERSION = 'lang.v1';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../checklists/lang');

export interface LanguageChecklist {
  id: string;
  /** Lower-case extensions (with the dot) the checklist covers. */
  extensions: readonly string[];
}

export const LANGUAGE_CHECKLISTS: readonly LanguageChecklist[] = [
  {
    id: 'c_cpp_memory',
    extensions: ['.c', '.h', '.cc', '.cpp', '.cxx', '.hh', '.hpp', '.hxx', '.m', '.mm'],
  },
  { id: 'rust_unsafe', extensions: ['.rs'] },
  { id: 'mobile_swift_kotlin', extensions: ['.swift', '.kt', '.kts'] },
  { id: 'java_web', extensions: ['.java', '.jsp'] },
];

const cache = new Map<string, string>();

function load(id: string): string {
  let text = cache.get(id);
  if (text === undefined) {
    text = readFileSync(join(DIR, `${id}.v1.md`), 'utf8').trim();
    cache.set(id, text);
  }
  return text;
}

function extensionOf(path: string): string | null {
  const base = path.split('/').pop() ?? path;
  return /\.[^.]+$/.exec(base)?.[0]?.toLowerCase() ?? null;
}

/** The language checklists that cover at least one of `paths`, in a fixed order. */
export function languageChecklistsFor(paths: readonly string[]): LanguageChecklist[] {
  const exts = new Set(paths.map(extensionOf).filter((e): e is string => e !== null));
  return LANGUAGE_CHECKLISTS.filter((c) => c.extensions.some((e) => exts.has(e)));
}

/** The text to add after the security checklist for these files ('' = none applies). */
export function languageAddenda(paths: readonly string[]): string {
  const found = languageChecklistsFor(paths);
  if (found.length === 0) return '';
  return [
    'Also check these, for the files in their language:',
    '',
    ...found.map((c) => load(c.id)),
  ].join('\n\n');
}
