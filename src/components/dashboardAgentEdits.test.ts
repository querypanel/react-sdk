import { describe, expect, it, vi } from "vitest";
import {
  AgentEditError,
  ResultRegistry,
  applyAgentEdits,
  documentOutline,
  type AgentEditTarget,
  type DocBlock,
  type PartialBlock,
} from "./dashboardAgentEdits";
import { liveValueNode, type LiveValueInsert } from "./liveValue";

const DS = "ds-1";
const KPI = "r-kpi";
const TREND = "r-trend";
const MONTHLY = "r-monthly";

function registry() {
  const r = new ResultRegistry();
  r.record("run_sql", {
    resultId: KPI,
    sql: "SELECT count(*) AS total, countIf(active) AS active FROM w",
    params: [{ name: "tenant_id", value: "acme" }],
    queryId: "q-kpi",
    datasource: { id: DS },
  });
  for (const [id, title] of [
    [TREND, "Weekly signups"],
    [MONTHLY, "Monthly signups"],
  ] as const) {
    r.record("run_sql", { resultId: id, sql: `SELECT ${id}`, datasource: { id: DS } });
    r.record("generate_visualization", {
      resultId: id,
      sql: `SELECT ${id}`,
      datasource: { id: DS },
      spec: { kind: "chart", title, encoding: { chartType: "line" } },
    });
  }
  return r;
}

/** An in-memory editor with BlockNote's tree semantics for the operations the edits use. */
function fakeEditor(initial: DocBlock[]) {
  let doc: DocBlock[] = structuredClone(initial);
  let next = 0;
  const rows: LiveValueInsert[] = [];
  const withIds = (block: PartialBlock): DocBlock => ({
    ...block,
    id: block.id ?? `auto-${next++}`,
    children: (block.children ?? []).map(withIds),
  });
  const find = (list: DocBlock[], id: string): { list: DocBlock[]; index: number } | null => {
    for (let index = 0; index < list.length; index += 1) {
      if (list[index]!.id === id) return { list, index };
      const nested = find(list[index]!.children ?? [], id);
      if (nested) return nested;
    }
    return null;
  };
  const target: AgentEditTarget = {
    get document() {
      return doc;
    },
    getBlock: (id) => {
      const hit = find(doc, id);
      return hit ? hit.list[hit.index] : undefined;
    },
    insertBlocks: (blocks, referenceId, placement) => {
      const hit = find(doc, referenceId)!;
      hit.list.splice(hit.index + (placement === "after" ? 1 : 0), 0, ...blocks.map(withIds));
    },
    updateBlock: (id, update) => {
      const hit = find(doc, id)!;
      hit.list[hit.index] = { ...hit.list[hit.index]!, ...update, id } as DocBlock;
    },
    removeBlocks: (ids) => {
      for (const id of ids) {
        const hit = find(doc, id);
        if (hit) hit.list.splice(hit.index, 1);
      }
    },
    replaceChart: (id, payload) => {
      const hit = find(doc, id)!;
      hit.list[hit.index] = { ...hit.list[hit.index]!, props: { ...hit.list[hit.index]!.props, title: (payload.chartSpec as any).title, sql: payload.sql } };
      return true;
    },
    liveValue: vi.fn(async (insert: LiveValueInsert) => {
      rows.push(insert);
      return liveValueNode(`row-${rows.length}`, insert);
    }),
  };
  return { target, rows, reset: (d: DocBlock[]) => (doc = d) };
}

const startDoc: DocBlock[] = [{ id: "p0", type: "paragraph", content: [], children: [] }];

describe("applyAgentEdits", () => {
  it("builds headings, a KPI row in columns with live values, and a chart, with no SQL in the text", async () => {
    const { target, rows } = fakeEditor(startDoc);
    await applyAgentEdits(
      target,
      [
        {
          op: "insert",
          blocks: [
            { type: "heading", id: "title", level: 1, text: "Customer health" },
            {
              type: "columns",
              id: "kpis",
              columns: [
                [{ type: "paragraph", id: "k1", text: "{{active}} active", values: { active: { resultId: KPI, field: "active", format: "number", label: "Active" } } }],
                [{ type: "paragraph", id: "k2", text: "{{total}} workspaces", values: { total: { resultId: KPI, field: "total", format: "number" } } }],
              ],
            },
          ],
        },
        { op: "insert", after: "kpis", blocks: [{ type: "heading", id: "h-trend", text: "Signups" }, { type: "chart", id: "trend", resultId: TREND }] },
      ],
      registry(),
      { previewTenantId: "acme", tenantFieldName: "tenant_id" },
    );

    const doc = target.document;
    expect(doc.map((b) => b.id)).toEqual(["p0", "title", "kpis", "h-trend", "trend"]);
    expect(doc[2]!.type).toBe("columnList");
    expect(doc[2]!.children!.map((c) => c.type)).toEqual(["column", "column"]);
    const k1 = doc[2]!.children![0]!.children![0]!;
    expect(k1.content).toEqual([
      expect.objectContaining({ type: "liveValue", props: expect.objectContaining({ savedChartId: "row-1", field: "active", label: "Active", previewTenantId: "acme" }) }),
      { type: "text", text: " active", styles: {} },
    ]);
    // Each live value stores its row from the run_sql query, previewed as the panel's tenant.
    expect(rows[0]).toMatchObject({
      source: { query: { sql: expect.stringContaining("SELECT count"), queryId: "q-kpi", datasourceId: DS } },
      field: "active",
      previewTenantId: "acme",
    });
    expect(JSON.stringify(k1.content)).not.toContain("SELECT");
    expect(doc[4]).toMatchObject({ type: "chart", props: expect.objectContaining({ title: "Weekly signups", previewTenantId: "acme", tenantFieldName: "tenant_id" }) });
  });

  it("updates a chart in place and keeps its block", async () => {
    const { target } = fakeEditor([...startDoc, { id: "trend", type: "chart", props: { title: "Weekly signups" } }]);
    await applyAgentEdits(target, [{ op: "update", id: "trend", block: { type: "chart", resultId: MONTHLY } }], registry());
    expect(target.document.map((b) => b.id)).toEqual(["p0", "trend"]);
    expect(target.getBlock("trend")!.props).toMatchObject({ title: "Monthly signups", sql: `SELECT ${MONTHLY}` });
  });

  it("is safe to apply twice (the stream can repeat a tool result)", async () => {
    const { target, rows } = fakeEditor(startDoc);
    const ops = [
      { op: "insert" as const, blocks: [{ type: "paragraph" as const, id: "s", text: "{{n}} total", values: { n: { resultId: KPI, field: "total", format: "number" as const } } }] },
      { op: "remove" as const, id: "p0" },
    ];
    await applyAgentEdits(target, ops, registry());
    await applyAgentEdits(target, ops, registry());
    expect(target.document.map((b) => b.id)).toEqual(["s"]);
    expect(rows).toHaveLength(1);
  });

  it("shares a row only between values with the same column and format, currency included", async () => {
    const { target, rows } = fakeEditor(startDoc);
    const usd = { resultId: KPI, field: "total", format: "currency" as const, currency: "USD" };
    const eur = { ...usd, currency: "EUR" };
    await applyAgentEdits(
      target,
      [{ op: "insert", blocks: [{ type: "paragraph", id: "m", text: "{{a}} / {{b}} / {{c}}", values: { a: usd, b: usd, c: eur } }] }],
      registry(),
    );
    expect(rows.map((row) => row.currency)).toEqual(["USD", "EUR"]);
    const nodes = (target.getBlock("m")!.content as Array<{ type: string; props?: { currency?: string } }>).filter(
      (item) => item.type === "liveValue",
    );
    expect(nodes.map((node) => node.props?.currency)).toEqual(["USD", "USD", "EUR"]);
  });

  it("places results this page never streamed (a reload) from what edit_dashboard returns", async () => {
    const { target, rows } = fakeEditor(startDoc);
    const r = new ResultRegistry();
    r.recordEditResults({
      "r-old": { sql: "SELECT count() AS n FROM w", queryId: "q-old", params: { tenant_id: "acme" }, datasourceId: DS, spec: { kind: "metric", title: "Workspaces" } },
    });
    await applyAgentEdits(
      target,
      [
        {
          op: "insert",
          blocks: [
            { type: "chart", id: "kpi", resultId: "r-old" },
            { type: "paragraph", id: "s", text: "{{n}} in all", values: { n: { resultId: "r-old", field: "n", format: "number" } } },
          ],
        },
      ],
      r,
    );
    expect(target.getBlock("kpi")).toMatchObject({ type: "chart", props: expect.objectContaining({ sql: "SELECT count() AS n FROM w" }) });
    // The stored query id comes back too: a tenant (embedded) editor can only store rows from it.
    expect(rows[0]).toMatchObject({ source: { query: { sql: "SELECT count() AS n FROM w", queryId: "q-old", datasourceId: DS } } });
    expect(target.getBlock("kpi")!.props).toMatchObject({ queryId: "q-old" });
  });

  it("keeps the chat's richer chart over the fallback", () => {
    const r = registry();
    r.recordEditResults({ [TREND]: { sql: "x", params: {}, datasourceId: DS, spec: { kind: "table" } } });
    expect(r.get(TREND)!.chart!.chartSpec).toMatchObject({ title: "Weekly signups" });
  });

  it("fails clearly on a result the chat never saw", async () => {
    const { target } = fakeEditor(startDoc);
    await expect(
      applyAgentEdits(target, [{ op: "insert", blocks: [{ type: "chart", resultId: "unknown" }] }], registry()),
    ).rejects.toBeInstanceOf(AgentEditError);
  });
});

describe("documentOutline", () => {
  it("lists ids, text with live values named, chart titles and columns; skips empty paragraphs", () => {
    expect(
      documentOutline([
        { id: "h", type: "heading", props: { level: 1 }, content: [{ type: "text", text: "Health" }] },
        { id: "e", type: "paragraph", content: [] },
        {
          id: "cl",
          type: "columnList",
          children: [
            {
              id: "c1",
              type: "column",
              children: [
                { id: "p", type: "paragraph", content: [{ type: "liveValue", props: { label: "Active" } }, { type: "text", text: " active" }] },
              ],
            },
          ],
        },
        { id: "t", type: "json-render-chart", props: { title: "Trend", sql: "SELECT secret" } },
      ]),
    ).toEqual([
      { id: "h", type: "heading", text: "Health", level: 1 },
      {
        id: "cl",
        type: "columnList",
        children: [{ id: "c1", type: "column", children: [{ id: "p", type: "paragraph", text: "{{live value: Active}} active" }] }],
      },
      { id: "t", type: "json-render-chart", title: "Trend" },
    ]);
  });
});
