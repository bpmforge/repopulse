import { useEffect, useState } from 'react';
import { useApiMutation, useApiQuery } from '../../api/useApiQuery.js';
import { ErrorNote } from '../../components/primitives/ErrorNote.js';

// Where this repository's code runs (W30-18, RISK_MODEL.md §2c).
//
// The same SQL injection matters more in a service on the internet than in a
// batch job behind the firewall, and nothing in a scan can tell which. The
// person who runs the code can. The tag multiplies the exposure factor of
// every finding in the repository; untagged prices exactly as before.
//
// Members see the tag and what it does; admins change it. The new scores come
// from a reprice job, so the answer says when they will show.

export const REPO_EXPOSURE_OPTIONS = [
  {
    id: 'internet_facing',
    label: 'Internet-facing',
    hint: 'reachable from the internet; scores stay as they are',
  },
  {
    id: 'internal',
    label: 'Internal',
    hint: 'runs only on a private network; scores × 0.7',
  },
  {
    id: 'not_deployed',
    label: 'Not deployed',
    hint: 'a library, tool or archive that does not run anywhere; scores × 0.4',
  },
] as const;

export type RepoExposureTag = (typeof REPO_EXPOSURE_OPTIONS)[number]['id'];

interface ExposureResult {
  exposure: RepoExposureTag | null;
  reprice: 'queued' | 'nightly' | 'unchanged';
}

/** The sentence under the control, from the server's answer to a save. */
export function exposureSavedLine(result: ExposureResult | undefined): string | null {
  if (!result) return null;
  if (result.reprice === 'unchanged') return 'Saved. Nothing changed.';
  if (result.reprice === 'queued') {
    return 'Saved. Scores in this repository are being recalculated and update within a few minutes.';
  }
  return 'Saved. Scores update at the next nightly recalculation (the job queue is not reachable right now).';
}

export function RepoExposure({ repoId, canEdit }: { repoId: string; canEdit: boolean }) {
  const descriptor = { endpoint: '/repos/{id}', path: { id: repoId } } as const;
  const { data } = useApiQuery<{ exposure?: RepoExposureTag | null }>(descriptor);
  const current = data?.exposure ?? null;
  const [choice, setChoice] = useState<RepoExposureTag | ''>('');
  useEffect(() => setChoice(current ?? ''), [current]);

  const save = useApiMutation<{ exposure: RepoExposureTag | null }, ExposureResult>(
    { endpoint: '/repos/{id}/exposure', path: { id: repoId }, method: 'PUT' },
    // Prefix match: the repository header reads the same endpoint with a window.
    { invalidate: [['/repos/{id}', { id: repoId }]] },
  );
  const label = REPO_EXPOSURE_OPTIONS.find((o) => o.id === current)?.label;
  // An older API leaves `exposure` out: say nothing rather than "not tagged".
  if (data && !('exposure' in data)) return null;

  return (
    <form
      className="flex flex-col gap-2"
      data-testid="repo-exposure"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ exposure: choice === '' ? null : choice });
      }}
    >
      <p className="max-w-[70ch] text-sm" data-testid="repo-exposure-current">
        {label ? (
          <>
            <span className="font-medium">{label}.</span>{' '}
            <span className="text-fg-muted">
              Every finding here is scored with this. Change it if it is wrong.
            </span>
          </>
        ) : (
          <span className="text-fg-muted">
            Not tagged. Findings are scored as if the code could be reachable. Tag it to rank
            internal or undeployed code below the same problem in a public service.
          </span>
        )}
      </p>
      {canEdit && (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-xs text-fg-muted">Where does this code run?</legend>
            {REPO_EXPOSURE_OPTIONS.map((option) => (
              <label key={option.id} className="flex items-baseline gap-2 text-sm">
                <input
                  type="radio"
                  name={`exposure-${repoId}`}
                  value={option.id}
                  checked={choice === option.id}
                  onChange={() => setChoice(option.id)}
                  data-testid={`repo-exposure-${option.id}`}
                />
                <span className="font-medium">{option.label}</span>
                <span className="text-fg-muted">— {option.hint}</span>
              </label>
            ))}
            <label className="flex items-baseline gap-2 text-sm">
              <input
                type="radio"
                name={`exposure-${repoId}`}
                value=""
                checked={choice === ''}
                onChange={() => setChoice('')}
                data-testid="repo-exposure-none"
              />
              <span className="font-medium">Not tagged</span>
              <span className="text-fg-muted">— scored as before</span>
            </label>
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-md btn-primary text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 inline-flex items-center justify-center h-8 px-3"
              data-testid="repo-exposure-save"
              disabled={save.isPending || choice === (current ?? '')}
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            <span className="text-sm text-fg-muted" role="status" data-testid="repo-exposure-saved">
              {exposureSavedLine(save.data)}
            </span>
          </div>
          <ErrorNote error={save.error} testId="repo-exposure-error" />
        </>
      )}
    </form>
  );
}
