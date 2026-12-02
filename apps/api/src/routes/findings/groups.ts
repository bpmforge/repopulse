import { and, desc, isNull, sql, type SQL } from 'drizzle-orm';
import { read, type Database } from '@repopulse/shared';

// Findings rolled up by rule or by folder (W25-14).
//
// saleor on the Mac (2026-11-06): 34,925 open rule-tier findings beside 85
// from the model-assisted tier. A flat list sorted by risk buries the 85 under
// pages of one rule firing on every file. Grouping turns the first screen into
// "this rule, 9,000 times; that folder, 4,000" with the model-assisted count
// beside each group, and every group expands to its rows through the ordinary
// list with one more filter (`rule_id` or `folder`), so nothing is hidden and
// the counts are the list's own.

export type GroupBy = 'rule' | 'folder';

/** Most groups returned; the rest are summed into `rest` so the counts still add up. */
export const GROUP_LIMIT = 300;

/** The `rule_id` value for findings with no rule (model-raised, most tools). */
export const NO_RULE = 'none';
/** The `folder` value for findings with no file. */
export const NO_FILE = '-';
/** The `folder` value for files at the repository root. */
export const ROOT_FOLDER = '.';

/**
 * A finding's folder: its file's first two directory levels (`apps/api`,
 * `saleor/graphql`), `.` for a root file, `-` for no file. Two levels, not the
 * full directory: on a large repository the full path is one group per
 * directory, thousands of them, which is a list again.
 */
export const folderKey: SQL<string> = sql<string>`case
  when ${read.findings.file} is null or ${read.findings.file} = '' then ${sql.raw(`'${NO_FILE}'`)}
  when strpos(${read.findings.file}, '/') = 0 then ${sql.raw(`'${ROOT_FOLDER}'`)}
  else array_to_string(
    (string_to_array(${read.findings.file}, '/'))[1:least(2, cardinality(string_to_array(${read.findings.file}, '/')) - 1)],
    '/'
  )
end`;

/** The list filter for one folder group: exactly the rows that group counts. */
export function folderFilter(folder: string): SQL {
  return sql`${folderKey} = ${folder}`;
}

/** The list filter for one rule group; `none` is the findings with no rule. */
export function ruleFilter(ruleId: string): SQL | undefined {
  return ruleId === NO_RULE ? isNull(read.findings.ruleId) : undefined;
}

export interface FindingGroup {
  key: string;
  count: number;
  /** How many of them a model raised (the model-assisted tier). */
  model: number;
}

export interface FindingGroups {
  by: GroupBy;
  /** Every finding the filters match: the groups plus `rest`. */
  total: number;
  groups: FindingGroup[];
  /** The groups past GROUP_LIMIT, summed. Zero when every group is listed. */
  rest: { groups: number; count: number; model: number };
}

export async function findingGroups(
  db: Database,
  filters: SQL[],
  by: GroupBy,
): Promise<FindingGroups> {
  const key: SQL<string> =
    by === 'rule'
      ? sql<string>`coalesce(${read.findings.ruleId}, ${sql.raw(`'${NO_RULE}'`)})`
      : folderKey;
  const rows = await db
    .select({
      key,
      count: sql<number>`count(*)::int`,
      model: sql<number>`count(*) filter (where ${read.findings.analysisRunId} is not null)::int`,
    })
    .from(read.findings)
    .where(and(...filters))
    // By position: the key repeated would be a second, unequal expression to
    // Postgres once drizzle binds its parameters.
    .groupBy(sql`1`)
    .orderBy(desc(sql`count(*)`), sql`1`);

  const groups = rows.slice(0, GROUP_LIMIT);
  const tail = rows.slice(GROUP_LIMIT);
  return {
    by,
    total: rows.reduce((n, r) => n + r.count, 0),
    groups,
    rest: {
      groups: tail.length,
      count: tail.reduce((n, r) => n + r.count, 0),
      model: tail.reduce((n, r) => n + r.model, 0),
    },
  };
}
