import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchGateway, benchModelFlags, flag } from '../benchmark/bench-gateway.js';
import { cacheDir, CORPUS_DIR, loadSuite } from '../benchmark/corpus.js';
import { findYamlTool } from '../benchmark/engines.js';
import { FIX_PAIRS_DIR, loadFixPairs } from '../benchmark/fixer.js';
import { languageOf } from '../benchmark/stages.js';
import {
  appendToLabPack,
  FIX_DRAFT_PROMPT_VERSION,
  renderDraftBatch,
  runFixDraftBatch,
  type FixPairInput,
} from './fix-draft.js';
import { RULEPACKS_DIR } from './shipped-ids.js';

// Rule Lab draft batch (W30-28).
//
//   pnpm --filter @repopulse/security rule-lab:draft --cli haiku [--write]
//       the real-CVE pairs in fixtures/benchmark/fix-pairs (prepared by
//       bench:prepare-fix-pairs); --write appends kept rules to the Lab pack
//   pnpm --filter @repopulse/security rule-lab:draft --cli haiku --changes
//       the change suite's SAST pairs instead: a dry run of the machinery on our
//       own before/after files (never written: those weaknesses already have rules)
//   ... [--base-url <url> --model <id>] [--max-pairs N] [--yaml-bin P] [--out DIR]
//
// Cloud models only. Needs opengrep (or semgrep) on PATH: it decides whether a
// draft is kept. The batch report goes to <out>/rule-lab-draft.md (default
// docs/benchmarks); every model call is audited first (NFR-9).

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** A shipped rule's CWE number, read off its pack metadata. */
function ruleCwe(ruleId: string): number | null {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? walk(path.join(dir, e.name))
        : /\.ya?ml$/.test(e.name)
          ? [path.join(dir, e.name)]
          : [],
    );
  for (const file of walk(RULEPACKS_DIR)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    const at = lines.findIndex((l) =>
      new RegExp(`^\\s*-\\s+id:\\s*["']?${ruleId}["']?\\s*$`).test(l),
    );
    if (at < 0) continue;
    for (const l of lines.slice(at + 1)) {
      if (/^\s*-\s+id:/.test(l)) break;
      const m = /cwe:\s*["']?CWE-(\d+)/.exec(l);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

function changesPairs(): (FixPairInput & { id: string })[] {
  const suite = loadSuite(path.join(CORPUS_DIR, 'changes'));
  const out: (FixPairInput & { id: string })[] = [];
  for (const l of suite.labels) {
    if (l.dimension !== 'sast' || !l.rule || !l.tree.endsWith('/after')) continue;
    const cwe = ruleCwe(l.rule);
    const after = suite.trees.find((t) => t.id === l.tree);
    const before = suite.trees.find((t) => t.id === l.tree.replace(/after$/, 'before'));
    if (!cwe || !after || !before) continue;
    out.push({
      id: l.id,
      advisory: `change-suite:${l.id}`,
      cwe,
      language: languageOf(l.file),
      repository: 'bpmforge/repopulse (change suite, authored)',
      fixedCommit: 'in-repo',
      file: l.file,
      vulnerable: readFileSync(path.join(after.dir, l.file), 'utf8'),
      fixed: readFileSync(path.join(before.dir, l.file), 'utf8'),
    });
  }
  return out;
}

function cvePairs(): (FixPairInput & { id: string })[] {
  const out: (FixPairInput & { id: string })[] = [];
  for (const p of loadFixPairs()) {
    const side = (s: string) => path.join(cacheDir(FIX_PAIRS_DIR), p.id, s, p.file);
    try {
      out.push({
        id: p.id,
        advisory: p.advisory,
        cwe: p.cwe,
        language: p.language,
        repository: p.source.repository,
        fixedCommit: p.source.fixed_commit,
        file: p.file,
        vulnerable: readFileSync(side('vulnerable'), 'utf8'),
        fixed: readFileSync(side('fixed'), 'utf8'),
      });
    } catch {
      console.error(`${p.id}: not prepared (run bench:prepare-fix-pairs); skipped`);
    }
  }
  return out;
}

async function main(argv: string[]): Promise<number> {
  const out = path.resolve(flag(argv, 'out') ?? path.join(REPO_ROOT, 'docs/benchmarks'));
  const flags = benchModelFlags(argv, out);
  if (!flags.cli && !(flags.baseUrl && flags.model)) {
    console.error(
      'usage: rule-lab:draft (--cli <model> | --base-url <url> --model <id>) [--changes] [--write] [--max-pairs N] [--yaml-bin P] [--out DIR]',
    );
    return 2;
  }
  const tool = findYamlTool(flag(argv, 'yaml-bin'));
  if (!tool) {
    console.error('rule-lab:draft needs opengrep or semgrep on PATH (or --yaml-bin).');
    return 2;
  }
  const changes = argv.includes('--changes');
  const write = argv.includes('--write') && !changes;
  const pairs = (changes ? changesPairs() : cvePairs()).slice(
    0,
    Number(flag(argv, 'max-pairs') ?? Infinity),
  );
  if (pairs.length === 0) {
    console.error(
      changes
        ? 'no change-suite pairs found'
        : 'no prepared fix pairs (fix-pairs/pairs.json is empty or not prepared)',
    );
    return 1;
  }
  const { gateway, label } = benchGateway(flags);
  console.error(
    `drafting from ${pairs.length} pairs with ${label}; ${tool.name} ${tool.version}; egress audit -> ${flags.egressLog}`,
  );
  const result = await runFixDraftBatch(pairs, {
    tool,
    drafter: {
      model: label,
      async draft(prompt) {
        const c = await gateway.complete(prompt, {
          tier: 'T2',
          maxTokens: 8_000,
          temperature: 0,
          expectJson: true,
          meta: {
            repoId: '0',
            prNumber: 0,
            dimension: 'security',
            checklistVersion: FIX_DRAFT_PROMPT_VERSION,
            role: 'security',
            initiator: 'rule-lab-draft',
          },
        });
        return c.text;
      },
    },
  });
  const written = write ? appendToLabPack(result.kept) : 0;
  const md = renderDraftBatch(result, { written: written > 0 });
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, changes ? 'rule-lab-draft-changes.md' : 'rule-lab-draft.md'), md);
  console.log(md);
  try {
    console.error(
      `at ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim()}`,
    );
  } catch {
    /* not a checkout: the report stands without it */
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
