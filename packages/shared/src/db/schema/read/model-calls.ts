import { bigint, boolean, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { workspaces } from '../core/workspaces.js';
import { repos } from '../core/repos.js';

// One row per model call (W30-12): which step asked, how many tokens went each
// way and how long it took. Every call, local or hosted, success or failure;
// the egress audit records only calls that leave the network and holds a
// content digest, which this table never does.
//
// UNKNOWN IS NOT ZERO, as in egress_audit: tokens_in/tokens_out are NULL when
// the provider reported no usage, so Settings can say "not reported" instead of
// showing a model as free.
export const modelCalls = pgTable(
  'model_calls',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    workspaceId: bigint('workspace_id', { mode: 'number' })
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    repoId: bigint('repo_id', { mode: 'number' }).references(() => repos.id, {
      onDelete: 'set null',
    }),
    /** analysis/src/gateway/steps.ts MODEL_CALL_STEPS. */
    step: text('step').notNull(),
    role: text('role'),
    providerId: bigint('provider_id', { mode: 'number' }),
    model: text('model').notNull(),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    durationMs: integer('duration_ms').notNull(),
    ok: boolean('ok').notNull(),
    calledAt: timestamp('called_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('model_calls_workspace_called_idx').on(t.workspaceId, t.calledAt)],
);
