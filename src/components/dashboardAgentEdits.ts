/**
 * The Assistant's dashboard edits (QUE-109): the agent's `edit_dashboard` tool returns validated
 * ops; this module turns them into BlockNote blocks and applies them through a small editor
 * interface. Charts and live values come from the agent's own query results (by resultId), which
 * the chat stream records as they arrive; their SQL stays in chart rows, never in the text.
 */
import { buildChartBlockInput, type ChartPayload } from "./dashboardEditorController";
import { mapGeneratedParams } from "../utils/sqlParams";
import { LIVE_VALUE_TYPE, type LiveValueFormat, type LiveValueInsert } from "./liveValue";

export type EditValue = {
  resultId: string;
  field: string;
  format: LiveValueFormat;
  currency?: string;
  label?: string;
};
export type EditLeaf =
  | { type: "heading"; id?: string; level?: number; text: string }
  | { type: "paragraph"; id?: string; text: string; values?: Record<string, EditValue> }
  | { type: "chart"; id?: string; resultId: string };
export type EditBlock = EditLeaf | { type: "columns"; id?: string; columns: EditLeaf[][] };
export type EditOp =
  | { op: "insert"; after?: string; blocks: EditBlock[] }
  | { op: "update"; id: string; block: EditLeaf }
  | { op: "remove"; id: string };

/** What a query result of this conversation can become: a chart, a live value, or both. */
export type RecordedResult = {
  chart?: ChartPayload;
  query?: { sql: string; sqlParams: Record<string, unknown>; queryId?: string; datasourceId: string };
};

/**
 * Query results the agent can place, by resultId. Filled from the chat stream's tool results;
 * `extras` adds what the panel knows about the turn (question, preview tenant, tenant column).
 */
export class ResultRegistry {
  private readonly results = new Map<string, RecordedResult>();

  get(resultId: string): RecordedResult | undefined {
    return this.results.get(resultId);
  }

  record(toolName: string, result: Record<string, unknown>, extras: Partial<ChartPayload> = {}) {
    const resultId = typeof result.resultId === "string" ? result.resultId : "";
    if (!resultId) return;
    const sql = typeof result.sql === "string" ? result.sql : "";
    const queryId = typeof result.queryId === "string" ? result.queryId : undefined;
    const datasourceId = idOf(result.datasource);
    const sqlParams = paramsOf(result.params);
    const entry = this.results.get(resultId) ?? {};
    if (toolName === "run_sql" && datasourceId && (sql || queryId)) {
      entry.query = { sql, sqlParams, queryId, datasourceId };
    }
    if (toolName === "generate_visualization" && (result.jsonRenderSpec || result.spec)) {
      const datasourceIds = datasourceId ? [datasourceId] : entry.query ? [entry.query.datasourceId] : [];
      entry.chart = {
        chartSpec: result.spec ?? undefined,
        jsonRenderSpec: result.jsonRenderSpec ?? undefined,
        rationale: typeof result.rationale === "string" ? result.rationale : undefined,
        sql: sql || entry.query?.sql,
        queryId: queryId ?? entry.query?.queryId,
        sqlParams: Object.keys(sqlParams).length ? sqlParams : (entry.query?.sqlParams ?? {}),
        datasourceIds,
        resultId,
        ...extras,
      };
    }
    this.results.set(resultId, entry);
  }

  /**
   * Fallbacks from an edit_dashboard result: the stored query and a default chart of each
   * result it used. They fill only what the chat stream did not show (e.g. after a reload).
   */
  recordEditResults(results: unknown, extras: Partial<ChartPayload> = {}) {
    if (!results || typeof results !== "object") return;
    for (const [resultId, raw] of Object.entries(results as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object") continue;
      const placeable = raw as { sql?: unknown; queryId?: unknown; params?: unknown; datasourceId?: unknown; spec?: unknown };
      const sql = typeof placeable.sql === "string" ? placeable.sql : "";
      const queryId = typeof placeable.queryId === "string" && placeable.queryId ? placeable.queryId : undefined;
      const datasourceId = typeof placeable.datasourceId === "string" ? placeable.datasourceId : "";
      if (!sql || !datasourceId) continue;
      const entry = this.results.get(resultId) ?? {};
      const sqlParams = paramsOf(placeable.params);
      entry.query ??= { sql, sqlParams, datasourceId };
      // The server knows the stored query behind its results; the stream may not have carried it.
      entry.query.queryId ??= queryId;
      if (!entry.chart && placeable.spec && typeof placeable.spec === "object") {
        entry.chart = { chartSpec: placeable.spec, sql, sqlParams, queryId, datasourceIds: [datasourceId], resultId, ...extras };
      } else if (entry.chart) {
        entry.chart.queryId ??= queryId;
      }
      this.results.set(resultId, entry);
    }
  }
}

function idOf(value: unknown): string | undefined {
  const id = value && typeof value === "object" ? (value as { id?: unknown }).id : undefined;
  return typeof id === "string" && id ? id : undefined;
}

/** Bind values as blocks hold them: `[{name, value}]` from the API, or an already keyed record. */
function paramsOf(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return mapGeneratedParams(value) ?? {};
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** The editor operations the edits need (BlockNote's, or a fake in tests). */
export interface AgentEditTarget {
  document: ReadonlyArray<DocBlock>;
  getBlock(id: string): DocBlock | undefined;
  insertBlocks(blocks: PartialBlock[], referenceId: string, placement: "before" | "after"): void;
  updateBlock(id: string, update: PartialBlock): void;
  removeBlocks(ids: string[]): void;
  /** Swap a chart block's chart, keeping the block (its id and place). */
  replaceChart(id: string, payload: ChartPayload): boolean;
  /** Store a live value's row; returns the inline node. */
  liveValue(insert: LiveValueInsert): Promise<Record<string, unknown>>;
}

export type DocBlock = {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: DocBlock[];
};
export type PartialBlock = {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: PartialBlock[];
};

export class AgentEditError extends Error {}

/** Paragraph text with {{name}} placeholders → inline content with live value nodes. */
async function paragraphContent(
  leaf: Extract<EditLeaf, { type: "paragraph" }>,
  registry: ResultRegistry,
  target: AgentEditTarget,
  preview: Partial<ChartPayload>,
): Promise<unknown[]> {
  const content: unknown[] = [];
  const rows = new Map<string, Promise<Record<string, unknown>>>();
  let last = 0;
  for (const match of leaf.text.matchAll(/\{\{([A-Za-z0-9_]+)\}\}/g)) {
    if (match.index! > last) content.push({ type: "text", text: leaf.text.slice(last, match.index), styles: {} });
    last = match.index! + match[0].length;
    const value = leaf.values?.[match[1]!];
    const query = value ? registry.get(value.resultId)?.query : undefined;
    if (!value || !query) throw new AgentEditError(`No query result for {{${match[1]}}}.`);
    // One row per result, column and format; a currency is part of the format.
    const key = [value.resultId, value.field, value.format, value.currency ?? ""].join("\u0000");
    if (!rows.has(key)) {
      rows.set(
        key,
        target.liveValue({
          source: { query: { title: value.label || value.field, ...query } },
          field: value.field,
          format: value.format,
          currency: value.currency,
          label: value.label,
          previewTenantId: preview.previewTenantId,
        }),
      );
    }
    const node = await rows.get(key)!;
    content.push({ ...node, props: { ...(node.props as object), label: value.label ?? "" } });
  }
  if (last < leaf.text.length) content.push({ type: "text", text: leaf.text.slice(last), styles: {} });
  return content;
}

async function leafBlock(
  leaf: EditLeaf,
  registry: ResultRegistry,
  target: AgentEditTarget,
  preview: Partial<ChartPayload>,
): Promise<PartialBlock> {
  if (leaf.type === "heading") {
    return { id: leaf.id, type: "heading", props: { level: leaf.level ?? 2 }, content: leaf.text };
  }
  if (leaf.type === "paragraph") {
    return { id: leaf.id, type: "paragraph", content: await paragraphContent(leaf, registry, target, preview) };
  }
  const chart = registry.get(leaf.resultId)?.chart;
  // New charts preview as the panel's tenant, like charts added from the chat.
  const input = chart ? buildChartBlockInput({ ...chart, ...preview }) : null;
  if (!input) throw new AgentEditError(`No chart for result ${leaf.resultId}.`);
  return { id: leaf.id, ...input };
}

async function editBlock(
  block: EditBlock,
  registry: ResultRegistry,
  target: AgentEditTarget,
  preview: Partial<ChartPayload>,
): Promise<PartialBlock> {
  if (block.type !== "columns") return leafBlock(block, registry, target, preview);
  const columns: PartialBlock[] = [];
  for (const column of block.columns) {
    const children: PartialBlock[] = [];
    for (const leaf of column) children.push(await leafBlock(leaf, registry, target, preview));
    columns.push({ type: "column", children });
  }
  return { id: block.id, type: "columnList", children: columns };
}

/**
 * Apply one edit_dashboard result. Safe to repeat (the stream can deliver a result twice): a
 * block that already exists is not inserted again, a removed block stays removed.
 * `preview` carries the admin's preview tenant and tenant column for new charts and values.
 */
export async function applyAgentEdits(
  target: AgentEditTarget,
  ops: EditOp[],
  registry: ResultRegistry,
  preview: Partial<ChartPayload> = {},
): Promise<void> {
  for (const op of ops) {
    if (op.op === "remove") {
      if (target.getBlock(op.id)) target.removeBlocks([op.id]);
      continue;
    }
    if (op.op === "update") {
      const existing = target.getBlock(op.id);
      if (!existing) throw new AgentEditError(`Block ${op.id} is gone.`);
      if (op.block.type === "chart") {
        const chart = registry.get(op.block.resultId)?.chart;
        if (!chart || !target.replaceChart(op.id, { ...chart, ...preview })) {
          throw new AgentEditError(`Could not update chart ${op.id}.`);
        }
        continue;
      }
      const block = await leafBlock(op.block, registry, target, preview);
      target.updateBlock(op.id, { type: block.type, props: block.props, content: block.content });
      continue;
    }
    const fresh = op.blocks.filter((block) => !block.id || !target.getBlock(block.id));
    if (fresh.length === 0) continue;
    const blocks: PartialBlock[] = [];
    for (const block of fresh) {
      blocks.push(await editBlock(block, registry, target, preview));
    }
    const reference = op.after && target.getBlock(op.after) ? op.after : target.document.at(-1)?.id;
    if (!reference) throw new AgentEditError("The document is empty.");
    target.insertBlocks(blocks, reference, "after");
  }
}

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item: { type?: string; text?: string; props?: Record<string, unknown>; content?: unknown }) => {
      if (item?.type === "text") return item.text ?? "";
      if (item?.type === LIVE_VALUE_TYPE) return `{{live value: ${String(item.props?.label || item.props?.field || "value")}}}`;
      if (item?.type === "link") return inlineText(item.content);
      return "";
    })
    .join("");
}

export type OutlineBlock = {
  id: string;
  type: string;
  text?: string;
  level?: number;
  title?: string;
  kind?: string | null;
  children?: OutlineBlock[];
};

/** The document as the agent sees it (ids, text, chart titles, columns). Empty paragraphs are skipped. */
export function documentOutline(blocks: ReadonlyArray<DocBlock>): OutlineBlock[] {
  const out: OutlineBlock[] = [];
  for (const block of blocks) {
    const children = block.children?.length ? documentOutline(block.children) : undefined;
    if (block.type === "chart" || block.type === "json-render-chart") {
      const title = typeof block.props?.title === "string" ? block.props.title : "";
      out.push({ id: block.id, type: block.type, title: title.slice(0, 300) });
      continue;
    }
    const text = inlineText(block.content).slice(0, 500);
    if (block.type === "paragraph" && !text.trim() && !children) continue;
    out.push({
      id: block.id,
      type: block.type,
      ...(text ? { text } : {}),
      ...(block.type === "heading" && typeof block.props?.level === "number" ? { level: block.props.level } : {}),
      ...(children ? { children } : {}),
    });
  }
  return out;
}
