import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectLiveValues,
  createLiveValueRow,
  formatLiveValue,
  liveValueRowWrite,
  liveValueRunPayload,
  liveValueSourceFromChartBlock,
  pickLiveValue,
} from "./liveValue";
import type { DashboardChartsClient } from "./dashboardCharts";

const adminClient: DashboardChartsClient = {
  url: "/api/dashboards/d1/charts",
  headers: {},
  organizationId: "org-1",
  tenantOwned: false,
};
const tenantClient: DashboardChartsClient = {
  url: "https://api.example/dashboards/d1/charts",
  headers: { Authorization: "Bearer jwt" },
  tenantOwned: true,
};

afterEach(() => vi.unstubAllGlobals());

describe("liveValueRunPayload", () => {
  it("runs the stored row only: no SQL, params or tenant from the browser", () => {
    const payload = liveValueRunPayload("row-1", "d1");
    expect(payload).toEqual({ chart_id: "row-1", datasourceIds: [], dashboardId: "d1" });
    expect(payload).not.toHaveProperty("sql");
    expect(payload).not.toHaveProperty("params");
    expect(payload).not.toHaveProperty("previewTenantId");
  });

  it("adds the admin's preview tenant (customer dashboards in the admin editor only)", () => {
    expect(liveValueRunPayload("row-1", "d1", "acme")).toEqual({
      chart_id: "row-1",
      datasourceIds: [],
      dashboardId: "d1",
      previewTenantId: "acme",
    });
  });
});

describe("pickLiveValue", () => {
  it("takes the named column of the first row", () => {
    expect(pickLiveValue([{ a: 1, b: 2 }], ["a", "b"], "b")).toEqual({ state: "value", value: 2 });
  });

  it("falls back to the first column when none or an unknown one is named", () => {
    expect(pickLiveValue([{ a: 1, b: 2 }], ["a", "b"], "")).toEqual({ state: "value", value: 1 });
    expect(pickLiveValue([{ a: 1 }], ["a"], "gone")).toEqual({ state: "value", value: 1 });
  });

  it("is empty when the query returns no rows", () => {
    expect(pickLiveValue([], ["a"], "a")).toEqual({ state: "empty" });
  });
});

describe("formatLiveValue", () => {
  it("formats numbers, percent points, currency and dates", () => {
    expect(formatLiveValue(1234.5, { format: "number" })).toBe(new Intl.NumberFormat().format(1234.5));
    expect(formatLiveValue(12.5, { format: "percent" })).toBe(
      new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(0.125),
    );
    expect(formatLiveValue("99", { format: "currency", currency: "EUR" })).toBe(
      new Intl.NumberFormat(undefined, { style: "currency", currency: "EUR" }).format(99),
    );
    expect(formatLiveValue("2026-11-26", { format: "date" })).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date("2026-11-26")),
    );
  });

  it("shows text values and unparseable numbers as they are", () => {
    expect(formatLiveValue("Acme", { format: "number" })).toBe("Acme");
    expect(formatLiveValue(null, { format: "number" })).toBe("—");
  });
});

describe("liveValueRowWrite", () => {
  const source = {
    title: "Active workspaces",
    field: "n",
    format: "number" as const,
    sql: "SELECT count(*) AS n FROM workspaces",
    sqlParams: { 1: "x" },
    queryId: "q-1",
    datasourceId: "ds-1",
  };

  it("stores a metric spec with the column and format, and the admin's SQL", () => {
    expect(liveValueRowWrite(source, false)).toEqual({
      title: "Active workspaces",
      spec: {
        kind: "metric",
        title: "Active workspaces",
        encoding: { valueField: { field: "n", label: "Active workspaces", format: { style: "number" } } },
      },
      datasource_id: "ds-1",
      sql: "SELECT count(*) AS n FROM workspaces",
      sql_params: { 1: "x" },
    });
  });

  it("stores a tenant's value from its stored query only", () => {
    const write = liveValueRowWrite(source, true);
    expect(write).toMatchObject({ query_id: "q-1", datasource_id: "ds-1" });
    expect(write).not.toHaveProperty("sql");
    expect(liveValueRowWrite({ ...source, queryId: "" }, true)).toBeNull();
  });

  it("needs a query and a datasource", () => {
    expect(liveValueRowWrite({ ...source, sql: "", queryId: "" }, false)).toBeNull();
    // An admin may also store a value from a stored query.
    expect(liveValueRowWrite({ ...source, sql: "" }, false)).toMatchObject({ query_id: "q-1" });
    expect(liveValueRowWrite({ ...source, datasourceId: "" }, false)).toBeNull();
  });
});

describe("liveValueSourceFromChartBlock", () => {
  const chart = (props: Record<string, unknown>) => ({
    id: "b1",
    type: "json-render-chart",
    props: {
      title: "Revenue",
      sql: "SELECT sum(x) AS revenue FROM t",
      sqlParams: "{}",
      datasourceIds: '["ds-1"]',
      queryId: "q-1",
      savedChartId: "",
      ...props,
    },
  });

  it("reuses a saved chart's row", () => {
    expect(liveValueSourceFromChartBlock(chart({ savedChartId: "row-9" }))).toEqual({ savedChartId: "row-9" });
  });

  it("takes an unsaved chart's query to store a row of its own", () => {
    expect(liveValueSourceFromChartBlock(chart({}))).toEqual({
      query: {
        title: "Revenue",
        sql: "SELECT sum(x) AS revenue FROM t",
        sqlParams: {},
        queryId: "q-1",
        datasourceId: "ds-1",
      },
    });
  });
});

describe("createLiveValueRow", () => {
  function mockFetch(response: unknown, ok = true) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return { ok, status: ok ? 201 : 400, json: async () => response } as Response;
      }),
    );
    return calls;
  }

  it("posts the row to the dashboard's charts and returns its id", async () => {
    const calls = mockFetch({ id: "row-new" });
    const id = await createLiveValueRow(adminClient, {
      title: "Total",
      field: "n",
      format: "number",
      sql: "SELECT 1 AS n",
      datasourceId: "ds-1",
    });
    expect(id).toBe("row-new");
    expect(calls[0]!.url).toBe("/api/dashboards/d1/charts");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ sql: "SELECT 1 AS n", datasource_id: "ds-1" });
  });

  it("refuses a tenant value without a stored query, before any request", async () => {
    const calls = mockFetch({});
    await expect(
      createLiveValueRow(tenantClient, { title: "T", field: "", format: "number", sql: "SELECT 1", datasourceId: "ds-1" }),
    ).rejects.toThrow(/stored query/);
    expect(calls).toHaveLength(0);
  });

  it("surfaces the server's error", async () => {
    mockFetch({ error: "Dashboard not found" }, false);
    await expect(
      createLiveValueRow(adminClient, { title: "T", field: "", format: "number", sql: "SELECT 1", datasourceId: "ds-1" }),
    ).rejects.toThrow("Dashboard not found");
  });
});

describe("collectLiveValues", () => {
  it("finds live values in text, including blocks nested in columns", () => {
    const doc = [
      {
        id: "p1",
        type: "paragraph",
        content: [
          { type: "text", text: "We have " },
          { type: "liveValue", props: { savedChartId: "row-1", field: "n", format: "number", label: "Users" } },
        ],
        children: [],
      },
      {
        id: "cl",
        type: "columnList",
        children: [
          {
            id: "c1",
            type: "column",
            children: [
              {
                id: "p2",
                type: "heading",
                content: [{ type: "liveValue", props: { savedChartId: "row-2", field: "", format: "percent", label: "" } }],
                children: [],
              },
            ],
          },
        ],
      },
    ];
    expect(collectLiveValues(doc)).toEqual([
      { blockId: "p1", savedChartId: "row-1", field: "n", format: "number", label: "Users", currency: "", previewTenantId: "" },
      { blockId: "p2", savedChartId: "row-2", field: "", format: "percent", label: "", currency: "", previewTenantId: "" },
    ]);
  });
});
