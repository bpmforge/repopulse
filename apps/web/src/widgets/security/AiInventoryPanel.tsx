import { useApiQuery } from '../../api/useApiQuery.js';
import { ErrorNote } from '../../components/index.js';

// Security tab → AI inventory (W30-05).
//
// What AI this repository uses, read mechanically from the last full scan:
// SDKs, model names, MCP servers, agent skill and rule files, and prompt
// files, each with its file and line. A register, not findings: nothing here
// is judged good or bad. "None found" is said only when the scan read the
// repository; what it could not read is named.

export interface AiInventoryEntry {
  kind: 'sdk' | 'model' | 'mcp' | 'agent' | 'prompt';
  name: string;
  detail: string | null;
  file: string;
  line: number;
}

export interface AiInventoryResponse {
  status: 'not_scanned' | 'failed' | 'scanned';
  commit_sha: string | null;
  scanned_at: string | null;
  entries: AiInventoryEntry[];
  checked: string[];
  not_checked: { what: string; reason: string }[];
  error: string | null;
}

const GROUPS: { kind: AiInventoryEntry['kind']; title: string }[] = [
  { kind: 'sdk', title: 'SDKs' },
  { kind: 'model', title: 'Models named in code and config' },
  { kind: 'mcp', title: 'MCP servers' },
  { kind: 'agent', title: 'Agent skill and rule files' },
  { kind: 'prompt', title: 'Prompt files' },
];

export function AiInventoryPanel({ repoId }: { repoId: string }) {
  const q = useApiQuery<AiInventoryResponse>({ endpoint: `/repos/${repoId}/ai-inventory` });
  if (q.isLoading) return <p className="text-sm text-fg-muted">Loading…</p>;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  // An older server, or a partial body, reads as empty lists rather than a crash.
  const inv = { ...q.data, entries: q.data.entries ?? [], not_checked: q.data.not_checked ?? [] };

  if (inv.status === 'not_scanned') {
    return (
      <p className="text-sm text-fg-muted" data-testid="ai-inventory-not-scanned">
        Not read yet. The inventory is taken during a full scan of the repository (Run scans now).
      </p>
    );
  }
  if (inv.status === 'failed') {
    return (
      <p className="text-sm text-fg" data-testid="ai-inventory-failed">
        The last scan could not read the inventory{inv.error ? `: ${inv.error}` : '.'} This is not a
        clean result.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="ai-inventory-body">
      <p className="text-fg-muted">
        From commit <span className="font-mono">{inv.commit_sha?.slice(0, 7)}</span>. Listed, not
        judged.
      </p>
      {GROUPS.map(({ kind, title }) => {
        const rows = inv.entries.filter((e) => e.kind === kind);
        return (
          <section key={kind} className="flex flex-col gap-1" data-testid={`ai-inventory-${kind}`}>
            <h3 className="font-semibold text-fg">{title}</h3>
            {rows.length === 0 ? (
              <p className="text-fg-muted" data-testid={`ai-inventory-${kind}-none`}>
                None found.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {rows.map((e) => (
                  <li
                    key={`${e.file}:${e.line}:${e.name}`}
                    className="flex flex-wrap items-baseline gap-2"
                  >
                    <span className="text-fg">{e.name}</span>
                    {e.detail ? <span className="text-xs text-fg-muted">{e.detail}</span> : null}
                    <span className="font-mono text-xs text-fg-muted">
                      {e.file}:{e.line}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {inv.not_checked.length > 0 ? (
        <section className="flex flex-col gap-1" data-testid="ai-inventory-not-checked">
          <h3 className="font-semibold text-fg">Not checked</h3>
          <ul className="flex flex-col gap-1">
            {inv.not_checked.map((n) => (
              <li key={n.what}>
                <span className="text-fg">{n.what}</span>{' '}
                <span className="text-fg-muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-xs text-fg-muted">
        The inventory is also in the SBOM export, as CycloneDX components with their file and line.
      </p>
    </div>
  );
}
