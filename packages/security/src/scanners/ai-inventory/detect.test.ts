import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inventoryFiles, inventoryWantsText } from './detect.js';
import { inventoryDir } from './run.js';

// The AI inventory (W30-05): each kind found with its file and line; vendored
// code skipped; "none found" and "not checked" kept apart.

const f = (p: string, text: string | null) => ({ path: p, text });
const pick = (inv: ReturnType<typeof inventoryFiles>, kind: string) =>
  inv.entries.filter((e) => e.kind === kind).map((e) => [e.name, e.detail, e.file, e.line]);

describe('inventoryFiles', () => {
  it('lists SDKs from npm, PyPI and Go manifests with the declared version and line', () => {
    const inv = inventoryFiles([
      f(
        'package.json',
        JSON.stringify(
          {
            dependencies: { react: '^18', openai: '^4.20.0', '@langchain/core': '0.3.1' },
            devDependencies: { '@modelcontextprotocol/sdk': '1.32.2' },
          },
          null,
          2,
        ),
      ),
      f(
        'svc/requirements.txt',
        'flask==3.0\nAnthropic[bedrock]>=0.40  # client\nllama_index-core==0.11\n',
      ),
      f(
        'pyproject.toml',
        '[project]\ndependencies = [\n  "litellm>=1.50",\n  "httpx",\n]\n[tool.poetry.dependencies]\ntransformers = "^4.45"\n',
      ),
      f(
        'go.mod',
        'module x\n\nrequire (\n\tgithub.com/sashabaranov/go-openai v1.36.0\n\tgithub.com/gin-gonic/gin v1.9.0\n)\n',
      ),
    ]);
    expect(pick(inv, 'sdk')).toEqual([
      ['openai', '^4.20.0', 'package.json', 4],
      ['@langchain/core', '0.3.1', 'package.json', 5],
      ['@modelcontextprotocol/sdk', '1.32.2', 'package.json', 8],
      ['anthropic', '>=0.40', 'svc/requirements.txt', 2],
      ['llama-index-core', '==0.11', 'svc/requirements.txt', 3],
      ['litellm', '>=1.50', 'pyproject.toml', 3],
      ['transformers', '^4.45', 'pyproject.toml', 7],
      ['github.com/sashabaranov/go-openai', 'v1.36.0', 'go.mod', 4],
    ]);
  });

  it('finds model names in string literals only, with the provider', () => {
    const inv = inventoryFiles([
      f(
        'src/ai.ts',
        [
          "const model = 'claude-sonnet-4-5';",
          'const fallback = "gpt-4o-mini";',
          '// gpt-4o in a comment is not a model the code uses',
          "const g = 'gemini-2.5-pro';",
          "const notAModel = 'claude';",
        ].join('\n'),
      ),
      f('config/models.yaml', 'judge: "mistral-large-latest"\n'),
      f('README.md', 'We use "gpt-4o" in examples.'),
    ]);
    expect(pick(inv, 'model')).toEqual([
      ['claude-sonnet-4-5', 'Anthropic', 'src/ai.ts', 1],
      ['gpt-4o-mini', 'OpenAI', 'src/ai.ts', 2],
      ['gemini-2.5-pro', 'Google', 'src/ai.ts', 4],
      ['mistral-large-latest', 'Mistral', 'config/models.yaml', 1],
    ]);
  });

  it('lists MCP servers from agent configs, local or remote, without query strings', () => {
    const inv = inventoryFiles([
      f(
        '.mcp.json',
        JSON.stringify(
          {
            mcpServers: {
              github: { command: 'npx', args: ['x'] },
              docs: { type: 'http', url: 'https://mcp.example.test/mcp?key=SECRET' },
            },
          },
          null,
          2,
        ),
      ),
      f('.vscode/mcp.json', JSON.stringify({ servers: { db: { command: 'uvx' } } })),
      f('.codex/config.toml', '[mcp_servers.repopulse]\nurl = "https://x"\n'),
    ]);
    expect(pick(inv, 'mcp')).toEqual([
      ['github', 'local: npx', '.mcp.json', 3],
      ['docs', 'remote: https://mcp.example.test/mcp', '.mcp.json', 9],
      ['db', 'local: uvx', '.vscode/mcp.json', 1],
      ['repopulse', null, '.codex/config.toml', 1],
    ]);
    expect(JSON.stringify(inv)).not.toContain('SECRET');
  });

  it('names agent skill, rule and prompt files, and skips vendored ones', () => {
    const inv = inventoryFiles([
      f('CLAUDE.md', null),
      f('.claude/skills/deploy/SKILL.md', null),
      f('.cursor/rules/style.mdc', null),
      f('.github/copilot-instructions.md', null),
      f('AGENTS.md', null),
      f('prompts/summarise.md', null),
      f('src/review.prompty', null),
      f('node_modules/pkg/CLAUDE.md', null),
      f('docs/prompts-guide.md', null),
    ]);
    expect(inv.entries.map((e) => [e.kind, e.name, e.file])).toEqual([
      ['agent', 'Claude Code instructions', 'CLAUDE.md'],
      ['agent', 'Agent skill', '.claude/skills/deploy/SKILL.md'],
      ['agent', 'Cursor rule', '.cursor/rules/style.mdc'],
      ['agent', 'Copilot instructions', '.github/copilot-instructions.md'],
      ['agent', 'Agent instructions (AGENTS.md)', 'AGENTS.md'],
      ['prompt', 'Prompt file', 'prompts/summarise.md'],
      ['prompt', 'Prompt file', 'src/review.prompty'],
    ]);
  });

  it('none found is empty with nothing unchecked; an unread manifest format is not checked', () => {
    const none = inventoryFiles([f('src/index.js', 'console.log(1)'), f('package.json', '{}')]);
    expect(none.entries).toEqual([]);
    expect(none.not_checked).toEqual([]);
    const java = inventoryFiles([
      f('pom.xml', '<project/>'),
      f('app/build.gradle.kts', ''),
      f('native/infer.cpp', 'auto m = "gpt-4o";'),
    ]);
    expect(java.entries).toEqual([]);
    expect(java.not_checked.map((n) => n.what)).toEqual([
      'SDKs declared in Gradle',
      'SDKs declared in Maven (pom.xml)',
      'model names in C++ files',
    ]);
  });

  it('reads text only where it is needed', () => {
    expect(inventoryWantsText('src/a.ts')).toBe(true);
    expect(inventoryWantsText('.mcp.json')).toBe(true);
    expect(inventoryWantsText('docs/a.md')).toBe(false);
    expect(inventoryWantsText('node_modules/x/index.js')).toBe(false);
  });
});

describe('inventoryDir', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  it('reads a snapshot directory', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rp-ai-inv-'));
    dirs.push(dir);
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src/a.py'), 'client.messages.create(model="claude-haiku-4-5")\n');
    writeFileSync(path.join(dir, 'AGENTS.md'), '# rules\n');
    const inv = inventoryDir(dir);
    expect(inv.entries.map((e) => [e.kind, e.name])).toEqual([
      ['agent', 'Agent instructions (AGENTS.md)'],
      ['model', 'claude-haiku-4-5'],
    ]);
    expect(inv.files_read).toBe(1);
  });
});
