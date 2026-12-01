import { describe, expect, it } from "vitest";
import { decideReportMode, isDashboardEditTurn, looksLikeReportRequest, parseStoredPreference, looksLikeDashboardEdit } from "./reportRouting";

const auto = (text: string, hasPriorTurns = false, hasTaggedCharts = false) =>
  decideReportMode({ text, preference: "auto", hasTaggedCharts, hasPriorTurns });

describe("auto routing: broad topics become reports", () => {
  it.each([
    "signups",
    "user growth",
    "revenue",
    "churn",
    "Customer retention",
    "give me a report on signups",
    "signups overview",
    "how are we doing",
    "analyze our onboarding",
    "give me the full picture of revenue",
  ])("%s -> report", (text) => {
    expect(auto(text)).toBe(true);
  });
});

describe("auto routing: specific questions get a quick answer", () => {
  it.each([
    "how many signups are there in total?",
    "what is our revenue",
    "top 5 customers by revenue",
    "signups by plan",
    "signups last month",
    "show me a bar chart of signups",
    "list the newest users",
    "average order value",
    "signups per week",
    "why did signups drop?",
    "count users",
  ])("%s -> quick", (text) => {
    expect(auto(text)).toBe(false);
  });
});

describe("auto routing: conversation state", () => {
  it("short topic words in an existing conversation are follow-ups, not new reports", () => {
    expect(auto("signups", true)).toBe(false);
    expect(auto("make it weekly", true)).toBe(false);
    expect(auto("break that down by source", true)).toBe(false);
  });

  it("an explicit report request still works mid-conversation", () => {
    expect(auto("now give me a report on churn", true)).toBe(false);
    expect(auto("report on churn", true)).toBe(true);
  });

  it("tagged charts always go to the regular agent", () => {
    expect(auto("signups", false, true)).toBe(false);
    expect(decideReportMode({ text: "signups", preference: "report", hasTaggedCharts: true, hasPriorTurns: false })).toBe(false);
  });

  it("empty text is never a report", () => {
    expect(looksLikeReportRequest("   ", false)).toBe(false);
  });
});

describe("manual preference overrides the heuristic", () => {
  it("report always runs a report, quick never does", () => {
    expect(decideReportMode({ text: "how many signups?", preference: "report", hasTaggedCharts: false, hasPriorTurns: true })).toBe(true);
    expect(decideReportMode({ text: "signups", preference: "quick", hasTaggedCharts: false, hasPriorTurns: false })).toBe(false);
  });
});

describe("stored preference", () => {
  it("migrates the old boolean toggle", () => {
    expect(parseStoredPreference("true")).toBe("auto");
    expect(parseStoredPreference("false")).toBe("quick");
    expect(parseStoredPreference(null)).toBe("auto");
    expect(parseStoredPreference("report")).toBe("report");
    expect(parseStoredPreference("garbage")).toBe("auto");
  });
});

describe("dashboard edit requests (QUE-109)", () => {
  const route = (text: string, canEditDashboard: boolean, hasPriorTurns = false) =>
    decideReportMode({ text, preference: "auto", hasTaggedCharts: false, hasPriorTurns, canEditDashboard });

  it("go to the agent when the editor can apply its edits, even when they read like a report", () => {
    expect(looksLikeDashboardEdit("build a customer health dashboard")).toBe(true);
    expect(looksLikeDashboardEdit("Make this an analysis of churn")).toBe(true);
    expect(looksLikeDashboardEdit("turn it into a story")).toBe(true);
    expect(looksLikeDashboardEdit("change the trend chart to monthly")).toBe(true);
    expect(looksLikeDashboardEdit("add a KPI row")).toBe(true);
    expect(route("build a KPI overview dashboard", true)).toBe(false);
    expect(route("make this an analysis of churn", true, true)).toBe(false);
  });

  it("find the layout request in a later sentence of the message", () => {
    expect(looksLikeDashboardEdit("Walk me through Black Friday for Fjellbu. Where did the money come from? Make it a story.")).toBe(true);
    expect(looksLikeDashboardEdit("Did BF30 pay off? Turn this into an analysis.")).toBe(true);
    expect(looksLikeDashboardEdit("Where did the money come from? Show me a chart.")).toBe(false);
    expect(looksLikeDashboardEdit("What changed this week? Make sure it uses net revenue.")).toBe(false);
  });

  it("leave questions and editors without edit support as before", () => {
    expect(looksLikeDashboardEdit("how many workspaces are active?")).toBe(false);
    expect(looksLikeDashboardEdit("key metrics overview")).toBe(false);
    expect(route("key metrics overview", true)).toBe(true);
    expect(route("build a KPI overview dashboard", false)).toBe(true);
  });
});

describe("isDashboardEditTurn (one predicate for routing and the panel)", () => {
  it("is an editor turn only when the editor can apply edits and the message asks for one", () => {
    expect(isDashboardEditTurn({ text: "build a KPI dashboard", canEditDashboard: true })).toBe(true);
    expect(isDashboardEditTurn({ text: "how many workspaces are active?", canEditDashboard: true })).toBe(false);
    expect(isDashboardEditTurn({ text: "build a KPI dashboard", canEditDashboard: false })).toBe(false);
  });
});
