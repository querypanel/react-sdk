/**
 * One Assistant turn's dashboard edits on a live editor (QUE-109). Edits show up as the stream
 * delivers them but stay out of the undo history; `finish()` then records the whole turn as one
 * undoable change, so one Ctrl+Z restores the page the turn started from.
 */
import {
  applyAgentEdits,
  type AgentEditTarget,
  type DocBlock,
  type EditOp,
  type OutlineBlock,
  type PartialBlock,
  type ResultRegistry,
} from "./dashboardAgentEdits";
import {
  buildChartBlockInput,
  type AgentEditSession,
  type ChartPayload,
  type DashboardEditorController,
} from "./dashboardEditorController";
import type { LiveValueInsert } from "./liveValue";

/** The BlockNote editor operations a session uses (a fake in tests). */
export interface AgentEditEditor {
  readonly document: ReadonlyArray<DocBlock>;
  getBlock(id: string): DocBlock | undefined;
  insertBlocks(blocks: PartialBlock[], referenceId: string, placement: "before" | "after"): unknown;
  updateBlock(id: string, update: PartialBlock): unknown;
  removeBlocks(ids: string[]): unknown;
  replaceBlocks(remove: ReadonlyArray<DocBlock>, insert: ReadonlyArray<DocBlock>): unknown;
  /** One transaction; `tr.setMeta("addToHistory", false)` keeps it out of the undo history. */
  transact<T>(change: (tr: { setMeta(key: string, value: unknown): unknown }) => T): T;
}

export function createAgentEditSession(
  editor: AgentEditEditor,
  /** Store a live value's row; returns its inline node. */
  liveValue: (insert: LiveValueInsert) => Promise<Record<string, unknown>>,
): AgentEditSession {
  const silently = <T>(change: () => T): T =>
    editor.transact((tr) => {
      tr.setMeta("addToHistory", false);
      return change();
    });
  const target: AgentEditTarget = {
    get document() {
      return editor.document;
    },
    getBlock: (id) => editor.getBlock(id),
    insertBlocks: (blocks, referenceId, placement) => {
      silently(() => editor.insertBlocks(blocks, referenceId, placement));
    },
    updateBlock: (id, update) => {
      silently(() => editor.updateBlock(id, update));
    },
    removeBlocks: (ids) => {
      silently(() => editor.removeBlocks(ids));
    },
    replaceChart: (id, payload) => {
      const input = buildChartBlockInput(payload);
      if (!input) return false;
      silently(() => editor.updateBlock(id, input));
      return true;
    },
    liveValue,
  };

  const before = structuredClone(editor.document);
  let changed = false;
  // Results apply in stream order; a failed one does not block the next.
  let queue: Promise<void> = Promise.resolve();

  return {
    apply(ops, registry, preview) {
      const run = queue.then(() => {
        changed = true;
        return applyAgentEdits(target, ops, registry, preview);
      });
      queue = run.catch(() => undefined);
      return run;
    },
    async finish() {
      await queue;
      if (!changed) return false;
      const after = structuredClone(editor.document);
      // Rewind outside history, then replay the turn as one undoable change.
      silently(() => editor.replaceBlocks(editor.document, before));
      editor.transact(() => editor.replaceBlocks(editor.document, after));
      return true;
    },
  };
}

/**
 * The Assistant panel's side of one turn: it records the turn's query results, applies each
 * edit_dashboard result to the editor, and at the end folds the edits into one undo step.
 * `blocks` (the outline sent to the agent) is set only when the editor can apply edits.
 */
export function startAgentEditTurn(
  controller: DashboardEditorController | undefined,
  registry: ResultRegistry,
  { question, preview }: { question: string; preview: Partial<ChartPayload> },
): {
  blocks: OutlineBlock[] | undefined;
  onToolResult(toolName: string, result: Record<string, unknown>): void;
  /** Wait for the edits and make them one undo step; returns the edits that failed. */
  finish(): Promise<string[]>;
} {
  const session = controller?.startAgentEdits && controller.listBlocks ? controller.startAgentEdits() : undefined;
  const blocks = session ? controller?.listBlocks?.() : undefined;
  const failures: string[] = [];
  const fail = (error: unknown) => {
    failures.push(error instanceof Error ? error.message : String(error));
  };
  return {
    blocks,
    onToolResult(toolName, result) {
      registry.record(toolName, result, { question });
      if (toolName !== "edit_dashboard" || !session || !Array.isArray(result.ops)) return;
      registry.recordEditResults(result.results, { question });
      session.apply(result.ops as EditOp[], registry, preview).catch(fail);
    },
    async finish() {
      await session?.finish().catch(fail);
      return failures;
    },
  };
}
