import { estimateTokens } from '@repopulse/analysis';

// What the code map (W22-01) knows about a flagged line, for the AI judge
// (W22-02 slice 2). Read from Postgres at triage time, so it needs no
// snapshot: every value is a name, a path, a line number or a fact string,
// never source text (decision 4). It adds what the scan-time packet could
// only guess by name: callers from the parsed graph (with the receiver a call
// went through and the language's reliability flag), the calls the function
// makes into this repository's own code and where each is defined, and the
// routes, auth guards, sinks and sanitizers the fact pack found in the file.

export type GraphCaller = {
  path: string;
  caller: string;
  line: number;
  /** What the call went through (`repo.save()` -> `repo`); null for a plain call. */
  receiver: string | null;
};

export type GraphCallee = {
  callee: string;
  receiver: string | null;
  line: number;
  /** Where this repository defines that name (none = defined only outside it). */
  defs: { path: string; line: number; kind: string }[];
};

export type GraphFact = { kind: string; framework: string; detail: string; line: number };

export type GraphContext = {
  /** The commit the map was built at, and whether it is the finding's commit. */
  mapCommit: string;
  sameCommit: boolean;
  /** How the flagged file was read: 'tree-sitter' or 'regex'. */
  method: string | null;
  enclosing: { symbol: string; kind: string; startLine: number; endLine: number } | null;
  callers: {
    symbol: string;
    shown: GraphCaller[];
    total: number;
    /** Definitions of this name in the repository: >1 means a caller may mean another one. */
    definitions: number;
    /** Lodestone's flag for the language, and the file was parsed (not regex). */
    crossFileGraphReliable: boolean;
  } | null;
  callees: GraphCallee[];
  calleesTotal: number;
  /** Facts in the flagged file: routes and guards anywhere in it, sinks and sanitizers in the function. */
  facts: GraphFact[];
};

export interface RenderedGraph {
  text: string;
  tokens: number;
  leftOut: string[];
}

/** Scan-time caller lines by `file:line`, so a graph caller can show its line. */
export type CallerText = Map<string, string>;

function factLine(f: GraphFact): string {
  const what =
    f.kind === 'route'
      ? `route ${f.detail}`
      : f.kind === 'auth_guard'
        ? `auth guard ${f.detail}`
        : `${f.kind} (${f.detail})`;
  return `- line ${f.line}: ${what} [${f.framework}]`;
}

function callerLine(s: GraphCaller, callerText: CallerText): string {
  const via = s.receiver ? ` via \`${s.receiver}\`` : '';
  const text = callerText.get(`${s.path}:${s.line}`);
  return `- ${s.path}:${s.line} in \`${s.caller}\`${via}${text ? `: ${text.trim()}` : ''}`;
}

function calleeLine(k: GraphCallee): string {
  const via = k.receiver ? `\`${k.receiver}\`.` : '';
  const where =
    k.defs.length === 0
      ? 'no definition found'
      : k.defs
          .slice(0, 3)
          .map((d) => `${d.kind} at ${d.path}:${d.line}`)
          .join('; ') + (k.defs.length > 3 ? `; ${k.defs.length - 3} more` : '');
  return `- line ${k.line}: ${via}\`${k.callee}\` -> ${where}`;
}

/**
 * The map's view as a prompt section of at most `budgetTokens`: callers first
 * (what decides reachability), then the route and guard facts, then callees.
 * What does not fit is named, never silently dropped.
 */
export function renderGraphContext(
  g: GraphContext,
  budgetTokens: number,
  callerText: CallerText = new Map(),
): RenderedGraph {
  const leftOut: string[] = [];
  const parts: string[] = [];
  const reserve = 80;
  let used = 0;
  const fits = (t: string): boolean => used + estimateTokens(t) + reserve <= budgetTokens;
  const take = (t: string): void => {
    parts.push(t);
    used += estimateTokens(t);
  };
  const header = [
    '## From the code map (parsed names and lines; no code)',
    `Built at ${g.mapCommit.slice(0, 12)}${g.sameCommit ? ', the commit of this finding.' : ', NOT the commit of this finding: lines may have moved.'}${g.method === 'regex' ? ' This file was read by the regex fallback, not parsed.' : ''}`,
  ].join('\n');
  take(header);
  if (g.enclosing) {
    take(
      `The flagged line is inside ${g.enclosing.kind} \`${g.enclosing.symbol}\` (lines ${g.enclosing.startLine}-${g.enclosing.endLine}).`,
    );
  }

  // One list: its heading, then as many lines as fit; the rest are named.
  const list = (head: string, lines: string[], total: number, rest: string, all: string) => {
    if (!fits(head)) return void leftOut.push(all);
    take(head);
    let shown = 0;
    for (const line of lines) {
      if (!fits(line)) break;
      take(line);
      shown += 1;
    }
    if (total > shown) leftOut.push(`${total - shown} ${rest}`);
  };

  const c = g.callers;
  if (c) {
    const flag = c.crossFileGraphReliable
      ? 'crossFileGraphReliable=true: the parsed graph of every file, so an empty list is real evidence that nothing in this repository calls it by this name'
      : 'crossFileGraphReliable=false: an empty or short list is NOT evidence that nothing calls it';
    const same =
      c.definitions > 1
        ? ` ${c.definitions} definitions share this name, so a listed call may reach another one; the receiver helps tell them apart.`
        : '';
    list(
      `### Callers of \`${c.symbol}\` from the graph (${c.total} found; ${flag}).${same}`,
      c.shown.length === 0 ? ['- none'] : c.shown.map((s) => callerLine(s, callerText)),
      c.total,
      `of ${c.total} graph callers of ${c.symbol}`,
      `the graph callers of ${c.symbol}`,
    );
  }
  if (g.facts.length > 0) {
    list(
      '### Facts about this file (fact pack)',
      g.facts.map(factLine),
      g.facts.length,
      'facts about this file',
      'the facts about this file',
    );
  }
  if (g.callees.length > 0) {
    list(
      `### Calls this function makes into this repository's own code (${g.calleesTotal}; library calls are not listed)`,
      g.callees.map(calleeLine),
      g.calleesTotal,
      `of ${g.calleesTotal} callees`,
      'the callees',
    );
  }

  let text = parts.join('\n');
  if (leftOut.length > 0) {
    const tail = `### Left out of the map section to fit\n${leftOut.map((l) => `- ${l}`).join('\n')}`;
    if (estimateTokens(`${text}\n${tail}`) <= budgetTokens) text = `${text}\n${tail}`;
  }
  const tokens = estimateTokens(text);
  if (tokens > budgetTokens) return { text: '', tokens: 0, leftOut: ['the code map section'] };
  return { text, tokens, leftOut };
}
