import { isGeneratedOrVendoredPath } from '@repopulse/shared';

// The AI inventory (W30-05): what AI a repository uses, read mechanically
// from the snapshot. No model is asked and nothing is judged: it is a
// register, like the licence and dependency-health ones, with the file and
// line for every entry so a reader can check it.
//
// FIVE KINDS
//   sdk       a model or agent SDK declared in a manifest (npm, PyPI, Go)
//   model     a model name in code or config, inside a string literal
//   mcp       an MCP server configured for a coding agent or app
//   agent     an agent skill, rule or instruction file (SKILL.md, CLAUDE.md,
//             AGENTS.md, .cursor/rules, copilot-instructions, ...)
//   prompt    a prompt file (*.prompt, *.prompty, prompts/ directories)
//
// "NONE FOUND" AND "NOT CHECKED" ARE DIFFERENT ANSWERS. SDKs are read from the
// three manifest formats above only; a repository whose dependencies live in
// another format (Maven, Gradle, Cargo, RubyGems, NuGet, Composer, ...) gets
// a not_checked entry naming it, so an empty SDK list there never reads as
// "no AI SDKs". Vendored and generated paths are skipped (W30-14 rule).

export type AiInventoryKind = 'sdk' | 'model' | 'mcp' | 'agent' | 'prompt';

export interface AiInventoryEntry {
  kind: AiInventoryKind;
  /** The SDK package, model id, MCP server name, or the file's own role. */
  name: string;
  /** The declared version (SDKs), the provider (models), or the transport (MCP). */
  detail: string | null;
  file: string;
  line: number;
}

export interface AiInventory {
  entries: AiInventoryEntry[];
  /** What was read: the manifest formats and file kinds, for "none found". */
  checked: string[];
  not_checked: { what: string; reason: string }[];
  files_read: number;
}

export interface InventoryFile {
  path: string;
  /** Null when the file is too large or binary: only its name is used. */
  text: string | null;
}

export const AI_INVENTORY_VERSION = 'ai_inventory.v1';
/** Files larger than this are listed by name only. */
export const AI_INVENTORY_MAX_BYTES = 512 * 1024;
const MAX_ENTRIES = 2000;

// ---- SDKs -----------------------------------------------------------------

const NPM_SDKS = new Set([
  'openai',
  '@anthropic-ai/sdk',
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/bedrock-sdk',
  '@anthropic-ai/vertex-sdk',
  '@google/generative-ai',
  '@google/genai',
  '@google-cloud/vertexai',
  '@aws-sdk/client-bedrock-runtime',
  '@azure/openai',
  '@mistralai/mistralai',
  'cohere-ai',
  'groq-sdk',
  'ollama',
  'replicate',
  'together-ai',
  'ai',
  'langchain',
  'llamaindex',
  '@modelcontextprotocol/sdk',
  '@openai/agents',
  '@huggingface/inference',
  '@xenova/transformers',
  '@huggingface/transformers',
]);
const NPM_SDK_PREFIXES = ['@langchain/', '@ai-sdk/', '@llamaindex/', '@mastra/'];

const PYPI_SDKS = new Set([
  'openai',
  'anthropic',
  'claude-agent-sdk',
  'google-generativeai',
  'google-genai',
  'google-cloud-aiplatform',
  'mistralai',
  'cohere',
  'groq',
  'ollama',
  'replicate',
  'together',
  'litellm',
  'langchain',
  'llama-index',
  'transformers',
  'sentence-transformers',
  'mcp',
  'fastmcp',
  'openai-agents',
  'crewai',
  'autogen-agentchat',
  'pyautogen',
  'dspy',
  'dspy-ai',
  'instructor',
  'vllm',
  'llama-cpp-python',
  'huggingface-hub',
]);
const PYPI_SDK_PREFIXES = ['langchain-', 'llama-index-', 'langgraph'];

const GO_SDKS = new Set([
  'github.com/sashabaranov/go-openai',
  'github.com/openai/openai-go',
  'github.com/anthropics/anthropic-sdk-go',
  'github.com/google/generative-ai-go',
  'google.golang.org/genai',
  'github.com/tmc/langchaingo',
  'github.com/ollama/ollama',
  'github.com/mark3labs/mcp-go',
  'github.com/modelcontextprotocol/go-sdk',
  'github.com/cohere-ai/cohere-go',
]);

const isNpmSdk = (n: string) => NPM_SDKS.has(n) || NPM_SDK_PREFIXES.some((p) => n.startsWith(p));
const pypiNorm = (n: string) => n.toLowerCase().replace(/[-_.]+/g, '-');
const isPypiSdk = (n: string) => {
  const x = pypiNorm(n);
  return PYPI_SDKS.has(x) || PYPI_SDK_PREFIXES.some((p) => x.startsWith(p));
};
const isGoSdk = (m: string) => [...GO_SDKS].some((s) => m === s || m.startsWith(`${s}/`));

/** Manifests whose dependencies this inventory cannot read, by name. */
const UNREAD_MANIFESTS: [RegExp, string][] = [
  [/(^|\/)pom\.xml$/, 'Maven (pom.xml)'],
  [/(^|\/)build\.gradle(\.kts)?$/, 'Gradle'],
  [/(^|\/)Cargo\.toml$/, 'Cargo'],
  [/(^|\/)Gemfile$/, 'RubyGems (Gemfile)'],
  [/\.csproj$/, 'NuGet (.csproj)'],
  [/(^|\/)composer\.json$/, 'Composer'],
  [/(^|\/)Package\.swift$/, 'Swift Package Manager'],
  [/(^|\/)pubspec\.yaml$/, 'Dart (pubspec)'],
  [/(^|\/)mix\.exs$/, 'Elixir (mix)'],
];

/** Source languages whose files are not read for model names. */
const UNREAD_CODE: [RegExp, string][] = [
  [/\.(c|h)$/, 'C'],
  [/\.(cc|cpp|cxx|hpp|hh)$/, 'C++'],
  [/\.(m|mm)$/, 'Objective-C'],
  [/\.lua$/, 'Lua'],
  [/\.[rR]$/, 'R'],
  [/\.jl$/, 'Julia'],
  [/\.(pl|pm)$/, 'Perl'],
  [/\.zig$/, 'Zig'],
  [/\.hs$/, 'Haskell'],
  [/\.(ml|mli)$/, 'OCaml'],
  [/\.(clj|cljs)$/, 'Clojure'],
  [/\.erl$/, 'Erlang'],
];

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function npmSdks(file: string, text: string): AiInventoryEntry[] {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const out: AiInventoryEntry[] = [];
  for (const section of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = json[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
      if (!isNpmSdk(name)) continue;
      const at = text.indexOf(`"${name}"`);
      out.push({
        kind: 'sdk',
        name,
        detail: typeof version === 'string' ? version : null,
        file,
        line: at >= 0 ? lineOf(text, at) : 1,
      });
    }
  }
  return out;
}

function requirementsSdks(file: string, text: string): AiInventoryEntry[] {
  const out: AiInventoryEntry[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([=<>!~]=?[^;\s]*)?/.exec(line);
    if (m && isPypiSdk(m[1]!)) {
      out.push({ kind: 'sdk', name: pypiNorm(m[1]!), detail: m[2] ?? null, file, line: i + 1 });
    }
  });
  return out;
}

/** pyproject.toml: PEP 621 dependency strings and Poetry tables. */
function pyprojectSdks(file: string, text: string): AiInventoryEntry[] {
  const out: AiInventoryEntry[] = [];
  const seen = new Set<string>();
  text.split('\n').forEach((raw, i) => {
    // "openai>=1.0" inside a dependencies array.
    for (const m of raw.matchAll(
      /["']([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([=<>!~]=?[^"';,\s]*)?[^"']*["']/g,
    )) {
      if (isPypiSdk(m[1]!) && !seen.has(`${pypiNorm(m[1]!)}:${i}`)) {
        seen.add(`${pypiNorm(m[1]!)}:${i}`);
        out.push({ kind: 'sdk', name: pypiNorm(m[1]!), detail: m[2] || null, file, line: i + 1 });
      }
    }
    // openai = "^1.0" in [tool.poetry.dependencies].
    const poetry =
      /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*(?:"([^"]*)"|\{[^}]*version\s*=\s*"([^"]*)")/.exec(
        raw,
      );
    if (poetry && isPypiSdk(poetry[1]!) && !seen.has(`${pypiNorm(poetry[1]!)}:${i}`)) {
      seen.add(`${pypiNorm(poetry[1]!)}:${i}`);
      out.push({
        kind: 'sdk',
        name: pypiNorm(poetry[1]!),
        detail: poetry[2] ?? poetry[3] ?? null,
        file,
        line: i + 1,
      });
    }
  });
  return out;
}

function goSdks(file: string, text: string): AiInventoryEntry[] {
  const out: AiInventoryEntry[] = [];
  text.split('\n').forEach((raw, i) => {
    const m = /^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]+\/[^\s]+)\s+(v[^\s]+)/.exec(raw);
    if (m && isGoSdk(m[1]!)) {
      out.push({ kind: 'sdk', name: m[1]!, detail: m[2]!, file, line: i + 1 });
    }
  });
  return out;
}

// ---- Model names ----------------------------------------------------------

/** Model ids in a string literal, with the provider they name. */
const MODEL_PATTERNS: [RegExp, string][] = [
  [
    /^(gpt-[345](?:\.\d+)?(?:o)?(?:-[a-z0-9.]+)*|chatgpt-4o(?:-[a-z0-9]+)*|o[134](?:-mini|-pro|-preview)?(?:-\d{4}-\d{2}-\d{2})?|text-embedding-(?:3-small|3-large|ada-002)|dall-e-[23]|whisper-1|tts-1(?:-hd)?)$/,
    'OpenAI',
  ],
  [/^claude-[a-z0-9][a-z0-9.-]*$/, 'Anthropic'],
  [/^(?:models\/)?gemini-[0-9][a-z0-9.-]*$|^(?:models\/)?text-embedding-00[0-9]$/, 'Google'],
  [
    /^(?:mistral|codestral|ministral|pixtral|magistral|devstral)-[a-z0-9.-]+$|^open-mixtral-[a-z0-9.-]+$/,
    'Mistral',
  ],
  [/^command-(?:r|a|light)(?:-[a-z0-9.-]+)?$|^embed-(?:english|multilingual)-v[0-9.]+$/, 'Cohere'],
  [
    /^(?:meta-llama\/)?(?:llama|Llama)-?[234](?:\.[0-9])?[a-zA-Z0-9.:-]*$|^llama[234](?:\.[0-9])?(?::[a-z0-9.]+)?$/,
    'Meta Llama',
  ],
  [/^(?:deepseek-(?:chat|coder|reasoner|r1|v[23])[a-z0-9.:-]*)$/, 'DeepSeek'],
  [/^(?:qwen[0-9.]*(?:-[a-z0-9.]+)*(?::[a-z0-9.]+)?)$/i, 'Qwen'],
  [/^grok-[0-9a-z.-]+$/, 'xAI'],
  [
    /^(?:anthropic|amazon|meta|mistral|cohere|ai21)\.[a-z0-9-]+(?:-v\d(?::\d)?)?$/,
    'Amazon Bedrock',
  ],
];

const CODE_OR_CONFIG =
  /\.(?:[cm]?[jt]sx?|py|go|java|kt|kts|rb|rs|cs|php|swift|scala|ex|exs|dart|ya?ml|json|toml|ini|env|cfg|conf|properties|tf|hcl)$|(^|\/)\.env(\.[a-z]+)?$/;

function modelNames(file: string, text: string): AiInventoryEntry[] {
  const out: AiInventoryEntry[] = [];
  const seen = new Set<string>();
  // String literals only: "…", '…', `…` (no interpolation), on one line.
  for (const m of text.matchAll(/(["'`])([A-Za-z0-9][A-Za-z0-9._:/-]{2,80})\1/g)) {
    const value = m[2]!;
    for (const [re, provider] of MODEL_PATTERNS) {
      if (!re.test(value)) continue;
      const line = lineOf(text, m.index ?? 0);
      const key = `${value}:${line}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ kind: 'model', name: value, detail: provider, file, line });
      }
      break;
    }
  }
  return out;
}

// ---- MCP servers ----------------------------------------------------------

const MCP_JSON =
  /(^|\/)(\.mcp\.json|mcp\.json|mcp_config\.json|claude_desktop_config\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.claude\/settings(\.local)?\.json|\.gemini\/settings\.json|\.roo\/mcp\.json|cline_mcp_settings\.json)$/;
const CODEX_TOML = /(^|\/)\.codex\/config\.toml$/;

function mcpServers(file: string, text: string): AiInventoryEntry[] {
  if (CODEX_TOML.test(file)) {
    const out: AiInventoryEntry[] = [];
    text.split('\n').forEach((raw, i) => {
      const m = /^\s*\[mcp_servers\.([^\]]+)\]/.exec(raw);
      if (m)
        out.push({
          kind: 'mcp',
          name: m[1]!.replace(/^"|"$/g, ''),
          detail: null,
          file,
          line: i + 1,
        });
    });
    return out;
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  // Claude/Cursor: mcpServers; VS Code: servers (inside .vscode/mcp.json).
  const block = (json['mcpServers'] ??
    (/\.vscode\/mcp\.json$/.test(file) ? json['servers'] : null)) as
    Record<string, unknown> | null | undefined;
  if (!block || typeof block !== 'object') return [];
  return Object.entries(block).map(([name, cfg]) => {
    const c = (cfg ?? {}) as { command?: unknown; url?: unknown; type?: unknown };
    const detail =
      typeof c.url === 'string'
        ? `remote: ${c.url.replace(/\?.*$/, '')}`
        : typeof c.command === 'string'
          ? `local: ${c.command}`
          : typeof c.type === 'string'
            ? c.type
            : null;
    const at = text.indexOf(`"${name}"`);
    return { kind: 'mcp' as const, name, detail, file, line: at >= 0 ? lineOf(text, at) : 1 };
  });
}

// ---- Agent files and prompts ----------------------------------------------

const AGENT_FILES: [RegExp, string][] = [
  [/(^|\/)SKILL\.md$/, 'Agent skill'],
  [/(^|\/)\.claude\/agents\/[^/]+\.md$/, 'Claude Code subagent'],
  [/(^|\/)\.claude\/commands\/.+\.md$/, 'Claude Code command'],
  [/(^|\/)CLAUDE(\.local)?\.md$/, 'Claude Code instructions'],
  [/(^|\/)AGENTS\.md$/, 'Agent instructions (AGENTS.md)'],
  [/(^|\/)GEMINI\.md$/, 'Gemini CLI instructions'],
  [/(^|\/)\.cursorrules$/, 'Cursor rules'],
  [/(^|\/)\.cursor\/rules\/.+\.mdc?$/, 'Cursor rule'],
  [/(^|\/)\.github\/copilot-instructions\.md$/, 'Copilot instructions'],
  [/(^|\/)\.github\/instructions\/.+\.instructions\.md$/, 'Copilot instructions'],
  [/(^|\/)\.github\/prompts\/.+\.prompt\.md$/, 'Copilot prompt'],
  [/(^|\/)\.windsurfrules$|(^|\/)\.windsurf\/rules\/.+\.md$/, 'Windsurf rules'],
  [/(^|\/)\.clinerules(\/.+)?$/, 'Cline rules'],
  [/(^|\/)\.continue\/(rules|prompts)\/.+$/, 'Continue rules'],
  [/(^|\/)\.aider\.conf\.yml$|(^|\/)CONVENTIONS\.md$/, 'Aider conventions'],
];

const PROMPT_FILE =
  /\.(prompt|prompty)$|\.prompt\.(md|ya?ml|txt|json)$|(^|\/)prompts?\/[^/]+\.(md|txt|j2|jinja2?|hbs|mustache|ya?ml|tmpl)$/;

function fileRole(path: string): { kind: 'agent' | 'prompt'; name: string } | null {
  for (const [re, role] of AGENT_FILES) if (re.test(path)) return { kind: 'agent', name: role };
  if (PROMPT_FILE.test(path)) return { kind: 'prompt', name: 'Prompt file' };
  return null;
}

// ---- The pass -------------------------------------------------------------

/** Whether a file's text is needed (manifests, MCP configs, code and config). */
export function inventoryWantsText(path: string): boolean {
  if (isGeneratedOrVendoredPath(path)) return false;
  const base = path.split('/').pop() ?? '';
  return (
    base === 'package.json' ||
    base === 'pyproject.toml' ||
    base === 'go.mod' ||
    /^requirements[^/]*\.(txt|in)$/.test(base) ||
    MCP_JSON.test(path) ||
    CODEX_TOML.test(path) ||
    CODE_OR_CONFIG.test(path)
  );
}

export function inventoryFiles(files: readonly InventoryFile[]): AiInventory {
  const entries: AiInventoryEntry[] = [];
  const unread = new Set<string>();
  const unreadCode = new Set<string>();
  let read = 0;
  const push = (e: AiInventoryEntry[]) => {
    for (const x of e) if (entries.length < MAX_ENTRIES) entries.push(x);
  };
  for (const f of files) {
    if (isGeneratedOrVendoredPath(f.path)) continue;
    const role = fileRole(f.path);
    if (role) push([{ kind: role.kind, name: role.name, detail: null, file: f.path, line: 1 }]);
    for (const [re, what] of UNREAD_MANIFESTS) if (re.test(f.path)) unread.add(what);
    for (const [re, lang] of UNREAD_CODE) if (re.test(f.path)) unreadCode.add(lang);
    if (f.text === null) continue;
    read += 1;
    const base = f.path.split('/').pop()!;
    if (base === 'package.json') push(npmSdks(f.path, f.text));
    else if (/^requirements[^/]*\.(txt|in)$/.test(base)) push(requirementsSdks(f.path, f.text));
    else if (base === 'pyproject.toml') push(pyprojectSdks(f.path, f.text));
    else if (base === 'go.mod') push(goSdks(f.path, f.text));
    if (MCP_JSON.test(f.path) || CODEX_TOML.test(f.path)) push(mcpServers(f.path, f.text));
    if (CODE_OR_CONFIG.test(f.path) && !/(^|\/)package\.json$/.test(f.path)) {
      push(modelNames(f.path, f.text));
    }
  }
  const not_checked = [...unread].sort().map((what) => ({
    what: `SDKs declared in ${what}`,
    reason: `The AI inventory reads npm, PyPI and Go manifests only; ${what} dependencies were not read, so an AI SDK there would not be listed.`,
  }));
  for (const lang of [...unreadCode].sort()) {
    not_checked.push({
      what: `model names in ${lang} files`,
      reason: `${lang} source is not read for model names, so a model named there would not be listed.`,
    });
  }
  if (entries.length >= MAX_ENTRIES) {
    not_checked.push({
      what: 'everything past the first 2,000 entries',
      reason: 'The inventory stops at 2,000 entries.',
    });
  }
  return {
    entries,
    checked: [
      'SDKs in npm, PyPI (requirements, pyproject) and Go manifests',
      'model names in code and config string literals',
      'MCP server configs',
      'agent skill, rule and instruction files',
      'prompt files',
    ],
    not_checked,
    files_read: read,
  };
}
