import { describe, expect, it } from 'vitest';
import { buildCombinedPrompt } from '../specialists/combined.js';
import { specialistById } from '../specialists/registry.js';
import {
  LANGUAGE_CHECKLISTS,
  languageAddenda,
  languageChecklistsFor,
} from './language-checklists.js';
import { buildChunkPrompt } from './prompt.js';

// W22-04: the security review adds a language's checklist only when the chunk
// holds a file in that language.

const chunk = (paths: string[]) => ({
  paths,
  text: paths.map((p) => `--- ${p}\n+x`).join('\n'),
  promptTokens: 3,
  projectedOutputTokens: 800,
});

describe('language checklists (W22-04)', () => {
  it('picks each checklist by the file extensions, in a fixed order', () => {
    expect(languageChecklistsFor(['src/a.go', 'web/app.ts'])).toEqual([]);
    expect(languageChecklistsFor(['Ffi.RS', 'lib/x.cpp']).map((c) => c.id)).toEqual([
      'c_cpp_memory',
      'rust_unsafe',
    ]);
    expect(languageChecklistsFor(['App/Store.swift']).map((c) => c.id)).toEqual([
      'mobile_swift_kotlin',
    ]);
    expect(languageChecklistsFor(['src/main/java/A.java']).map((c) => c.id)).toEqual(['java_web']);
  });

  it('every checklist file loads, with a heading', () => {
    for (const c of LANGUAGE_CHECKLISTS) {
      const text = languageAddenda([`x${c.extensions[0]}`]);
      expect(text, c.id).toMatch(/^Also check these/);
      expect(text, c.id).toMatch(/\n### /);
    }
    expect(languageAddenda(['a.py'])).toBe('');
  });

  it('a security chunk prompt gets the addendum before the answer format; other areas never do', () => {
    const sec = buildChunkPrompt({
      dimension: 'security',
      chunk: chunk(['src/ffi.rs']),
      prTitle: 't',
      prBody: null,
    }).text;
    expect(sec).toContain('### Rust: unsafe and FFI');
    expect(sec.indexOf('### Rust')).toBeLessThan(sec.indexOf('Respond ONLY'));
    const perf = buildChunkPrompt({
      dimension: 'performance',
      chunk: chunk(['src/ffi.rs']),
      prTitle: 't',
      prBody: null,
    }).text;
    expect(perf).not.toContain('### Rust');
    const goSec = buildChunkPrompt({
      dimension: 'security',
      chunk: chunk(['main.go']),
      prTitle: 't',
      prBody: null,
    }).text;
    expect(goSec).not.toContain('Also check these');
  });

  it('the combined prompt adds it for the files security covers, and only when security is asked', () => {
    const both = [specialistById('security'), specialistById('code_health')];
    const text = buildCombinedPrompt({
      specialists: both,
      chunk: chunk(['A.java', 'b.c']),
      title: 'Hunt',
      scope: new Map([['security', ['A.java']]]),
    }).text;
    expect(text).toContain('## Checklist: security, by language');
    expect(text).toContain('### Java: web applications');
    expect(text).not.toContain('### C and C++');
    expect(text.indexOf('by language')).toBeLessThan(text.indexOf('Respond ONLY'));
    const noSec = buildCombinedPrompt({
      specialists: [specialistById('code_health')],
      chunk: chunk(['A.java']),
      title: 'Hunt',
    }).text;
    expect(noSec).not.toContain('by language');
  });
});
