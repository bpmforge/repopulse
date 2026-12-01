import { Link } from '@tanstack/react-router';
import { useInbox } from '../me/Inbox.js';
import { expiryWords } from './CiTokenExpiry.js';
import { connectionLabel } from './Connections.js';

// Forge token owner and expiry (W20-25, UX_TODO ADM-50; W20_DECISIONS_2 row 4).
//
// A personal token that expires stops ingestion, and nothing said so before
// it happened. The API reads the owner and expiry from the forge at connect
// time; the Connections table shows them, and from 14 days before expiry
// admins see this banner on every screen and a notice in their inbox. Members
// get neither: the API lists expiring tokens to admins only.

/** The warning for admins (W28-05: a Next-actions card). Renders nothing for members or when no token is due. */
export function ForgeTokenBanner() {
  const { data } = useInbox();
  const due = data?.expiring_tokens ?? [];
  if (due.length === 0) return null;
  const first = due[0]!;
  const expired = Date.parse(first.expires_at) <= Date.now();
  return (
    // W28-05 (LW-3, banner blindness): a card with a real button, first in
    // Next actions on the Overview, plus a dot on Settings and the inbox item,
    // instead of a strip above every page.
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-md border border-warn/60 bg-warn/10 px-4 py-3 text-sm text-fg"
      data-testid="forge-token-banner"
    >
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warn" />
      <span className="min-w-0 flex-1 basis-64">
        <strong>
          {due.length === 1
            ? `The ${connectionLabel(first.provider, first.base_url)} token${first.owner ? ` (${first.owner})` : ''} ${expiryWords(first.expires_at)}.`
            : `${due.length} forge tokens expire within 14 days or have expired.`}
        </strong>{' '}
        {expired || due.length > 1
          ? 'Syncing stops when a token expires. '
          : 'Syncing stops when it expires. '}
        Create a new token on the forge, then replace it in Settings → Connections.
      </span>
      <Link
        to={'/admin' as never}
        className="inline-flex h-8 shrink-0 items-center rounded-md border border-border bg-surface px-3 text-sm hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        data-testid="forge-token-banner-link"
      >
        Replace token
      </Link>
    </div>
  );
}
