import { Link } from '@tanstack/react-router';
import { docsUrl } from '../../lib/docs.js';
import { WidgetFrame, frameState } from '../../components/index.js';
import { queryKeyFor, useApiMutation, useApiQuery } from '../../api/useApiQuery.js';
import type { MeContext, UserPrefs } from '../org/contracts.js';
import { CiTokenExpiryNotice } from './CiTokenExpiry.js';

// Setup checklist (W11-02, E1.2). Moved here from routes/setup in W20-17.
//
// For the operator who has the stack running and needs to know which step is
// still outstanding. It reports whether something is SET, never what it is set
// to — a setup screen that echoes secrets back is a credential leak wearing a
// helpful face.
//
// Every row links to the documentation for that step, because "forge
// connection: missing" without a next action is a status light, not help.

interface SetupCheck {
  id: string;
  label: string;
  status: 'ok' | 'missing' | 'unknown';
  detail: string;
  docs: string;
  /** W20-17 (UX_TODO INS-21): the in-app place to do it. */
  action?: { label: string; to: string } | null;
  blocking?: boolean;
}

interface SetupStatus {
  ready: boolean;
  checks: SetupCheck[];
}

interface ConfigVariable {
  name: string;
  scope: string;
  required: boolean;
  purpose: string;
  if_wrong: string;
  default: string | null;
  secret: boolean;
  set: boolean;
}

const STATUS_MARK: Record<SetupCheck['status'], string> = {
  ok: '✓',
  missing: '!',
  // Not a failure: "no webhook has arrived yet" is a fact about history, not
  // about configuration, and rendering it as a fault would send operators
  // hunting for a problem that may not exist.
  unknown: '?',
};

/**
 * Bring back the Overview onboarding checklist once dismissed (W20-17, UX_TODO
 * INS-39). Dismissing it was permanent, with no undo.
 */
function RestoreOnboarding() {
  const ME = { endpoint: '/me/context' } as const;
  const { data: me } = useApiQuery<MeContext>(ME);
  const restore = useApiMutation<UserPrefs, { prefs: UserPrefs }>(
    { endpoint: '/me/prefs', method: 'PATCH' },
    { invalidate: [queryKeyFor(ME)] },
  );
  if (!me?.prefs?.onboardingDismissed) return null;
  return (
    <p className="text-sm text-fg-muted" data-testid="setup-restore-onboarding">
      You dismissed the setup checklist on Overview.{' '}
      <button
        type="button"
        disabled={restore.isPending}
        onClick={() => restore.mutate({ onboardingDismissed: false })}
        className="text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        data-testid="setup-restore-onboarding-button"
      >
        {restore.isSuccess ? 'Shown again on Overview' : 'Show it again'}
      </button>
    </p>
  );
}

/**
 * The summary line (W20-17, UX_TODO INS-21): how many steps are left, and
 * whether the install itself is ready. The API's `ready` flag was never shown.
 */
export function setupSummary(status: { ready: boolean; checks: { status: string }[] }): string {
  const left = status.checks.filter((c) => c.status === 'missing').length;
  const head = status.ready
    ? 'The install is ready to use.'
    : 'The install is not ready yet: a required step below is not done.';
  if (left === 0) return `${head} Nothing left to do.`;
  return `${head} ${left} step${left === 1 ? '' : 's'} left.`;
}

/**
 * Setup checklist, rendered inside Settings (W20-17, UX_TODO ADM-20, INS-19):
 * under the admin layout it keeps the Settings tabs and the rail highlight,
 * and members get the layout's ask-an-admin copy instead of two 403 frames.
 */
export function SetupChecklist({ linkActions = true }: { linkActions?: boolean } = {}) {
  const status = useApiQuery<SetupStatus>({ endpoint: '/setup/status' });
  const config = useApiQuery<{ variables: ConfigVariable[] }>({ endpoint: '/setup/config' });

  const checks = status.data?.checks ?? [];
  const variables = config.data?.variables ?? [];

  return (
    <div className="flex flex-col gap-4" data-testid="setup">
      <p className="text-base text-fg-muted">
        Which install steps are done and which configuration is set — never the values.
      </p>
      {status.data ? (
        <p
          className={`text-sm ${status.data.ready ? 'text-fg' : 'text-warn'}`}
          role="status"
          data-testid="setup-summary"
        >
          {setupSummary(status.data)}
        </p>
      ) : null}

      <WidgetFrame
        title="Checklist"
        state={frameState({
          isLoading: status.isLoading,
          isError: status.isError,
          isEmpty: checks.length === 0,
        })}
        {...(status.error ? { errorMessage: status.error.message } : {})}
        emptyMessage="No setup checks could be run."
        testId="setup-checklist"
      >
        {/* W28-05 (LW-4): the checks on one connected track, done ones joined in accent. */}
        <ul className="track-v flex flex-col gap-4 text-sm">
          {checks.map((check) => (
            <li
              key={check.id}
              className="flex flex-col gap-1"
              data-testid={`setup-${check.id}`}
              data-done={check.status === 'ok' ? 'true' : undefined}
            >
              <div className="flex min-h-6 items-center gap-2">
                <span
                  className={`track-mark ${check.status === 'missing' ? 'border-warn text-warn' : check.status === 'unknown' ? 'text-fg-muted' : ''}`}
                  aria-label={
                    check.status === 'ok'
                      ? 'done'
                      : check.status === 'missing'
                        ? 'not done'
                        : 'not known yet'
                  }
                  data-testid={`setup-${check.id}-status`}
                >
                  {STATUS_MARK[check.status]}
                </span>
                <span className="font-medium">{check.label}</span>
              </div>
              <span className="text-xs text-fg-muted">{check.detail}</span>
              {check.action && check.status !== 'ok' ? (
                linkActions ? (
                  <Link
                    to={check.action.to as never}
                    className="inline-flex min-h-6 items-center self-start text-xs text-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    data-testid={`setup-action-${check.id}`}
                  >
                    {check.action.label} →
                  </Link>
                ) : (
                  <a
                    href={check.action.to}
                    className="inline-flex min-h-6 items-center self-start text-xs text-accent"
                    data-testid={`setup-action-${check.id}`}
                  >
                    {check.action.label} →
                  </a>
                )
              ) : null}
              {/* W16-24: this was plain text. A checklist that tells a stuck
                  operator to "See docs/INSTALL.md#connect-your-forge" and gives
                  them nothing to click is a dead end — and on a container
                  install there is no repository checkout to open it from at
                  all. */}
              <a
                href={docsUrl(check.docs)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-6 items-center self-start text-xs text-fg-muted underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                data-testid={`setup-doc-${check.id ?? check.docs}`}
              >
                See {check.docs}
              </a>
            </li>
          ))}
        </ul>
      </WidgetFrame>

      <RestoreOnboarding />

      {/* W20-15 (UX_TODO X-19): a token about to expire is a setup step due. */}
      <CiTokenExpiryNotice />

      <WidgetFrame
        title="Configuration"
        state={frameState({
          isLoading: config.isLoading,
          isError: config.isError,
          isEmpty: variables.length === 0,
        })}
        {...(config.error ? { errorMessage: config.error.message } : {})}
        emptyMessage="No configuration reference available."
        testId="setup-config"
      >
        <p className="mb-2 text-sm text-fg-muted">
          Whether each variable is set — never its value. Full reference, including what breaks when
          one is wrong, is in docs/CONFIG.md.
        </p>
        {/* W26-04 (UI-31): seventy rows inline buried the few that matter.
            Required and set variables first; the rest, all on their
            defaults, behind one disclosure. */}
        <ConfigTable
          label="Configuration variables"
          variables={variables.filter((v) => v.required || v.set)}
        />
        {variables.some((v) => !v.required && !v.set) && (
          <details className="mt-3" data-testid="setup-config-defaults">
            <summary className="cursor-pointer text-xs text-fg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
              Show the {variables.filter((v) => !v.required && !v.set).length} variables left on
              their defaults (all {variables.length})
            </summary>
            <div className="mt-2">
              <ConfigTable
                label="Configuration variables on their defaults"
                variables={variables.filter((v) => !v.required && !v.set)}
              />
            </div>
          </details>
        )}
      </WidgetFrame>
    </div>
  );
}

function ConfigTable({
  label,
  variables,
}: {
  label: string;
  variables: { name: string; required: boolean; set: boolean; secret?: boolean; purpose: string }[];
}) {
  return (
    // Focusable and labelled: a scrollable region that cannot be reached by
    // keyboard is an axe violation and, more to the point, a table a keyboard
    // user cannot read the right-hand side of.
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      <table className="table-plain table-roomy w-full text-left text-xs">
        <thead className="text-fg-muted">
          <tr>
            <th scope="col" className="py-1">
              Variable
            </th>
            <th scope="col" className="py-1">
              Required
            </th>
            <th scope="col" className="py-1">
              Set
            </th>
            <th scope="col" className="py-1">
              Purpose
            </th>
          </tr>
        </thead>
        <tbody>
          {variables.map((variable) => (
            <tr key={variable.name} className="border-t border-border">
              <th scope="row" className="py-1 font-mono font-normal">
                {variable.name}
                {variable.secret ? <span title="secret — never shown"> 🔒</span> : null}
              </th>
              <td className="py-1">{variable.required ? 'yes' : 'no'}</td>
              <td className="py-1" data-testid={`config-${variable.name}-set`}>
                {variable.set ? 'yes' : variable.required ? 'NO' : 'no (default)'}
              </td>
              <td className="py-1 text-fg-muted">{variable.purpose}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
