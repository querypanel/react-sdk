import type { ReactNode } from "react";

/**
 * Title row of a chart or metric card. One row: the title truncates (full text on hover) so
 * the actions stay top right however narrow the card is.
 */
export function CardHeader({
  title,
  actions,
  color,
  variant = "title",
}: {
  title: string;
  actions?: ReactNode;
  color: string;
  /** "title": bold chart title with space below; "label": a metric's muted label. */
  variant?: "title" | "label";
}) {
  const isTitle = variant === "title";
  return (
    <div
      data-qp-frame="header"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem",
        marginBottom: isTitle ? "0.5rem" : 0,
        color,
      }}
    >
      <div
        title={title || undefined}
        style={{
          fontSize: "0.875rem",
          fontWeight: isTitle ? 600 : 400,
          minWidth: 0,
          flex: "1 1 auto",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {title}
      </div>
      {actions ? <div style={{ flexShrink: 0 }}>{actions}</div> : null}
    </div>
  );
}
