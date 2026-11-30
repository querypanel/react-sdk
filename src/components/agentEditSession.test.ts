import { describe, expect, it, vi } from "vitest";
import { createAgentEditSession, startAgentEditTurn, type AgentEditEditor } from "./agentEditSession";
import { ResultRegistry, type DocBlock, type EditOp, type PartialBlock } from "./dashboardAgentEdits";
import { liveValueNode } from "./liveValue";
import type { DashboardEditorController } from "./dashboardEditorController";

/**
 * A flat editor with ProseMirror's history rule: every transaction is one undo step unless it
 * sets `addToHistory: false`; a change outside a transaction is its own step.
 */
function historyEditor(initial: DocBlock[]) {
  let doc: DocBlock[] = structuredClone(initial);
  const undoStack: DocBlock[][] = [];
  let depth = 0;
  let addToHistory = true;
  let docAtStart: DocBlock[] = doc;
  const change = (mutate: () => void) => {
    if (depth === 0) undoStack.push(structuredClone(doc));
    mutate();
  };
  const index = (id: string) => doc.findIndex((block) => block.id === id);
  const withId = (block: PartialBlock, n: number) => ({ ...block, id: block.id ?? `auto-${n}` }) as DocBlock;
  const editor: AgentEditEditor = {
    get document() {
      return doc;
    },
    getBlock: (id) => doc.find((block) => block.id === id),
    insertBlocks: (blocks, referenceId, placement) =>
      change(() => {
        const at = index(referenceId) + (placement === "after" ? 1 : 0);
        doc = [...doc.slice(0, at), ...blocks.map(withId), ...doc.slice(at)];
      }),
    updateBlock: (id, update) =>
      change(() => {
        doc = doc.map((block) => (block.id === id ? ({ ...block, ...update, id } as DocBlock) : block));
      }),
    removeBlocks: (ids) =>
      change(() => {
        doc = doc.filter((block) => !ids.includes(block.id));
      }),
    replaceBlocks: (_remove, insert) =>
      change(() => {
        doc = structuredClone([...insert]);
      }),
    transact(run) {
      if (depth === 0) {
        addToHistory = true;
        docAtStart = structuredClone(doc);
      }
      depth += 1;
      try {
        return run({ setMeta: (key, value) => key === "addToHistory" && (addToHistory = value !== false) });
      } finally {
        depth -= 1;
        if (depth === 0 && addToHistory && JSON.stringify(docAtStart) !== JSON.stringify(doc)) {
          undoStack.push(docAtStart);
        }
      }
    },
  };
  return {
    editor,
    ids: () => doc.map((block) => block.id),
    undoSteps: () => undoStack.length,
    undo: () => {
      doc = undoStack.pop() ?? doc;
    },
  };
}

const start: DocBlock[] = [{ id: "p0", type: "paragraph", content: [] }];
const heading = (id: string): EditOp => ({ op: "insert", blocks: [{ type: "heading", id, text: id }] });
const noLiveValues = async () => liveValueNode("row", { field: "", format: "number" });

describe("createAgentEditSession", () => {
  it("shows each edit as it arrives and undoes the whole turn in one step", async () => {
    const page = historyEditor(start);
    const session = createAgentEditSession(page.editor, noLiveValues);

    await session.apply([heading("a")], new ResultRegistry());
    expect(page.ids()).toEqual(["p0", "a"]);
    await session.apply([heading("b"), { op: "remove", id: "p0" }], new ResultRegistry());
    expect(page.ids()).toEqual(["a", "b"]);
    expect(page.undoSteps()).toBe(0);

    expect(await session.finish()).toBe(true);
    expect(page.ids()).toEqual(["a", "b"]);
    expect(page.undoSteps()).toBe(1);
    page.undo();
    expect(page.ids()).toEqual(["p0"]);
  });

  it("applies results in stream order and keeps going after a failed one", async () => {
    const page = historyEditor(start);
    const session = createAgentEditSession(page.editor, noLiveValues);
    const failed = session.apply([{ op: "update", id: "gone", block: { type: "heading", text: "x" } }], new ResultRegistry());
    const next = session.apply([heading("a")], new ResultRegistry());
    await expect(failed).rejects.toThrow(/gone/);
    await next;
    await session.finish();
    expect(page.ids()).toEqual(["p0", "a"]);
    expect(page.undoSteps()).toBe(1);
  });

  it("finish waits for pending edits, and leaves history alone when the turn changed nothing", async () => {
    const page = historyEditor(start);
    const session = createAgentEditSession(page.editor, noLiveValues);
    void session.apply([heading("late")], new ResultRegistry());
    await session.finish();
    expect(page.ids()).toEqual(["p0", "late"]);

    const idle = historyEditor(start);
    expect(await createAgentEditSession(idle.editor, noLiveValues).finish()).toBe(false);
    expect(idle.undoSteps()).toBe(0);
  });
});

describe("startAgentEditTurn", () => {
  const preview = { previewTenantId: "acme" };

  it("sends the outline and applies each edit_dashboard result; failures come back at the end", async () => {
    const page = historyEditor(start);
    const controller = {
      listBlocks: () => [{ id: "p0", type: "paragraph" }],
      startAgentEdits: () => createAgentEditSession(page.editor, noLiveValues),
    } as unknown as DashboardEditorController;
    const registry = new ResultRegistry();
    const turn = startAgentEditTurn(controller, registry, { question: "q", preview });

    expect(turn.blocks).toEqual([{ id: "p0", type: "paragraph" }]);
    turn.onToolResult("run_sql", { resultId: "r1", sql: "SELECT 1 AS n", datasource: { id: "ds" } });
    turn.onToolResult("edit_dashboard", { ops: [heading("a")] });
    turn.onToolResult("edit_dashboard", { ops: [{ op: "remove", id: "missing-block" }, { op: "update", id: "gone", block: { type: "heading", text: "x" } }] });

    expect(await turn.finish()).toEqual([expect.stringMatching(/gone/)]);
    expect(registry.get("r1")?.query?.sql).toBe("SELECT 1 AS n");
    expect(page.ids()).toEqual(["p0", "a"]);
    expect(page.undoSteps()).toBe(1);
  });

  it("only records results when the editor cannot apply edits (or the turn is a report)", async () => {
    const registry = new ResultRegistry();
    const turn = startAgentEditTurn(undefined, registry, { question: "q", preview });
    turn.onToolResult("edit_dashboard", { ops: [heading("a")] });
    turn.onToolResult("run_sql", { resultId: "r1", sql: "SELECT 1", datasource: { id: "ds" } });
    expect(turn.blocks).toBeUndefined();
    expect(await turn.finish()).toEqual([]);
    expect(registry.get("r1")).toBeDefined();
  });

  it("does not start a session for a host controller without the agent methods", () => {
    const startAgentEdits = vi.fn();
    startAgentEditTurn({ startAgentEdits } as unknown as DashboardEditorController, new ResultRegistry(), { question: "q", preview });
    expect(startAgentEdits).not.toHaveBeenCalled();
  });
});
