import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readRulepack, runSemgrepScan, SEMGREP_RULEPACK_DIR } from './scanner.js';

// AI applications and agent configuration (W30-07): the pack in
// rulepacks/semgrep/bpm-baseline.ai-apps.v1.yaml.
//
// The fixtures carry their expectations inline: a `ruleid: <id>` marker names
// the rule that must fire on the NEXT line. In code it is a comment; in
// Markdown an HTML comment; in JSON a `_comment` value, so the files stay
// valid for the tools that read them.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK_FILE = 'bpm-baseline.ai-apps.v1.yaml';
const PACK = path.join(SEMGREP_RULEPACK_DIR, PACK_FILE);
const FIXTURES = path.resolve(HERE, '../../../fixtures/ai-apps');
const SUITE = path.resolve(HERE, '../../../fixtures/benchmark/rule-fixtures/suite.json');

const text = readFileSync(PACK, 'utf8');
const ids = [...text.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gm)].map((m) => m[1]!);

const RULES = [
  'bpm-ai-untrusted-system-prompt',
  'bpm-ai-untrusted-system-prompt-py',
  'bpm-ai-agent-permissions-bypassed',
  'bpm-ai-agent-permissions-bypassed-py',
  'bpm-ai-agent-settings-bypass',
  'bpm-ai-agent-file-override',
  'bpm-ai-agent-file-conceal',
  'bpm-ai-agent-file-remote-exec',
  'bpm-ai-agent-file-exfil',
  'bpm-ai-agent-file-hidden-unicode',
  'bpm-ai-mcp-tool-poisoning',
  'bpm-ai-mcp-tool-poisoning-py',
];

describe('the AI-apps pack is ours and shadowed', () => {
  it('names every rule in our namespace, with a provenance line each', () => {
    expect([...ids].sort()).toEqual([...RULES].sort());
    expect((text.match(/provenance: written for RepoPulse/g) ?? []).length).toBe(ids.length);
    for (const marker of ['javascript.lang.', 'python.lang.', 'semgrep.dev', 'r2c']) {
      expect(text, marker).not.toContain(marker);
    }
  });

  it('ships every rule as a shadow-mode candidate', () => {
    expect((text.match(/^\s+lifecycle: candidate$/gm) ?? []).length).toBe(ids.length);
  });

  it('reads agent files only by name, never every Markdown file', () => {
    // The phrases these rules look for are ordinary English in any other doc
    // (this repository's own design notes quote them).
    const generic = text.split(/^\s+-\s+id:/m).filter((r) => /languages: \[generic\]/.test(r));
    expect(generic.length).toBe(6);
    for (const rule of generic) {
      expect(rule).toMatch(/paths:\n\s+include:/);
      expect(rule).not.toMatch(/'\*\.md'|'\*\*\/\*\.md'/);
    }
  });

  it('leaves model output reaching a shell, query or path to the companion pack', () => {
    // The ticket's second criterion is met by W18-09's taint pack; this pack
    // must not duplicate it, and that pack must still be in the directory.
    const pack = readRulepack();
    expect(pack.files).toContain('bpm-baseline.llm-output.v1.yaml');
    expect(pack.ruleIds).toEqual(
      expect.arrayContaining([
        'bpm-llm-output-exec',
        'bpm-llm-output-injection',
        'bpm-llm-output-exec-py',
        'bpm-llm-output-injection-py',
      ]),
    );
  });

  it('is picked up by the SAST scanner, which reads the directory', () => {
    const pack = readRulepack();
    expect(pack.files).toContain(PACK_FILE);
    expect(pack.ruleIds).toEqual(expect.arrayContaining(RULES));
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

/** The `ruleid:` announcements in a fixture tree, as `id:file:line`. */
function announced(dir: string): string[] {
  const out: string[] = [];
  for (const file of walk(dir)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        const match = /ruleid:\s*(bpm-[\w-]+)/.exec(line);
        if (match) out.push(`${match[1]}:${path.relative(dir, file)}:${index + 2}`);
      });
  }
  return out.sort();
}

describe('the fixtures announce every rule', () => {
  it('every rule has a trigger, and the clean tree announces nothing', () => {
    const named = new Set(announced(path.join(FIXTURES, 'triggering')).map((a) => a.split(':')[0]));
    expect([...named].sort()).toEqual([...RULES].sort());
    expect(announced(path.join(FIXTURES, 'clean'))).toEqual([]);
  });

  it('labels every announcement in the benchmark, and a near-miss for most rules', () => {
    // The benchmark (W18-17) is where precision and recall are published; an
    // announced trigger with no label would be scored as a false positive.
    const suite = JSON.parse(readFileSync(SUITE, 'utf8')) as {
      trees: { id: string; dotfiles?: boolean }[];
      labels: {
        tree: string;
        file: string;
        lines: [number, number];
        rule: string;
        expect: string;
      }[];
    };
    const trees = suite.trees.filter((t) => t.id.startsWith('ai-apps/'));
    expect(trees.map((t) => t.dotfiles)).toEqual([true, true]);
    const labelled = suite.labels
      .filter((l) => l.tree === 'ai-apps/triggering' && l.expect === 'finding')
      .map((l) => `${l.rule}:${l.file}:${l.lines[0]}`)
      .sort();
    expect(labelled).toEqual(announced(path.join(FIXTURES, 'triggering')));
    const nearMiss = new Set(
      suite.labels
        .filter((l) => l.tree === 'ai-apps/clean' && l.expect === 'none')
        .map((l) => l.rule),
    );
    expect(nearMiss.size).toBeGreaterThanOrEqual(9);
  });
});

// ---- The rules, run by the real engine, in the sandbox ----------------------
//
// Through runSemgrepScan and the scan image, like every other pack's golden
// test. Without the image these skip; the W30-07 ticket note records the same
// golden sets run with a host semgrep 1.187.0 at authoring time, and the
// benchmark (rule-fixtures suite) runs them with whichever engine is installed.

const scanImage = (() => {
  try {
    return execFileSync('podman', ['images', '--format', '{{.Repository}}:{{.Tag}}'], {
      stdio: 'pipe',
    })
      .toString()
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s.startsWith('localhost/repopulse/scan:'));
  } catch {
    return undefined;
  }
})();

const describeIfScanImage = scanImage ? describe : describe.skip;

async function runPack(target: string): Promise<{ findings: string[]; errors: string[] }> {
  const own = new Set(ids);
  const result = await runSemgrepScan({
    targetDir: target,
    budget: { wallClockMs: 180_000, forgeCalls: 0, llmTokens: 0, memoryMb: 2048 },
    ...(scanImage ? { image: scanImage } : {}),
  });
  if (result.status !== 'succeeded') throw new Error(result.error ?? result.status);
  return {
    findings: result.findings
      .filter((f) => own.has(f.ruleId))
      .map((f) => `${f.ruleId}:${f.file}:${f.lineStart}`)
      .sort(),
    errors: result.toolErrors,
  };
}

describeIfScanImage('AI-apps golden sets (W30-07)', () => {
  it('fires exactly where the triggering fixtures say', async () => {
    const triggering = path.join(FIXTURES, 'triggering');
    const result = await runPack(triggering);
    expect(result.errors).toEqual([]);
    expect(result.findings).toEqual(announced(triggering));
  }, 300_000);

  it('stays silent on the clean near-misses', async () => {
    const result = await runPack(path.join(FIXTURES, 'clean'));
    expect(result.errors).toEqual([]);
    expect(result.findings).toEqual([]);
  }, 300_000);
});
