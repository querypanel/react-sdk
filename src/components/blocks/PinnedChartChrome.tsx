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

/** One bordered group; children are `Segment`s separated by dividers. */
function SegmentGroup({
  colors,
  children,
  groupRef,
}: {
  colors: ThemeColors;
  children: ReactNode;
  groupRef?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={groupRef}
      data-qp-chart-actions
      style={{
        display: "inline-flex",
        alignItems: "stretch",
        height: "1.75rem",
        borderRadius: "0.5rem",
        border: `1px solid ${colors.border}`,
        background: colors.background,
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
  first?: boolean;
  active?: boolean;
  square?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  "data-qp-ask-about"?: boolean;
  "data-pinned-chart-controls-trigger"?: string;
};

function Segment({ colors, first, active, square, disabled, buttonRef, children, ...rest }: SegmentProps) {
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
        borderLeft: first ? "none" : `1px solid ${colors.border}`,
        background: active ? colors.primary : "transparent",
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

function AskSegment({ colors, first, onAsk }: { colors: ThemeColors; first?: boolean; onAsk: () => void }) {
  return (
    <Segment
      colors={colors}
      first={first}
      square
      onClick={onAsk}
      aria-label="Ask about this chart"
      title="Ask about this chart"
      data-qp-ask-about
    >
      <MessageSquareIcon size={14} aria-hidden="true" />
    </Segment>
  );
}

type PinnedTitleActionsProps = {
  colors: ThemeColors;
  disabled: boolean;
  canUndo: boolean;
  controlsOpen: boolean;
  activeShortcut: DateRangePreset | "";
  onToggleControls: () => void;
  onUndo: () => void;
  onDateShortcut: (preset: DateRangePreset) => void;
  /** Maps show a snapshot of current status, so a 7d/30d date filter makes no sense there. */
  isMap: boolean;
  onAsk?: () => void;
  /** The cog; the settings panel anchors to it. */
  controlsTriggerRef: RefObject<HTMLButtonElement | null>;
};

/**
 * Ask, undo, 7d/30d and the cog as one segmented group on the right of a pinned chart's
 * title row. Narrow cards keep only undo + cog (the cog panel has every date preset).
 */
function PinnedTitleActions({
  colors,
  disabled,
  canUndo,
  controlsOpen,
  activeShortcut,
  onToggleControls,
  onUndo,
  onDateShortcut,
  isMap,
  onAsk,
  controlsTriggerRef,
}: PinnedTitleActionsProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  const cardWidth = useCardWidth(groupRef);
  const compact = cardWidth !== null && cardWidth < COMPACT_CARD_WIDTH;
  const shortcuts = isMap || compact ? [] : DATE_RANGE_SHORTCUTS;
  const showAsk = Boolean(onAsk) && !compact;

  return (
    <SegmentGroup colors={colors} groupRef={groupRef}>
      {showAsk && onAsk ? <AskSegment colors={colors} first onAsk={onAsk} /> : null}
      {canUndo ? (
        <Segment colors={colors} first={!showAsk} disabled={disabled} onClick={onUndo}>
          Undo
        </Segment>
      ) : null}
      {shortcuts.map((shortcut, i) => {
        const active = activeShortcut === shortcut.value;
        return (
          <Segment
            key={shortcut.value}
            colors={colors}
            first={!showAsk && !canUndo && i === 0}
            active={active}
            disabled={disabled}
            aria-pressed={active}
            aria-label={shortcut.label}
            title={shortcut.label}
            onClick={() => onDateShortcut(shortcut.value)}
          >
            {shortcut.chip}
          </Segment>
        );
      })}
      <Segment
        colors={colors}
        first={!showAsk && !canUndo && shortcuts.length === 0}
        square
        buttonRef={controlsTriggerRef}
        disabled={disabled}
        onClick={onToggleControls}
        active={controlsOpen}
        aria-label={controlsOpen ? "Close chart settings" : "Chart settings"}
        title="Chart settings"
        aria-expanded={controlsOpen}
        data-pinned-chart-controls-trigger="true"
      >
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
      </Segment>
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

  const titleActions = controlsEnabled ? (
    <PinnedTitleActions
      colors={colors}
      disabled={isDisabled}
      canUndo={canUndo}
      controlsOpen={open}
      activeShortcut={activeDateShortcut(sqlParams)}
      isMap={isMap}
      controlsTriggerRef={controlsTriggerRef}
      onToggleControls={() => setOpen((v) => !v)}
      onUndo={onUndo}
      onDateShortcut={(preset) => {
        const range = resolveDateRangePreset(preset);
        if (range) void apply({ sqlModifications: { dateRange: range } });
      }}
      onAsk={onAsk}
    />
  ) : onAsk ? (
    <SegmentGroup colors={colors}>
      <AskSegment colors={colors} first onAsk={onAsk} />
    </SegmentGroup>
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
