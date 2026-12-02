"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { MessageSquareIcon } from "lucide-react";
import type { ChartType, ThemeColors } from "../../types";
import {
  DATE_RANGE_SHORTCUTS,
  activeDateShortcut,
  resolveDateRangePreset,
  type DateRangePreset,
} from "../dateRangePresets";
import { PinnedChartSettingsPanel } from "./PinnedChartSettingsPanel";
import type { usePinnedChartBlockModify } from "./usePinnedChartBlockModify";

/** Below this card width the title row shows only undo + cog; the date presets stay in the cog panel. */
const COMPACT_CARD_WIDTH = 480;

/** Width of the chart card around `ref`, re-measured on resize; null until measured. */
function useCardWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const card = ref.current?.closest<HTMLElement>('[data-qp-frame="card"]');
    if (!card) return;
    setWidth(card.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * One bordered group of segments. The 1px gap shows the group's border-coloured background,
 * which draws the dividers, so a segment never needs to know its position.
 */
function SegmentGroup({
  colors,
  children,
  groupRef,
}: {
  colors: ThemeColors;
  children: ReactNode;
  groupRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={groupRef}
      data-qp-chart-actions
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        gap: "1px",
        height: "1.75rem",
        borderRadius: "0.5rem",
        border: `1px solid ${colors.border}`,
        background: colors.border,
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      {children}
    </div>
  );
}

type SegmentProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style"> & {
  colors: ThemeColors;
  active?: boolean;
  square?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
};

function Segment({ colors, active, square, disabled, buttonRef, children, ...rest }: SegmentProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      {...rest}
      style={{
        minWidth: "1.75rem",
        padding: square ? 0 : "0 0.5rem",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        border: "none",
        background: active ? colors.primary : colors.background,
        color: active ? "#fff" : colors.text,
        fontSize: "0.6875rem",
        fontWeight: 600,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {children}
    </button>
  );
}

const GearIcon = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

/** Undo, 7d/30d and the cog: present only when the block's chart controls are enabled. */
type TitleControls = {
  disabled: boolean;
  canUndo: boolean;
  open: boolean;
  activeShortcut: DateRangePreset | "";
  /** Maps show a snapshot of current status, so a 7d/30d date filter makes no sense there. */
  isMap: boolean;
  /** The cog; the settings panel anchors to it. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onUndo: () => void;
  onDateShortcut: (preset: DateRangePreset) => void;
};

/**
 * Ask, undo, 7d/30d and the cog as one segmented group on the right of a chart's title row.
 * Narrow cards drop Ask and the shortcuts when there is a cog: its panel has every date preset.
 */
function PinnedTitleActions({
  colors,
  onAsk,
  controls,
}: {
  colors: ThemeColors;
  onAsk?: () => void;
  controls: TitleControls | null;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const cardWidth = useCardWidth(groupRef);
  const compact = controls !== null && cardWidth !== null && cardWidth < COMPACT_CARD_WIDTH;
  const shortcuts = !controls || controls.isMap || compact ? [] : DATE_RANGE_SHORTCUTS;

  return (
    <SegmentGroup colors={colors} groupRef={groupRef}>
      {onAsk && !compact ? (
        <Segment
          colors={colors}
          square
          onClick={onAsk}
          aria-label="Ask about this chart"
          title="Ask about this chart"
          data-qp-ask-about
        >
          <MessageSquareIcon size={14} aria-hidden="true" />
        </Segment>
      ) : null}
      {controls?.canUndo ? (
        <Segment colors={colors} disabled={controls.disabled} onClick={controls.onUndo}>
          Undo
        </Segment>
      ) : null}
      {shortcuts.map((shortcut) => {
        const active = controls?.activeShortcut === shortcut.value;
        return (
          <Segment
            key={shortcut.value}
            colors={colors}
            active={active}
            disabled={controls?.disabled}
            aria-pressed={active}
            aria-label={shortcut.label}
            title={shortcut.label}
            onClick={() => controls?.onDateShortcut(shortcut.value)}
          >
            {shortcut.chip}
          </Segment>
        );
      })}
      {controls ? (
        <Segment
          colors={colors}
          square
          buttonRef={controls.triggerRef}
          disabled={controls.disabled}
          onClick={controls.onToggle}
          active={controls.open}
          aria-label={controls.open ? "Close chart settings" : "Chart settings"}
          title="Chart settings"
          aria-expanded={controls.open}
          data-pinned-chart-controls-trigger="true"
        >
          <GearIcon />
        </Segment>
      ) : null}
    </SegmentGroup>
  );
}

/**
 * Shared chrome for pinned chart blocks: title-row actions (undo, 7d/30d, cog),
 * plus the settings panel and "applying" overlay to render over the chart.
 */
export function usePinnedChartChrome({
  modify,
  colors,
  disabled,
  sqlParams,
  currentChartType,
  chartTypes,
  isMap,
  mapCountry,
  onAsk,
}: {
  modify: ReturnType<typeof usePinnedChartBlockModify>;
  colors: ThemeColors;
  /** Extra disabled state (e.g. rows still loading). */
  disabled: boolean;
  sqlParams: Record<string, unknown>;
  currentChartType: ChartType | "";
  chartTypes?: ChartType[];
  /** Map block: no date range or chart type (a map shows current status), country is editable instead. */
  isMap: boolean;
  /** Map blocks: the map's country code, if the spec has one. */
  mapCountry?: string;
  /** Adds an "Ask about this" shortcut to the title row (Workspace only). */
  onAsk?: () => void;
}): { titleActions: ReactNode; controls: ReactNode } {
  const { controlsEnabled, isModifying, canUndo, onApply, onUndo } = modify;
  const [open, setOpen] = useState(false);
  const controlsTriggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const isDisabled = isModifying || disabled;

  const apply: typeof onApply = async (options) => {
    const ok = await onApply(options);
    if (ok) close();
    return ok;
  };

  const titleActions =
    controlsEnabled || onAsk ? (
      <PinnedTitleActions
        colors={colors}
        onAsk={onAsk}
        controls={
          controlsEnabled
            ? {
                disabled: isDisabled,
                canUndo,
                open,
                activeShortcut: activeDateShortcut(sqlParams),
                isMap,
                triggerRef: controlsTriggerRef,
                onToggle: () => setOpen((v) => !v),
                onUndo,
                onDateShortcut: (preset) => {
                  const range = resolveDateRangePreset(preset);
                  if (range) void apply({ sqlModifications: { dateRange: range } });
                },
              }
            : null
        }
      />
    ) : null;

  const controls = (
    <>
      {controlsEnabled && open ? (
        <PinnedChartSettingsPanel
          colors={colors}
          disabled={isDisabled}
          currentChartType={currentChartType}
          chartTypes={chartTypes}
          isMap={isMap}
          mapCountry={mapCountry}
          onMapCountryChange={
            isMap
              ? (country) => {
                  if (modify.onMapCountryChange(country)) close();
                }
              : undefined
          }
          onApply={apply}
          onClose={close}
          anchorRef={controlsTriggerRef}
        />
      ) : null}
      {isModifying ? <PinnedModifyingOverlay colors={colors} /> : null}
    </>
  );

  return { titleActions, controls };
}

/** Full-area "Applying changes..." overlay for a pinned chart. */
function PinnedModifyingOverlay({ colors }: { colors: ThemeColors }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        borderRadius: "0.5rem",
        backgroundColor: "rgba(0,0,0,0.5)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 30,
      }}
    >
      <div style={{ fontSize: "0.875rem", color: colors.text }}>Applying changes...</div>
    </div>
  );
}
