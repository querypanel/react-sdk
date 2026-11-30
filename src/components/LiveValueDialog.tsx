"use client";

import { useEffect, useMemo, useState } from "react";
import type { ThemeColors } from "../types";
import { DatasourceSelector } from "./DatasourceSelector";
import { buildBlockSqlPayload, runBlockSql, type BlockSqlPayload } from "./blocks/runBlockSql";
import {
  LIVE_VALUE_FORMATS,
  formatLiveValue,
  isLiveValueFormat,
  liveValueRunPayload,
  liveValueSourceFromChartBlock,
  pickLiveValue,
  type LiveValueFormat,
  type LiveValueInsert,
} from "./liveValue";

/** A chart in the document a live value can take its number from. */
export interface LiveValueChartOption {
  blockId: string;
  title: string;
  block: { type: string; props?: Record<string, unknown> };
}

export type LiveValueDialogResult = LiveValueInsert;

export interface LiveValueDialogProps {
  open: boolean;
  onClose: () => void;
  onInsert: (result: LiveValueDialogResult) => Promise<void>;
  charts: LiveValueChartOption[];
  /** Admin editor: may write SQL. Embedded (tenant) editors pick a chart only. */
  allowSql: boolean;
  /** Datasources a hand-written query may use (the dashboard's), or null for all of the org's. */
  allowedDatasourceIds?: string[] | null;
  datasourcesUrl: string;
  darkMode?: boolean;
  runSqlUrl: string;
  headers: Record<string, string>;
  organizationId?: string;
  dashboardId?: string;
  /** Admin editor on a customer dashboard: values are previewed as one tenant (like charts). */
  previewTenantRequired?: boolean;
  /** Tenant column of the dashboard; a hand-written query binds the preview tenant to it. */
  tenantFieldName?: string;
  colors: ThemeColors;
}

const SQL_SOURCE = "__sql__";

const chartPreviewTenant = (chart: LiveValueChartOption | undefined) => {
  const value = chart?.block.props?.previewTenantId;
  return typeof value === "string" ? value : "";
};
const FORMAT_LABELS: Record<LiveValueFormat, string> = {
  number: "Number",
  percent: "Percent (value in points)",
  currency: "Currency",
  date: "Date",
};

type Preview =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; rows: Array<Record<string, unknown>>; fields: string[] }
  | { status: "error"; message: string };

/** Slash menu → "Live value": pick a chart (or write SQL), a column and a format. */
export function LiveValueDialog({
  open,
  onClose,
  onInsert,
  charts,
  allowSql,
  allowedDatasourceIds,
  datasourcesUrl,
  darkMode,
  runSqlUrl,
  headers,
  organizationId,
  dashboardId,
  previewTenantRequired = false,
  tenantFieldName,
  colors,
}: LiveValueDialogProps) {
  const [previewTenantId, setPreviewTenantId] = useState("");
  const [sourceKey, setSourceKey] = useState("");
  const [sql, setSql] = useState("");
  const [datasourceId, setDatasourceId] = useState("");
  const [field, setField] = useState("");
  const [format, setFormat] = useState<LiveValueFormat>("number");
  const [currency, setCurrency] = useState("USD");
  const [label, setLabel] = useState("");
  const [preview, setPreview] = useState<Preview>({ status: "idle" });
  const [inserting, setInserting] = useState(false);
  const [insertError, setInsertError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSourceKey(charts[0]?.blockId ?? (allowSql ? SQL_SOURCE : ""));
    setSql("");
    setDatasourceId(allowedDatasourceIds?.length === 1 ? allowedDatasourceIds[0]! : "");
    setField("");
    setFormat("number");
    setLabel(charts[0]?.title ?? "");
    setPreviewTenantId(chartPreviewTenant(charts[0]));
    setPreview({ status: "idle" });
    setInsertError(null);
    // Reset when the dialog opens, not on every document change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chart = charts.find((option) => option.blockId === sourceKey);
  const source = useMemo((): LiveValueDialogResult["source"] | null => {
    if (sourceKey === SQL_SOURCE) {
      if (!sql.trim() || !datasourceId) return null;
      const tenant = previewTenantId.trim();
      // The preview tenant goes into the tenant column's bind, as in generated chart params;
      // a tenant's own run replaces it with the tenant from the token.
      const sqlParams = tenant ? { [tenantFieldName || "tenant_id"]: tenant } : {};
      return { query: { title: label, sql, sqlParams, datasourceId } };
    }
    return chart ? liveValueSourceFromChartBlock(chart.block) : null;
  }, [sourceKey, sql, datasourceId, label, chart, previewTenantId, tenantFieldName]);

  const runPayload = (): BlockSqlPayload | null => {
    if (!source) return null;
    if ("savedChartId" in source) return liveValueRunPayload(source.savedChartId, dashboardId, previewTenantId);
    return buildBlockSqlPayload({
      sql: source.query.sql ?? "",
      datasourceIds: [source.query.datasourceId],
      dashboardId,
      queryId: source.query.queryId,
      sqlParams: source.query.sqlParams ?? {},
      previewTenantId,
    });
  };

  const runPreview = async () => {
    const payload = runPayload();
    if (!payload) return;
    setPreview({ status: "loading" });
    try {
      const { rows, fields } = await runBlockSql({
        url: runSqlUrl,
        headers,
        organizationId,
        payload,
        force: true,
        keyPrefix: "live-value-preview",
        errorMessage: "Failed to run the query",
      });
      setPreview({ status: "ready", rows, fields });
      setField((current) => (current && fields.includes(current) ? current : fields[0] ?? ""));
    } catch (error) {
      setPreview({ status: "error", message: error instanceof Error ? error.message : "Failed to run the query" });
    }
  };

  // Charts preview as soon as they are picked; SQL waits for the user.
  useEffect(() => {
    if (!open || sourceKey === SQL_SOURCE || !source) return;
    void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceKey]);

  if (!open) return null;

  const fields = preview.status === "ready" ? preview.fields : [];
  const picked = preview.status === "ready" ? pickLiveValue(preview.rows, preview.fields, field) : null;
  const sample =
    picked?.state === "value"
      ? formatLiveValue(picked.value, { format, currency })
      : picked?.state === "empty"
        ? "— (no rows)"
        : "";

  const insert = async () => {
    if (!source) return;
    setInserting(true);
    setInsertError(null);
    try {
      await onInsert({
        source,
        field,
        format,
        currency: format === "currency" ? currency : "",
        label: label.trim(),
        previewTenantId: previewTenantRequired ? previewTenantId.trim() : "",
      });
      onClose();
    } catch (error) {
      setInsertError(error instanceof Error ? error.message : "Failed to insert the live value");
    } finally {
      setInserting(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "6px 8px",
    borderRadius: 6,
    border: `1px solid ${colors.border}`,
    background: colors.background,
    color: colors.text,
    fontSize: 14,
  };
  const labelStyle: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 600, margin: "10px 0 4px", color: colors.muted };
  const noSource = charts.length === 0 && !allowSql;

  return (
    <div data-qp-live-value-dialog style={{ position: "fixed", inset: 0, zIndex: 1000 }}>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)", border: "none" }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="qp-live-value-title"
        style={{
          position: "relative",
          margin: "10vh auto 0",
          maxWidth: 460,
          padding: 20,
          borderRadius: 10,
          background: colors.surface,
          color: colors.text,
          border: `1px solid ${colors.border}`,
          boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
        }}
      >
        <h2 id="qp-live-value-title" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
          Insert live value
        </h2>
        <p style={{ margin: "4px 0 0", fontSize: 13, color: colors.muted }}>
          A number from a query, inside your text. It is fetched again every time the dashboard loads.
        </p>

        {noSource ? (
          <p role="alert" style={{ fontSize: 13, marginTop: 12 }}>
            Add a chart first: a live value shows a number from one of this dashboard&apos;s charts.
          </p>
        ) : (
          <>
            <label style={labelStyle} htmlFor="qp-live-value-source">Source</label>
            <select
              id="qp-live-value-source"
              value={sourceKey}
              onChange={(event) => {
                setSourceKey(event.target.value);
                const next = charts.find((option) => option.blockId === event.target.value);
                if (next) {
                  setLabel(next.title);
                  setPreviewTenantId((current) => chartPreviewTenant(next) || current);
                }
                setPreview({ status: "idle" });
              }}
              style={inputStyle}
            >
              {charts.map((option) => (
                <option key={option.blockId} value={option.blockId}>
                  Chart: {option.title || "Untitled chart"}
                </option>
              ))}
              {allowSql && <option value={SQL_SOURCE}>Write a SQL query</option>}
            </select>

            {previewTenantRequired && (
              <>
                <label style={labelStyle} htmlFor="qp-live-value-tenant">Preview as tenant</label>
                <input
                  id="qp-live-value-tenant"
                  value={previewTenantId}
                  onChange={(event) => {
                    setPreviewTenantId(event.target.value);
                    setPreview({ status: "idle" });
                  }}
                  placeholder="tenant id"
                  style={inputStyle}
                />
              </>
            )}

            {sourceKey === SQL_SOURCE && (
              <>
                <label style={labelStyle} htmlFor="qp-live-value-sql">SQL (one row; the value is a column of it)</label>
                <textarea
                  id="qp-live-value-sql"
                  value={sql}
                  onChange={(event) => setSql(event.target.value)}
                  rows={4}
                  placeholder="SELECT count(*) AS workspaces FROM workspaces"
                  style={{ ...inputStyle, fontFamily: "monospace" }}
                />
                <label style={labelStyle}>Datasource</label>
                {organizationId ? (
                  <DatasourceSelector
                    organizationId={organizationId}
                    selectedIds={datasourceId ? [datasourceId] : []}
                    onSelectionChange={(ids) => {
                      setDatasourceId(ids[0] ?? "");
                      setPreview({ status: "idle" });
                    }}
                    selectionMode="single"
                    datasourcesUrl={datasourcesUrl}
                    headers={headers}
                    darkMode={darkMode}
                    allowedIds={allowedDatasourceIds}
                    fullWidth
                  />
                ) : null}
              </>
            )}

            <button
              type="button"
              onClick={() => void runPreview()}
              disabled={!source || preview.status === "loading"}
              style={{ ...inputStyle, width: "auto", marginTop: 8, cursor: "pointer" }}
            >
              {preview.status === "ready" ? "Run again" : "Run query"}
            </button>
            {preview.status === "loading" && <p style={{ fontSize: 13 }}>Running…</p>}
            {preview.status === "error" && (
              <p role="alert" style={{ fontSize: 13, color: "#b91c1c" }}>{preview.message}</p>
            )}

            {fields.length > 0 && (
              <>
                <label style={labelStyle} htmlFor="qp-live-value-field">Column</label>
                <select id="qp-live-value-field" value={field} onChange={(event) => setField(event.target.value)} style={inputStyle}>
                  {fields.map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              </>
            )}

            <label style={labelStyle} htmlFor="qp-live-value-format">Format</label>
            <select
              id="qp-live-value-format"
              value={format}
              onChange={(event) => isLiveValueFormat(event.target.value) && setFormat(event.target.value)}
              style={inputStyle}
            >
              {LIVE_VALUE_FORMATS.map((name) => (
                <option key={name} value={name}>{FORMAT_LABELS[name]}</option>
              ))}
            </select>
            {format === "currency" && (
              <>
                <label style={labelStyle} htmlFor="qp-live-value-currency">Currency</label>
                <input
                  id="qp-live-value-currency"
                  value={currency}
                  maxLength={3}
                  onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                  style={inputStyle}
                />
              </>
            )}

            <label style={labelStyle} htmlFor="qp-live-value-label">Label (shown on hover)</label>
            <input id="qp-live-value-label" value={label} onChange={(event) => setLabel(event.target.value)} style={inputStyle} />

            {sample && (
              <p style={{ fontSize: 13, marginTop: 12 }}>
                Preview: <strong data-qp-live-value-preview>{sample}</strong>
              </p>
            )}
          </>
        )}

        {insertError && (
          <p role="alert" style={{ fontSize: 13, color: "#b91c1c" }}>{insertError}</p>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} style={{ ...inputStyle, width: "auto", cursor: "pointer" }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void insert()}
            disabled={!source || inserting || preview.status !== "ready"}
            style={{
              ...inputStyle,
              width: "auto",
              cursor: "pointer",
              background: colors.primary,
              color: "#fff",
              borderColor: colors.primary,
              opacity: !source || inserting || preview.status !== "ready" ? 0.6 : 1,
            }}
          >
            {inserting ? "Inserting…" : "Insert"}
          </button>
        </div>
      </div>
    </div>
  );
}
