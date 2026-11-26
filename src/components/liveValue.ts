/**
 * Live value: one number from a query result, shown inside text ("4 of 155 workspaces…").
 *
 * The document holds only a reference to a dashboard chart row (sdk_charts, `savedChartId`),
 * the column to show and its format. The row holds the SQL, so the API decides what runs and
 * binds the tenant from the caller's token, exactly as for chart blocks (QUE-90/91). Rows are
 * created when the value is inserted, so a live value never carries SQL, not even unsaved.
 */
import {
  createDashboardChartRow,
  type ChartWrite,
  type DashboardChartsClient,
} from "./dashboardCharts";
import type { BlockSqlPayload } from "./blocks/runBlockSql";
import { formatValue } from "../utils/formatters";

export const LIVE_VALUE_TYPE = "liveValue";

export const LIVE_VALUE_FORMATS = ["number", "percent", "currency", "date"] as const;
export type LiveValueFormat = (typeof LIVE_VALUE_FORMATS)[number];

/** What a live value node stores in the document. */
export interface LiveValueProps {
  savedChartId: string;
  /** Column to show; empty = the first column. */
  field: string;
  format: LiveValueFormat;
  /** ISO currency code for `currency`; empty = USD. */
  currency: string;
  /** What the number is ("Active workspaces"); shown on hover. */
  label: string;
  /**
   * Admin editor only: the tenant a customer dashboard is previewed as (like a chart block's).
   * Embedded runs ignore it; the API binds the tenant from the token.
   */
  previewTenantId: string;
}

/** A query to store as a live value's row. `sql` is only accepted from admins. */
export interface LiveValueQuery {
  title: string;
  sql?: string;
  sqlParams?: Record<string, unknown> | null;
  /** Server-stored query; the only thing a tenant (embedded editor) can store a row from. */
  queryId?: string;
  datasourceId: string;
}

export type LiveValueRowInput = LiveValueQuery & {
  field: string;
  format: LiveValueFormat;
  currency?: string;
};

/** A live value to put in the document: an existing row to share, or a query to store one for. */
export interface LiveValueInsert {
  source: { savedChartId: string } | { query: LiveValueQuery };
  field: string;
  format: LiveValueFormat;
  currency?: string;
  label?: string;
  /** Admin preview tenant; see `LiveValueProps.previewTenantId`. */
  previewTenantId?: string;
}

/**
 * The row id a new live value points at: a shared row as is, else a row stored for its query.
 * Throws when the query cannot be stored (no client: the dashboard was never saved).
 */
export async function resolveLiveValueRow(
  client: DashboardChartsClient | undefined,
  insert: LiveValueInsert,
): Promise<string> {
  if ("savedChartId" in insert.source) return insert.source.savedChartId;
  if (!client) throw new Error("Save the dashboard before adding live values.");
  return createLiveValueRow(client, {
    ...insert.source.query,
    title: insert.label || insert.source.query.title,
    field: insert.field,
    format: insert.format,
    currency: insert.currency,
  });
}

/** The inline node for a stored live value. */
export function liveValueNode(savedChartId: string, insert: Omit<LiveValueInsert, "source">) {
  return {
    type: LIVE_VALUE_TYPE,
    props: {
      savedChartId,
      field: insert.field,
      format: insert.format,
      currency: insert.format === "currency" ? insert.currency || "USD" : "",
      label: insert.label ?? "",
      previewTenantId: insert.previewTenantId ?? "",
    },
  };
}

export function isLiveValueFormat(value: unknown): value is LiveValueFormat {
  return typeof value === "string" && (LIVE_VALUE_FORMATS as readonly string[]).includes(value);
}

/** Run-sql body: the row id and nothing the server would have to trust. */
export function liveValueRunPayload(
  savedChartId: string,
  dashboardId?: string,
  previewTenantId?: string,
): BlockSqlPayload {
  const preview = previewTenantId?.trim();
  return {
    chart_id: savedChartId,
    datasourceIds: [],
    ...(dashboardId ? { dashboardId } : {}),
    ...(preview ? { previewTenantId: preview } : {}),
  };
}

export type PickedLiveValue = { state: "value"; value: unknown } | { state: "empty" };

/** The value to show: `field` of the first row, else its first column. */
export function pickLiveValue(
  rows: Array<Record<string, unknown>>,
  fields: string[],
  field: string,
): PickedLiveValue {
  const row = rows[0];
  if (!row) return { state: "empty" };
  const columns = fields.length > 0 ? fields : Object.keys(row);
  const column = field && columns.includes(field) ? field : columns[0];
  if (column === undefined) return { state: "empty" };
  return { state: "value", value: row[column] };
}

/** Percent takes percent points (12.5 → 12.5 %), like the metric chart. */
export function formatLiveValue(
  value: unknown,
  { format, currency }: { format: LiveValueFormat; currency?: string },
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (format === "date") {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? String(value) : formatValue(value, { style: "date" });
  }
  const number = typeof value === "number" ? value : Number(value);
  if (typeof value === "boolean" || !Number.isFinite(number)) return String(value);
  if (format === "percent") return formatValue(number, { style: "percent", maximumFractionDigits: 1 });
  if (format === "currency") return formatValue(number, { style: "currency", currency: currency || "USD" });
  return formatValue(number, { style: "number" });
}

/** The row behind a live value: a metric spec naming the column and format, plus the query. */
export function liveValueRowWrite(input: LiveValueRowInput, tenantOwned: boolean): ChartWrite | null {
  const sql = input.sql?.trim() ?? "";
  const queryId = input.queryId?.trim() ?? "";
  if (!input.datasourceId) return null;
  const title = input.title.trim() || "Live value";
  const base = {
    title,
    spec: {
      kind: "metric",
      title,
      encoding: {
        valueField: {
          field: input.field,
          label: title,
          format: {
            style: input.format,
            ...(input.format === "currency" ? { currency: input.currency || "USD" } : {}),
          },
        },
      },
    },
    datasource_id: input.datasourceId,
  };
  if (tenantOwned) return queryId ? { ...base, query_id: queryId } : null;
  if (!sql) return queryId ? { ...base, query_id: queryId } : null;
  return { ...base, sql, sql_params: input.sqlParams ?? {} };
}

/** Store a live value's row; returns the row id for the node's `savedChartId`. */
export async function createLiveValueRow(
  client: DashboardChartsClient,
  input: LiveValueRowInput,
): Promise<string> {
  const write = liveValueRowWrite(input, client.tenantOwned);
  if (!write) {
    throw new Error(
      client.tenantOwned
        ? "A live value needs a stored query (pick a chart or ask the Assistant)."
        : "A live value needs a query and a datasource.",
    );
  }
  const row = await createDashboardChartRow(client, write);
  if (!row?.id) throw new Error("The live value was not stored.");
  return row.id;
}

type ChartBlockLike = { type: string; props?: Record<string, unknown> };

function firstDatasource(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    const ids = JSON.parse(raw);
    return Array.isArray(ids) && typeof ids[0] === "string" ? ids[0] : "";
  } catch {
    return "";
  }
}

function parseParams(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Where a live value taken from a chart block gets its row: a saved chart shares its row;
 * an unsaved one gives its query for a row of the live value's own.
 */
export function liveValueSourceFromChartBlock(
  block: ChartBlockLike,
): { savedChartId: string } | { query: LiveValueQuery } | null {
  const props = block.props ?? {};
  const saved = typeof props.savedChartId === "string" ? props.savedChartId.trim() : "";
  if (saved) return { savedChartId: saved };
  const datasourceId = firstDatasource(props.datasourceIds);
  const sql = typeof props.sql === "string" ? props.sql : "";
  const queryId = typeof props.queryId === "string" ? props.queryId : "";
  if (!datasourceId || (!sql && !queryId)) return null;
  return {
    query: {
      title: typeof props.title === "string" ? props.title : "",
      sql,
      sqlParams: parseParams(props.sqlParams),
      queryId,
      datasourceId,
    },
  };
}

type DocBlock = {
  id?: unknown;
  type: string;
  content?: unknown;
  children?: DocBlock[];
};

export type LiveValueSummary = LiveValueProps & { blockId: string };

function liveValuePropsOf(raw: Record<string, unknown> | undefined): LiveValueProps {
  const props = raw ?? {};
  const text = (key: string) => (typeof props[key] === "string" ? (props[key] as string) : "");
  return {
    savedChartId: text("savedChartId"),
    field: text("field"),
    format: isLiveValueFormat(props.format) ? props.format : "number",
    currency: text("currency"),
    label: text("label"),
    previewTenantId: text("previewTenantId"),
  };
}

/** Live values in document order, with the block that holds each (nested in columns too). */
export function collectLiveValues(blocks: ReadonlyArray<DocBlock>): LiveValueSummary[] {
  const found: LiveValueSummary[] = [];
  for (const block of blocks) {
    if (Array.isArray(block.content) && typeof block.id === "string") {
      for (const item of block.content as Array<{ type?: string; props?: Record<string, unknown> }>) {
        if (item?.type === LIVE_VALUE_TYPE) found.push({ blockId: block.id, ...liveValuePropsOf(item.props) });
      }
    }
    if (Array.isArray(block.children)) found.push(...collectLiveValues(block.children));
  }
  return found;
}
