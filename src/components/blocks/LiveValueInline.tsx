/* eslint-disable react-hooks/rules-of-hooks */
"use client";

import { createReactInlineContentSpec } from "@blocknote/react";
import { useEffect, useState } from "react";
import { resolveRunSqlUrl, runBlockSql } from "./runBlockSql";
import {
  LIVE_VALUE_TYPE,
  type LiveValueProps,
  formatLiveValue,
  isLiveValueFormat,
  liveValueRunPayload,
  pickLiveValue,
} from "../liveValue";

type LiveValueInlineOptions = {
  apiBaseUrl?: string;
  runSqlUrl?: string;
  organizationId?: string;
  dashboardId?: string;
  headers?: Record<string, string>;
};

/** The node's props as BlockNote stores them; `satisfies` keeps it in step with `LiveValueProps`. */
const LIVE_VALUE_PROP_SCHEMA = {
  /** Dashboard chart row (sdk_charts) whose query gives the value. */
  savedChartId: { default: "" },
  /** Column to show; empty = first column. */
  field: { default: "" },
  format: { default: "number" },
  currency: { default: "" },
  label: { default: "" },
  /** Admin preview tenant for customer dashboards; ignored by the embed API. */
  previewTenantId: { default: "" },
} as const satisfies Record<keyof LiveValueProps, { default: string }>;

const EMPTY_HEADERS: Record<string, string> = {};
const SQL_KEY_PREFIX = "live-value-run-sql";

type LiveValueState =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "empty" }
  | { status: "error"; message: string };

const baseStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "0 0.3em",
  borderRadius: "0.3em",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  lineHeight: 1.4,
};

/**
 * Inline "live value": one value of a stored query (a dashboard chart row), run through the
 * same run-sql endpoint as chart blocks with only the row id, so the server binds the tenant.
 * It runs every time the dashboard loads; the document never holds the number or the SQL.
 */
export function createLiveValueInlineSpec({
  apiBaseUrl = "",
  runSqlUrl,
  organizationId,
  dashboardId,
  headers = EMPTY_HEADERS,
}: LiveValueInlineOptions) {
  return createReactInlineContentSpec(
    {
      type: LIVE_VALUE_TYPE,
      propSchema: LIVE_VALUE_PROP_SCHEMA,
      content: "none",
    },
    {
      render: ({ inlineContent }) => {
        const { savedChartId, field, format: rawFormat, currency, label, previewTenantId } = inlineContent.props;
        const format = isLiveValueFormat(rawFormat) ? rawFormat : "number";
        const [state, setState] = useState<LiveValueState>({ status: "loading" });
        const url = resolveRunSqlUrl(runSqlUrl, apiBaseUrl);

        useEffect(() => {
          if (!savedChartId) {
            setState({ status: "error", message: "This live value has no query." });
            return;
          }
          let cancelled = false;
          setState({ status: "loading" });
          runBlockSql({
            url,
            headers,
            organizationId,
            // The preview tenant is an admin-editor setting; embeds run as the token's tenant.
            payload: liveValueRunPayload(savedChartId, dashboardId, apiBaseUrl ? undefined : previewTenantId),
            force: false,
            keyPrefix: SQL_KEY_PREFIX,
            errorMessage: "Failed to load the value",
          })
            .then(({ rows, fields }) => {
              if (cancelled) return;
              const picked = pickLiveValue(rows, fields, field);
              if (picked.state === "empty") setState({ status: "empty" });
              else if (picked.state === "missing") {
                setState({ status: "error", message: `The query no longer returns the column "${picked.field}".` });
              } else setState({ status: "ready", text: formatLiveValue(picked.value, { format, currency }) });
            })
            .catch((error: unknown) => {
              if (cancelled) return;
              setState({
                status: "error",
                message: error instanceof Error ? error.message : "Failed to load the value",
              });
            });
          return () => {
            cancelled = true;
          };
        }, [savedChartId, field, format, currency, previewTenantId, url]);

        const title = label || "Live value";
        if (state.status === "loading") {
          return (
            <span
              data-qp-live-value="loading"
              aria-busy="true"
              aria-label={`${title}: loading`}
              title={`${title}: loading…`}
              style={{ ...baseStyle, minWidth: "2.5em", opacity: 0.5, background: "rgba(127,127,127,0.18)" }}
            >
              …
            </span>
          );
        }
        if (state.status === "error") {
          return (
            <span
              data-qp-live-value="error"
              role="img"
              aria-label={`${title}: unavailable. ${state.message}`}
              title={`${title}: ${state.message}`}
              style={{ ...baseStyle, color: "#b91c1c", background: "rgba(220,38,38,0.12)" }}
            >
              ⚠ n/a
            </span>
          );
        }
        const text = state.status === "empty" ? "—" : state.text;
        return (
          <span
            data-qp-live-value={state.status}
            title={state.status === "empty" ? `${title}: no data` : title}
            style={{ ...baseStyle, background: "rgba(99,102,241,0.12)" }}
          >
            {text}
          </span>
        );
      },
      toExternalHTML: ({ inlineContent }) => (
        <span data-qp-live-value="">{inlineContent.props.label || "Live value"}</span>
      ),
    },
  );
}
