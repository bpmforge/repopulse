import { useEffect, useRef, useState } from 'react';
import { ErrorNote } from '../../components/index.js';
import { useApiQuery, useApiMutation, queryKeyFor } from '../../api/useApiQuery.js';
import {
  allowedFindingTransitions,
  autoCloseNote,
  DISMISS_NOTE_MIN,
  DISMISS_REASON_LABEL,
  DISMISS_REASONS,
  dimensionLabel,
  dismissReasonLabel,
  FINDING_ACTIONS,
  FINDING_DONE_LABEL,
  locationOf,
  reviewSummary,
  RISK_BAND_LABEL,
  findingUrl,
  foundByText,
  verifiedByText,
  verifyLabelOf,
  statusLabel,
  tomorrow,
  undoTargetFor,
  isDismissReason,
  type Finding,
  type FindingEvent,
  type FindingLifecycleStatus,
} from './contracts.js';
import { EvidenceCode } from './EvidenceCode.js';
import { PlanForRepoLink } from '../plans/PlanForRepoLink.js';
import { InternalLink } from '../plans/InternalLink.js';
import { VerifiedFix } from './VerifiedFix.js';
import { AiSuggestions } from './AiSuggestions.js';
import { FindingSeverityBadge } from './FindingSeverity.js';
import { RulePrecisionSummary } from '../trust/RulePrecision.js';
import { SHADOW_EXPLAINER, ShadowBadge } from './ShadowBadge.js';
import { TEST_CODE_EXPLAINER, TestCodeBadge } from './TestCodeBadge.js';
import { DependencyWhy } from './DependencyWhy.js';
import { VexForm } from './VexForm.js';
import { ExternalTicket } from './ExternalTicket.js';
import { ProposeRuleForm } from '../rules/ProposeRuleForm.js';
import { SecretRotated, RescanToVerify } from './FindingProof.js';

/** The by-id query's endpoint; its key prefix covers every finding's copy. */
const FINDING_BY_ID_ENDPOINT = '/findings/{id}';

/** Moves that close a finding without a fix (W20-08, UX_TODO FND-66). */
const CLOSING: readonly string[] = ['dismissed', 'wont_fix'];

// Finding detail panel (W6-04, UX_SPEC §4.e).

const ACTION_BUTTON =
  'rounded-md border border-border px-2 py-1 text-xs hover:border-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

/** One card in the finding's card list (W26-02). */
const CARD = 'panel flex scroll-mt-4 flex-col gap-2 px-4 pt-4 pb-4';
const CARD_TITLE = 'text-base font-semibold text-fg';
/** Status moves are the card's main act, so they get full-size buttons (W26-02). */
const STATUS_BUTTON =
  'min-w-[7.5rem] rounded-md border border-border px-3 py-2 text-sm hover:border-accent disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
const STATUS_PRIMARY =
  'min-w-[7.5rem] rounded-md btn-primary px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

/** A date as the reader's calendar day. */
function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString();
}

export function FindingDetail({
  finding,
  onClose,
  invalidate,
}: {
  finding: Finding;
  onClose: () => void;
  invalidate: readonly (readonly unknown[])[];
}) {
  const [note, setNote] = useState('');
  const [reason, setReason] = useState<string>('false_positive');
  // W20-21 (UX_TODO FND-25): an accepted risk carries the date it is reviewed again.
  const [reviewBy, setReviewBy] = useState('');
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [linkCopied, setLinkCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const noteRef = useRef<HTMLInputElement>(null);
  const [proposing, setProposing] = useState(false);
  const { data: me } = useApiQuery<{ role?: string }>({ endpoint: '/me/context' });
  const isAdmin = me?.role === 'admin';
  /**
   * W20-08 (UX_TODO FND-66): a high or critical finding, or one raised on a
   * pull request still open, is dismissed or marked won't fix by an admin
   * only (SRS FR-AUTH-4 has two roles), and every such note says why in at
   * least ten characters. The API enforces both; the buttons say so first.
   */
  const closingLocked = finding.dismiss_requires_admin === true && !isAdmin;
  const noteTooShort = note.trim().length < DISMISS_NOTE_MIN;
  /**
   * The last change made from this panel, for the status message and its Undo
   * (W20-03, UX_TODO FND-02). Held with the finding's id because the explorer
   * re-renders this same panel for the next finding: a message about #7 must
   * not appear under #8.
   */
  const [lastChange, setLastChange] = useState<{
    findingId: number;
    from: string;
    to: FindingLifecycleStatus;
    fromReason: string | null;
    fromReviewBy: string | null;
    /** The reason this change recorded, for "Dismissed as false positive". */
    reason: string | null;
    undone: boolean;
  } | null>(null);

  const historyDescriptor = {
    endpoint: '/findings/{id}/history',
    path: { id: finding.id },
  } as const;
  const { data: history } = useApiQuery<{ items: FindingEvent[] }>(historyDescriptor);

  const transition = useApiMutation<
    { status: string; note: string; dismiss_reason?: string; review_by?: string },
    unknown
  >(
    { endpoint: '/findings/{id}', path: { id: finding.id }, method: 'PATCH' },
    // The panel's OWN history query is invalidated too. Without it the audit
    // trail the user just added to keeps showing the previous state — the
    // change looks like it did not happen.
    //
    // W20-13 (UX_TODO FND-74): every by-id copy of a finding too. A finding
    // opened from a link and not on the list's current page is the by-id
    // fetch's copy, and invalidating only the list left its status stale.
    {
      invalidate: [...invalidate, queryKeyFor(historyDescriptor), [FINDING_BY_ID_ENDPOINT]],
    },
  );

  /**
   * Which action is in flight, if any (W17-23). Only THAT control is disabled:
   * `isPending` alone greyed out both Confirm and Dismiss, so a slow confirm
   * read as "the panel is broken" rather than "one request is running". The
   * status shown is never taken from the request — it is `finding.status`,
   * re-read from the API once the mutation invalidates the list, so a failed
   * write leaves the chip exactly where the database has it.
   */
  const pending = transition.isPending ? transition.variables?.status : undefined;
  const allowed = allowedFindingTransitions(finding.status);

  const change = lastChange?.findingId === finding.id ? lastChange : null;
  /** PATCH back to where the finding was, with a note that says why (FND-02). */
  const undo = () => {
    if (!change) return;
    const target = undoTargetFor(change.from, change.to);
    if (!target) return;
    const undoNote = `Undo of ${FINDING_ACTIONS[change.to].label}`;
    transition.mutate(
      target === 'dismissed'
        ? {
            status: target,
            note: undoNote,
            // Back to the reason it had, not a default: an undo that quietly
            // turned "duplicate" into "false positive" would move the FP rate.
            ...(change.fromReason ? { dismiss_reason: change.fromReason } : {}),
            ...(change.fromReason === 'accepted_risk' && change.fromReviewBy
              ? { review_by: change.fromReviewBy }
              : {}),
          }
        : { status: target, note: undoNote },
      { onSuccess: () => setLastChange({ ...change, undone: true }) },
    );
  };

  // W20-15 (UX_TODO X-07): the panel had no way to share the finding itself.
  const copyLink = () => {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      setLinkCopied('failed');
      return;
    }
    void clipboard
      .writeText(findingUrl(finding.id))
      .then(() => setLinkCopied('copied'))
      .catch(() => setLinkCopied('failed'));
  };

  const copySummary = () => {
    const text = reviewSummary(finding, history?.items ?? []);
    // Clipboard access can be refused (insecure origin, denied permission).
    // The button then says so rather than claiming success — and nothing
    // else happens either way: no request leaves the browser for this.
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      setCopied('failed');
      return;
    }
    void clipboard
      .writeText(text)
      .then(() => setCopied('copied'))
      .catch(() => setCopied('failed'));
  };

  return (
    // W26-02: a list of full-width cards, one per question a reader brings
    // (what is it, where, what to do, the change, what happened, what now),
    // instead of one long panel of uppercase sub-headings.
    <div
      className="flex flex-col gap-4"
      data-testid="finding-detail"
      // Escape closes, from anywhere inside the panel (W17-22). On the element
      // rather than window so it cannot collide with the triage queue's own
      // Escape, and the note field is not exempt: Escape is not a keystroke a
      // note needs.
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <section aria-labelledby="finding-title-h" className={CARD}>
        <h3 id="finding-title-h" className="text-lg font-semibold text-fg">
          {finding.title}
        </h3>
        <div className="flex flex-wrap gap-3 text-xs text-fg-muted">
          {/* W28-05: the coloured badge the list uses, not a grey dot. */}
          <FindingSeverityBadge severity={finding.severity} />
          <span>confidence {finding.confidence}/5</span>
          <span>{dimensionLabel(finding.dimension)}</span>
          <span>seen {finding.occurrence_count}×</span>
          <span data-testid="finding-found-by">{foundByText(finding)}</span>
          {verifiedByText(finding.verified_by) ? (
            <span data-testid="finding-verified-by">{verifiedByText(finding.verified_by)}</span>
          ) : null}
          {finding.verify_reason ? (
            <span data-testid="finding-verify-reason">AI review: {finding.verify_reason}</span>
          ) : null}
          {/* W21-01: a verify verdict with no model to name. Since W21-03 the
              second-model pass records its model and verified_by names it; a
              finding verified before that (and the seeded demo data) has only
              the outcome. The list and the PR page showed "verified by a second
              model" while this panel said nothing, so it says it here too. */}
          {!finding.verified_by && finding.verify_status !== 'unverified' ? (
            <span data-testid="finding-verify-status">{verifyLabelOf(finding)}</span>
          ) : null}
          {/* The status, from the server's copy of the finding — never from
              the button that was just pressed (W17-23). */}
          <span data-testid="finding-status">
            Status: {statusLabel(finding.status)}
            {finding.dismiss_reason &&
            (finding.status === 'dismissed' || finding.dismiss_reason === 'rotated')
              ? ` (${dismissReasonLabel(finding.dismiss_reason)})`
              : ''}
            {finding.review_by && finding.status === 'dismissed'
              ? `, reopens for review on ${finding.review_by}`
              : ''}
          </span>
          {finding.rule_id ? (
            <span className="font-mono" data-testid="finding-rule">
              rule {finding.rule_id}
            </span>
          ) : null}
        </div>

        {/* W18-29: said in the panel, not only as a chip in the list — the
            panel is what a shared link opens, with no list around it. */}
        {finding.experimental ? (
          <p
            className="flex flex-wrap items-center gap-2 rounded-sm border border-dashed border-fg-faint px-3 py-2 text-sm text-fg-muted"
            data-testid="finding-shadow-note"
            role="note"
          >
            <ShadowBadge />
            <span>{SHADOW_EXPLAINER}</span>
          </p>
        ) : null}
        {/* W25-17: where it is, said in the panel too. */}
        {finding.in_tests ? (
          <p
            className="flex flex-wrap items-center gap-2 rounded-sm border border-fg-faint px-3 py-2 text-sm text-fg-muted"
            data-testid="finding-tests-note"
            role="note"
          >
            <TestCodeBadge />
            <span>{TEST_CODE_EXPLAINER}</span>
          </p>
        ) : null}
      </section>

      {/* The quote is why anyone should believe the finding — it is validated
            to be verbatim from the reviewed diff (W6-02), so it can be read as
            evidence rather than as the model's paraphrase. */}
      <section id="finding-evidence" aria-labelledby="finding-evidence-h" className={CARD}>
        <h3 id="finding-evidence-h" className={CARD_TITLE}>
          The issue
        </h3>
        <EvidenceCode finding={finding} />
        <p className="font-mono text-sm text-fg-faint">
          {/* THE LOCATION IS NOW A LINK (W16-41). It was plain text, so on a
                triage tool whose whole workflow is "look at this one", the step
                after reading a finding was to go and find the file by hand.
                Still plain text when there is nothing honest to link to. */}
          {finding.forge ? (
            <a
              href={finding.forge.url}
              target="_blank"
              rel="noreferrer"
              className="text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
              data-testid="finding-forge-link"
            >
              {locationOf(finding)}
            </a>
          ) : (
            locationOf(finding)
          )}
        </p>
        {finding.forge?.ref_kind === 'branch' && (
          // The link is only as precise as the ref behind it. Without the
          // scan's commit it opens the default branch, where line 15 may no
          // longer be the line this finding is about — worth one sentence
          // rather than a link that silently means something else.
          <p className="text-sm text-fg-faint" data-testid="finding-forge-ref-note">
            Opens the default branch — this finding records no commit, so the lines may have moved
            since it was raised.
          </p>
        )}
      </section>

      <section aria-labelledby="finding-todo-h" className={CARD}>
        <h3 id="finding-todo-h" className={CARD_TITLE}>
          What to do
        </h3>
        <p className="text-base" data-testid="finding-recommendation">
          {finding.recommendation}
        </p>

        {/* W20-08 (UX_TODO FND-57): what the scanner worked out, so "real, or
            not affected?" can be answered from this panel. */}
        <DependencyWhy finding={finding} />

        {/* W20-08 (UX_TODO FND-05): a person records the VEX statement here. */}
        {finding.dimension === 'dependency' && (finding.cve_id || finding.rule_id) && (
          <div id="finding-vex" className="scroll-mt-4">
            <VexForm finding={finding} invalidate={invalidate} />
          </div>
        )}
      </section>

      {/* W18-19: a model-drafted patch, shown only once the re-scan proved it
            clears this finding without raising another (D16). Copy and
            download; never a write to the forge (D9a). */}
      <VerifiedFix findingId={finding.id} />

      <section className={`${CARD} finding-card-lead`} data-testid="finding-ai-card">
        {/* W19-10: what an AI pass said about this finding, labelled as AI. It
            only PREFILLS the dismiss form below; the person still writes the note
            and presses Dismiss (D9a). */}
        <AiSuggestions
          findingId={finding.id}
          onOfferDismiss={() => {
            setReason('false_positive');
            noteRef.current?.focus();
          }}
          onOfferConfirm={() => noteRef.current?.focus()}
          finding={{
            repoId: finding.repo.id,
            file: finding.file,
            line: finding.line_range[0],
            status: finding.status,
            scannerKey: finding.scanner_key ?? null,
            ruleId: finding.rule_id ?? null,
            // Absent (not null) means not sent: unknown, so not held against it.
            hasContext: finding.context !== null,
            experimental: finding.experimental === true,
          }}
        />

        {/* W18-22: how far this rule has been shown to be right, before
            anyone acts on what it says. */}
        {finding.rule_id && <RulePrecisionSummary ruleId={finding.rule_id} />}
      </section>

      <details className="panel px-4 py-4" data-testid="finding-history-card">
        <summary className={`cursor-pointer ${CARD_TITLE} ${FOCUS_RING}`}>
          History ({(history?.items ?? []).length})
        </summary>
        <ul className="mt-1 flex flex-col gap-1 text-xs" data-testid="finding-history">
          {(history?.items ?? []).map((e, i) => (
            <li key={i}>
              <span className="text-fg-muted">{e.at.slice(0, 10)}</span> {e.from_status ?? 'new'} →{' '}
              {e.to_status}{' '}
              {/* THREE STATES (W16-59). An analysis pass reopening a finding
                    must not look like a colleague doing it — and now that a
                    removed account nulls the actor id, a departed colleague
                    must not look automatic either. The login kept beside the id
                    is what separates them, and a name outlives the account. */}
              <span className="text-fg-faint">
                ({e.automatic ? 'automatic' : (e.actor_login ?? 'by a person')}
                {e.reason ? `: ${e.reason}` : ''})
              </span>
              {/* W20-21 (FND-51): the scan that moved it, so "resolved
                    automatically" names the commit that no longer had it. */}
              {e.scan ? (
                <span className="text-fg-faint" data-testid="finding-history-scan">
                  {' '}
                  {e.to_status === 'resolved' ? 'not seen by' : 'seen again by'} the scan of{' '}
                  <span className="font-mono">{e.scan.commit_sha.slice(0, 7)}</span> on{' '}
                  {day(e.scan.at)}
                </span>
              ) : null}
            </li>
          ))}
          {(history?.items ?? []).length === 0 && (
            <li className="text-fg-muted">No status changes yet.</li>
          )}
        </ul>
      </details>

      {/* W21-01: three rows — what you write, what you do to the status,
            and everything else. One wrapping row of all of them put "Note
            (required)" at a different height from "Dismiss reason" (whose help
            text hangs below it) and broke the buttons across lines at random. */}
      <section aria-labelledby="finding-status-h" className={CARD}>
        <div className="flex items-center justify-between gap-2">
          <h3 id="finding-status-h" className={CARD_TITLE}>
            Status
          </h3>
          <span className="rounded-sm bg-surface-2 px-2 py-1 text-xs font-semibold text-fg">
            {statusLabel(finding.status)}
          </span>
        </div>
        <div className="flex flex-col gap-3" data-testid="finding-triage">
          <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-fg-muted">
              Note (required)
              <input
                className="h-9 w-[28rem] max-w-full panel px-2 py-1 text-sm"
                data-testid="finding-note"
                ref={noteRef}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {/* W20-01 (UX_TODO FND-01): only Confirm and Dismiss existed, both
              always enabled, so "mark fixed", "won't fix" and any reopen could
              not be done from the UI and a dismissed finding answered both
              buttons with a 409. The buttons are now the transitions the
              lifecycle allows from THIS status, and nothing else. */}
            {allowed.includes('dismissed') && (
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                Dismiss reason
                <select
                  className="h-8 panel px-2 py-1 text-sm"
                  data-testid="finding-dismiss-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  {DISMISS_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {DISMISS_REASON_LABEL[r].label}
                    </option>
                  ))}
                </select>
                {/* W20-13 (UX_TODO FND-25): what the chosen reason means. */}
                <span className="max-w-72 text-fg-faint" data-testid="finding-dismiss-reason-help">
                  {isDismissReason(reason) ? DISMISS_REASON_LABEL[reason].help : ''}
                </span>
              </label>
            )}
            {allowed.includes('dismissed') && reason === 'accepted_risk' && (
              <label className="flex flex-col gap-1 text-xs text-fg-muted">
                Review by (required)
                <input
                  type="date"
                  className="panel px-2 py-1 text-sm"
                  data-testid="finding-review-by"
                  min={tomorrow()}
                  value={reviewBy}
                  onChange={(e) => setReviewBy(e.target.value)}
                />
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2" data-testid="finding-actions">
            {allowed.map((to) => {
              const action = FINDING_ACTIONS[to];
              const closing = CLOSING.includes(to);
              const locked = closing && closingLocked;
              const needsReview =
                to === 'dismissed' && reason === 'accepted_risk' && reviewBy === '';
              return (
                <button
                  key={to}
                  type="button"
                  className={to === 'confirmed' ? STATUS_PRIMARY : STATUS_BUTTON}
                  data-testid={action.testId}
                  title={
                    locked
                      ? `${action.hint} Only an admin may do this for a high or critical finding, or one on a pull request that is still open.`
                      : action.hint
                  }
                  disabled={
                    pending === to ||
                    note.trim() === '' ||
                    locked ||
                    (closing && noteTooShort) ||
                    needsReview
                  }
                  aria-busy={pending === to || undefined}
                  onClick={() => {
                    const from = finding.status;
                    const fromReason = finding.dismiss_reason;
                    const fromReviewBy = finding.review_by ?? null;
                    transition.mutate(
                      to === 'dismissed'
                        ? {
                            status: to,
                            note,
                            dismiss_reason: reason,
                            ...(reason === 'accepted_risk' ? { review_by: reviewBy } : {}),
                          }
                        : { status: to, note },
                      {
                        onSuccess: () => {
                          setNote('');
                          setLastChange({
                            findingId: finding.id,
                            from,
                            to,
                            fromReason,
                            fromReviewBy,
                            reason: to === 'dismissed' ? reason : null,
                            undone: false,
                          });
                        },
                      },
                    );
                  }}
                >
                  {pending === to ? action.busy : action.label}
                </button>
              );
            })}
          </div>
        </div>
        {/* A refused write says so where the button is (W17-23). Before this a
            409 — someone else triaged it first, or the row is in a state this
            action cannot leave — vanished, and the panel simply did nothing. */}
        <ErrorNote error={transition.error} testId="finding-action-error" />
        {change && <ChangeMessage change={change} pending={pending} onUndo={undo} />}
        {/* The note is required by the API too — a dismissal with no reason is
            unreviewable six months later, which is exactly when it matters. */}
        {note.trim() === '' && (
          <p className="text-sm text-fg-faint">A note is required before changing status.</p>
        )}
        {allowed.some((to) => CLOSING.includes(to)) && (
          <p className="text-sm text-fg-faint" data-testid="finding-dismiss-rule">
            {closingLocked
              ? "Dismiss and Won't fix: admins only for this finding (high or critical, or raised on a pull request that is still open). Ask an admin, or Confirm it."
              : `Dismiss and Won't fix need a note of at least ${DISMISS_NOTE_MIN} characters${
                  finding.dismiss_requires_admin ? ', and an admin for this finding' : ''
                }.`}
          </p>
        )}
        {/* W20-08 (UX_TODO FND-58): whether waiting for a re-scan will close it. */}
        {(finding.status === 'open' || finding.status === 'confirmed') && (
          <p className="text-sm text-fg-faint" data-testid="finding-auto-close">
            {autoCloseNote(finding)}
          </p>
        )}
      </section>

      <section aria-labelledby="finding-details-h" className={CARD}>
        <h3 id="finding-details-h" className={CARD_TITLE}>
          Details
        </h3>
        {/* W20-13 (UX_TODO FND-23): what a list row would have said around
            it. A link from Chains or Sensitive changes opens this panel with
            no list, and the repository, CVE, KEV, risk and dates were nowhere. */}
        <dl
          className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs sm:grid-cols-[auto_1fr_auto_1fr]"
          data-testid="finding-meta"
        >
          <dt className="text-fg-muted">Repository</dt>
          <dd data-testid="finding-meta-repo">
            {finding.repo.org}/{finding.repo.name}
          </dd>
          {finding.cve_id ? (
            <>
              <dt className="text-fg-muted">CVE</dt>
              <dd className="font-mono" data-testid="finding-meta-cve">
                {finding.cve_id}
                {finding.kev ? (
                  <span className="ml-1 font-sans" data-testid="finding-meta-kev">
                    ! known exploited (CISA KEV)
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          {finding.risk_band ? (
            <>
              <dt className="text-fg-muted">Risk</dt>
              <dd data-testid="finding-meta-risk">
                {RISK_BAND_LABEL[finding.risk_band] ?? finding.risk_band}
                {typeof finding.effective_risk === 'number'
                  ? ` · ${finding.effective_risk.toFixed(1)}`
                  : ''}
              </dd>
            </>
          ) : null}
          <dt className="text-fg-muted">First seen</dt>
          <dd data-testid="finding-meta-first-seen">{day(finding.first_seen_at)}</dd>
          {/* W20-13 (FND-51, part): when a scan last saw it, the evidence a
              resolved finding has for being gone. */}
          <dt className="text-fg-muted">Last seen</dt>
          <dd data-testid="finding-meta-last-seen">
            {day(finding.last_seen_at)}
            {/* W20-21 (FND-51): which scan, at which commit, still saw it. */}
            {finding.last_seen_scan ? (
              <span className="text-fg-muted">
                {' '}
                by the scan of{' '}
                <span className="font-mono">{finding.last_seen_scan.commit_sha.slice(0, 7)}</span>
              </span>
            ) : null}
          </dd>
          {finding.pull_request ? (
            <>
              <dt className="text-fg-muted">Raised on</dt>
              <dd>
                {/* W20-21 (FND-70): the pull request a reviewer may need to block. */}
                <InternalLink
                  to={`/repos/${finding.repo.id}/prs/${finding.pull_request.number}`}
                  className={`text-accent underline-offset-2 hover:underline ${FOCUS_RING}`}
                  testId="finding-pr-link"
                >
                  PR #{finding.pull_request.number}
                </InternalLink>
              </dd>
            </>
          ) : null}
          {finding.file ? (
            <>
              <dt className="text-fg-muted">File</dt>
              <dd>
                {/* W20-13 (FND-70, part): RepoPulse's own page for the file,
                    with its owners, hotspot history and intent. */}
                <InternalLink
                  to={`/repos/${finding.repo.id}/files/${finding.file
                    .split('/')
                    .map(encodeURIComponent)
                    .join('/')}`}
                  className={`text-accent underline-offset-2 hover:underline ${FOCUS_RING}`}
                  testId="finding-file-page"
                >
                  Owners and history of this file
                </InternalLink>
              </dd>
            </>
          ) : null}
        </dl>

        {/* W20-18 (UX_TODO X-08): the tracker issue for this finding, if any. */}
        <ExternalTicket
          findingId={finding.id}
          url={finding.external_ticket_url}
          invalidate={[...invalidate, [FINDING_BY_ID_ENDPOINT]]}
        />
        {/* W20-21 (UX_TODO FND-47): said, rather than left to be discovered. */}
        <p className="text-sm text-fg-faint" data-testid="finding-handoff-note">
          Findings have no assignee in RepoPulse. To hand one to a developer, open a ticket in your
          tracker (Copy review summary gives you the text) and link it above.
        </p>

        {/* W20-21 / W20-25 (UX_TODO FND-63): what crosses between the two tools. */}
        {finding.found_by?.kind === 'imported' && finding.found_by.source === 'code_scanning' && (
          <p className="text-sm text-fg-muted" data-testid="finding-code-scanning-note" role="note">
            Imported from GitHub code scanning. An alert dismissed on GitHub is dismissed here, with
            who dismissed it and why in History; one fixed there is resolved here. Triage here is
            not sent back to GitHub.
          </p>
        )}

        {/* W20-21 (UX_TODO FND-61): a leaked secret closes when it is rotated. */}
        {finding.dimension === 'secrets' && (
          <SecretRotated
            finding={finding}
            invalidate={[...invalidate, queryKeyFor(historyDescriptor), [FINDING_BY_ID_ENDPOINT]]}
          />
        )}

        <div className="flex flex-wrap items-center gap-2">
          {/* Plain text to the clipboard, nothing to the forge (W17-23). A
              review is acted on in a PR thread or a ticket, and this is the
              way there that does not require RepoPulse to write to either. */}
          <button
            type="button"
            className={ACTION_BUTTON}
            data-testid="finding-copy-summary"
            onClick={copySummary}
          >
            {copied === 'copied'
              ? 'Copied'
              : copied === 'failed'
                ? 'Copy failed — select the text instead'
                : 'Copy review summary'}
          </button>
          <button
            type="button"
            className={ACTION_BUTTON}
            data-testid="finding-copy-link"
            onClick={copyLink}
          >
            {linkCopied === 'copied'
              ? 'Link copied'
              : linkCopied === 'failed'
                ? 'Copy failed'
                : 'Copy link'}
          </button>
          {/* To the plan for this finding's repository (W17-24): a link that
              carries the id, and only navigates. */}
          <PlanForRepoLink repoId={finding.repo.id} />
          {/* W20-21 (UX_TODO FND-51): ask the scanner to look again. */}
          {isAdmin && finding.scanner_key && finding.found_by?.kind !== 'imported' && (
            <RescanToVerify repoId={finding.repo.id} scannerKey={finding.scanner_key} />
          )}
          {/* W20-08 (UX_TODO FND-65): an admin turns a finding pattern into a
              rule proposal; it lands proposed and runs nowhere until accepted. */}
          {isAdmin && !proposing && (
            <button
              type="button"
              className={ACTION_BUTTON}
              data-testid="finding-propose-rule"
              onClick={() => setProposing(true)}
            >
              Propose a rule from this finding
            </button>
          )}
          <button
            type="button"
            className={`text-xs text-fg-muted underline underline-offset-2 ${FOCUS_RING}`}
            onClick={onClose}
          >
            Close
          </button>
        </div>
        {proposing && (
          <ProposeRuleForm
            seed={{
              id: finding.id,
              title: finding.title,
              dimension: finding.dimension,
              severity: finding.severity,
              file: finding.file,
              evidence: finding.evidence,
              rule_id: finding.rule_id ?? null,
              context: finding.context ?? null,
            }}
            onClose={() => setProposing(false)}
          />
        )}
      </section>
    </div>
  );
}

/**
 * What the last change did, and how to take it back (W20-03, UX_TODO FND-02).
 *
 * A mis-click on Dismiss used to be reversible only through the API. Undo is
 * offered when the lifecycle has a way back; when it has none (nothing goes
 * from confirmed back to open) the message says so and names what CAN be done,
 * rather than offering a button the API would refuse.
 */
function ChangeMessage({
  change,
  pending,
  onUndo,
}: {
  change: { from: string; to: FindingLifecycleStatus; reason: string | null; undone: boolean };
  pending: string | undefined;
  onUndo: () => void;
}) {
  const target = undoTargetFor(change.from, change.to);
  const fromLabel = statusLabel(change.from).toLowerCase();
  // W20-13 (UX_TODO FND-24): focus moves to the message, so a keyboard or
  // screen-reader user hears what happened and lands next to Undo.
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [change.to, change.undone]);
  return (
    <p
      ref={ref}
      tabIndex={-1}
      className={`text-sm ${FOCUS_RING}`}
      data-testid="finding-change-status"
      role="status"
    >
      {change.undone ? (
        `Undone: the finding is ${fromLabel} again.`
      ) : (
        <>
          {FINDING_DONE_LABEL[change.to]}
          {change.reason ? ` as ${dismissReasonLabel(change.reason).toLowerCase()}` : ''}.{' '}
          {target ? (
            <button
              type="button"
              className="text-accent underline underline-offset-2 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              data-testid="finding-undo"
              disabled={pending === target}
              onClick={onUndo}
            >
              {pending === target ? 'Undoing…' : 'Undo'}
            </button>
          ) : (
            <span className="text-fg-muted" data-testid="finding-no-undo">
              This cannot be undone: the lifecycle has no way from{' '}
              {statusLabel(change.to).toLowerCase()} back to {fromLabel}. If it was a mistake, use{' '}
              {allowedFindingTransitions(change.to)
                .map((t) => FINDING_ACTIONS[t].label)
                .join(' or ')}{' '}
              instead.
            </span>
          )}
        </>
      )}
    </p>
  );
}
