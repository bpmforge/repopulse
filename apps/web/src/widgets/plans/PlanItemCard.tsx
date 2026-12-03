import { useEffect, useRef, useState } from 'react';
import { useApiMutation, queryKeyFor } from '../../api/useApiQuery.js';
import { ErrorNote } from '../../components/primitives/ErrorNote.js';
import {
  criterionInWords,
  findingIdsOf,
  metricInWords,
  ownerLabel,
  progressInWords,
  type MetricNames,
  type PlanItem,
  type PlanOwner,
} from './contracts.js';
import { InternalLink } from './InternalLink.js';
import { metricEvidence } from '../org/metricLinks.js';

/** InternalLink takes string search values. */
function stringSearch(search: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(search).map(([k, v]) => [k, String(v)]));
}

// One ranked plan item (W5-07, UX_SPEC §4.h2).

const LIST = { endpoint: '/plans' } as const;

const EFFORT: Record<PlanItem['effort'], string> = { S: 'Small', M: 'Medium', L: 'Large' };

/** Paired glyph + word — never colour alone (UX_SPEC §7). */
const STATUS_LABEL: Record<PlanItem['status'], string> = {
  proposed: '○ proposed',
  accepted: '◔ accepted',
  in_progress: '◐ in progress',
  done: '✓ done',
  regressed: '⚠ regressed',
  dismissed: '– dismissed',
};

export function PlanItemCard({
  item,
  metricNames,
  scopeLabel,
  repoIds,
  owners,
}: {
  item: PlanItem;
  /**
   * W20-24 (UX_TODO DSH-44): the workspace members the item can be handed to.
   * Absent = the owner is shown but cannot be changed here.
   */
  owners?: readonly PlanOwner[];
  metricNames?: MetricNames;
  /** The plan's repositories, so evidence links keep its scope (W20-20). */
  repoIds?: readonly number[];
  /**
   * The plan's scope in words (W20-09, UX_TODO DSH-57), so the dismiss form
   * can say what it will hide BEFORE it hides it.
   */
  scopeLabel?: string;
}) {
  const findingIds = findingIdsOf(item);
  const transition = useApiMutation<{ status: string; reason?: string }, unknown>(
    { endpoint: '/plans/items/{id}', path: { id: item.id }, method: 'PATCH' },
    { invalidate: [queryKeyFor(LIST)] },
  );
  const setOwner = useApiMutation<{ owner_user_id: number | null }, unknown>(
    { endpoint: '/plans/items/{id}/owner', path: { id: item.id }, method: 'PATCH' },
    { invalidate: [queryKeyFor(LIST)] },
  );

  // W20-05 (UX_TODO DSH-14). Dismiss was one click with no reason and no way
  // back; a mis-click silently deleted a recommendation. It now asks why, and
  // the plans page lists dismissed items with Restore.
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState('');

  const regressed = item.status === 'regressed';
  // W20-16 (UX_TODO DSH-49): Overview's "Next actions" links here by anchor;
  // the list arrives after navigation, so scroll once it has rendered.
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === `#plan-item-${item.id}`) {
      ref.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [item.id]);
  // W20-12 (UX_TODO DSH-90): an item a broken working agreement raised. Its
  // evidence names the agreement and the breaching PRs; the card showed
  // neither, so the item appeared with nothing behind it.
  const agreementKind =
    typeof item.evidence.agreementKind === 'string' ? item.evidence.agreementKind : null;
  const breaches = Array.isArray(item.evidence.exceptions)
    ? (item.evidence.exceptions as unknown[]).filter(
        (e): e is { repoId: number; prNumber: number } =>
          typeof e === 'object' &&
          e !== null &&
          typeof (e as { repoId?: unknown }).repoId === 'number' &&
          typeof (e as { prNumber?: unknown }).prNumber === 'number',
      )
    : [];
  // WHY it is where it is (W17-25): the verifier's last check, in words that
  // cite the number and the criterion. A human state gets no sentence.
  const progress = progressInWords(item, metricNames);

  return (
    <li
      ref={ref}
      id={`plan-item-${item.id}`}
      className={`scroll-mt-16 rounded-md border p-3 ${regressed ? 'border-warn/40 bg-warn/10' : 'border-border bg-surface'}`}
      data-testid={`plan-item-${item.id}`}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-xs text-fg-muted tabular-nums">#{item.rank}</span>
        <h3 className="min-w-0 flex-1 text-sm font-medium">{item.recommendation}</h3>
        <span className="text-xs text-fg-muted">{EFFORT[item.effort]} effort</span>
        <span className="text-xs" data-testid={`plan-item-status-${item.id}`}>
          {STATUS_LABEL[item.status]}
        </span>
      </div>

      {/* What "done" will mean, before anyone commits to it. */}
      <p className="mt-1 text-sm text-fg-muted" data-testid={`plan-item-criterion-${item.id}`}>
        {criterionInWords(item.verify_criterion, metricNames)}
      </p>

      {progress && (
        <p
          className={`mt-1 text-sm ${regressed ? 'text-warn' : 'text-fg-muted'}`}
          data-testid={`plan-item-progress-${item.id}`}
        >
          {progress}
        </p>
      )}

      {/* Evidence keys, not a copy of the data — the item points at the
          numbers that raised it so a reader can go and check. */}
      {Array.isArray(item.evidence.metricKeys) && (
        <p className="mt-1 text-sm text-fg-faint" data-testid={`plan-item-evidence-${item.id}`}>
          Evidence:{' '}
          {(item.evidence.metricKeys as string[]).map((k, i) => {
            // W20-20 (UX_TODO DSH-44): each metric opens the list or tab
            // behind it, in the plan's own repositories, where one exists.
            const to = metricEvidence(k, repoIds?.join(','));
            return (
              <span key={k}>
                {i > 0 && ', '}
                {to ? (
                  <InternalLink
                    to={to.params ? to.to.replace('$repoId', to.params.repoId ?? '') : to.to}
                    {...(to.search ? { search: stringSearch(to.search) } : {})}
                    className="text-accent underline-offset-2 hover:underline"
                    testId={`plan-item-evidence-${item.id}-${k}`}
                  >
                    {metricInWords(k, metricNames)}
                  </InternalLink>
                ) : (
                  metricInWords(k, metricNames)
                )}
              </span>
            );
          })}
        </p>
      )}

      {agreementKind && (
        <p className="mt-1 text-sm text-fg-faint" data-testid={`plan-item-agreement-${item.id}`}>
          Raised by working agreement: {agreementKind.replace(/_/g, ' ')}
          {breaches.length > 0 && (
            <>
              {' '}
              · broken by{' '}
              {breaches.map((b, i) => (
                <span key={`${b.repoId}-${b.prNumber}`}>
                  {i > 0 && ', '}
                  <InternalLink
                    to={`/repos/${b.repoId}/prs/${b.prNumber}`}
                    className="text-accent underline-offset-2 hover:underline"
                    testId={`plan-item-breach-${item.id}-${b.repoId}-${b.prNumber}`}
                  >
                    PR #{b.prNumber}
                  </InternalLink>
                </span>
              ))}
            </>
          )}
        </p>
      )}

      {/* The findings the generator clustered into this item (W17-24) — the
          ids the row carries, linked back to the review they came from. A
          metric item has none, and shows none. */}
      {findingIds.length > 0 && (
        <p className="mt-1 text-sm text-fg-faint" data-testid={`plan-item-findings-${item.id}`}>
          Findings:{' '}
          {findingIds.map((id, i) => (
            <span key={id}>
              {i > 0 && ', '}
              <InternalLink
                to="/findings"
                search={{ finding: String(id) }}
                className="text-accent underline-offset-2 hover:underline"
                testId={`plan-item-finding-${item.id}-${id}`}
              >
                #{id}
              </InternalLink>
            </span>
          ))}
        </p>
      )}

      {/* W20-24 (UX_TODO DSH-44): who is picking it up. Optional, a workspace
          member, changed here; never counted per person anywhere. */}
      <div
        className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fg-muted"
        data-testid={`plan-item-owner-${item.id}`}
      >
        {owners && owners.length > 0 && item.status !== 'dismissed' ? (
          <label className="flex items-center gap-2">
            Owner
            <select
              className="rounded-sm border border-border bg-surface-2 px-2 py-1 text-xs text-fg"
              data-testid={`plan-item-owner-select-${item.id}`}
              value={item.owner ? String(item.owner.id) : ''}
              disabled={setOwner.isPending}
              onChange={(e) =>
                setOwner.mutate({
                  owner_user_id: e.target.value === '' ? null : Number(e.target.value),
                })
              }
            >
              <option value="">Nobody yet</option>
              {/* An owner who is no longer listed still shows as chosen. */}
              {item.owner && !owners.some((o) => o.id === item.owner!.id) && (
                <option value={String(item.owner.id)}>{ownerLabel(item.owner)}</option>
              )}
              {owners.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {ownerLabel(o)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>Owner: {item.owner ? ownerLabel(item.owner) : 'nobody yet'}</span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        {/* W20-12 (UX_TODO DSH-89): a regressed item is the verifier's verdict
            that a fix came undone. It was highlighted at the top of the plan
            with no buttons; the API lets a person pick it up again or dismiss
            it, so the card does too. */}
        {item.status === 'regressed' && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-restart-${item.id}`}
            disabled={transition.isPending}
            onClick={() => transition.mutate({ status: 'in_progress' })}
          >
            Restart
          </button>
        )}
        {(item.status === 'proposed' || item.status === 'regressed') && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-dismiss-${item.id}`}
            disabled={transition.isPending}
            aria-expanded={dismissing}
            onClick={() => setDismissing((v) => !v)}
          >
            Dismiss…
          </button>
        )}
        {item.status === 'proposed' && (
          <>
            <button
              type="button"
              className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
              data-testid={`plan-accept-${item.id}`}
              disabled={transition.isPending}
              onClick={() => transition.mutate({ status: 'accepted' })}
            >
              Accept
            </button>
          </>
        )}
        {item.status === 'dismissed' && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-restore-${item.id}`}
            disabled={transition.isPending}
            onClick={() => transition.mutate({ status: 'proposed' })}
          >
            Restore
          </button>
        )}
        {/* W20-20 (UX_TODO DSH-44): an accept made by mistake goes back. */}
        {item.status === 'accepted' && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-unaccept-${item.id}`}
            disabled={transition.isPending}
            onClick={() => transition.mutate({ status: 'proposed' })}
          >
            Move back to proposed
          </button>
        )}
        {item.status === 'accepted' && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-start-${item.id}`}
            disabled={transition.isPending}
            onClick={() => transition.mutate({ status: 'in_progress' })}
          >
            Start
          </button>
        )}
        {/* No "mark done" button anywhere, deliberately: an item closes when
            its metric actually moves (W5-06 nightly verify). A manual close
            would make the whole verification story decorative. The progress
            line above says what the last check saw. */}
        {/* W20-12 (UX_TODO DSH-44): started by mistake, or paused — back to
            accepted, which the API allowed and the card never offered. */}
        {item.status === 'in_progress' && (
          <button
            type="button"
            className="rounded-md border border-border text-xs hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-pause-${item.id}`}
            disabled={transition.isPending}
            onClick={() => transition.mutate({ status: 'accepted' })}
          >
            Back to accepted
          </button>
        )}
        {item.status === 'in_progress' && (
          <span className="text-xs text-fg-faint">Closes automatically once the metric holds.</span>
        )}
      </div>

      {dismissing && (item.status === 'proposed' || item.status === 'regressed') && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          data-testid={`plan-dismiss-form-${item.id}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length === 0) return;
            transition.mutate(
              { status: 'dismissed', reason: reason.trim() },
              { onSuccess: () => setDismissing(false) },
            );
          }}
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-fg-muted">
            Why dismiss it? Kept in the item&apos;s history; you can restore it later.
            <span data-testid={`plan-dismiss-scope-${item.id}`}>
              {/* DSH-57: a dismissal used to hide the recommendation from every
                  future plan in the workspace. It now covers this plan's
                  repositories only, and says so here. */}
              Future plans for {scopeLabel ?? 'this scope'} will not propose it again; plans for
              other repositories still can.
            </span>
            <input
              type="text"
              className="rounded-sm border border-border bg-surface-2 px-2 py-1 text-sm text-fg"
              data-testid={`plan-dismiss-reason-${item.id}`}
              value={reason}
              maxLength={500}
              required
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="rounded-md border border-crit/40 text-xs text-crit hover:border-crit focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 inline-flex items-center justify-center h-8 px-3"
            data-testid={`plan-dismiss-confirm-${item.id}`}
            disabled={transition.isPending || reason.trim().length === 0}
          >
            Dismiss
          </button>
          <button
            type="button"
            className="rounded-md border border-border text-xs inline-flex items-center justify-center h-8 px-3"
            onClick={() => setDismissing(false)}
          >
            Keep it
          </button>
        </form>
      )}
      <ErrorNote error={transition.error} testId={`plan-item-error-${item.id}`} className="mt-2" />
      <ErrorNote
        error={setOwner.error}
        testId={`plan-item-owner-error-${item.id}`}
        className="mt-2"
      />
    </li>
  );
}
