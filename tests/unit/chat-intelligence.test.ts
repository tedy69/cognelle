import { describe, expect, it } from "vitest";
import { estimateTokens } from "@/server/chunking";
import { summarizeTurns } from "@/server/conversation-memory";
import { intersectScope, knowledgeInput } from "@/server/http/knowledge-tool";

describe("chat intelligence", () => {
  it("treats a tool scope as a narrowing filter and preserves an explicit empty selection", () => {
    expect(intersectScope(["first", "second"], ["second", "unselected"])).toEqual(["second"]);
    expect(intersectScope(["first"], [])).toEqual([]);
    expect(intersectScope([], null)).toEqual([]);
    expect(intersectScope(null, ["first"])).toEqual(["first"]);
    expect(intersectScope(["first"], null)).toEqual(["first"]);
  });

  it("bounds tool inputs and rejects model-supplied authorization fields", () => {
    expect(knowledgeInput.safeParse({ query: "reference manual", limit: 5 }).success).toBe(true);
    expect(knowledgeInput.safeParse({ query: "reference manual", limit: 20 }).success).toBe(false);
    expect(knowledgeInput.safeParse({ query: "reference manual", workspaceId: "another workspace" }).success).toBe(false);
    expect(knowledgeInput.safeParse({ query: "reference manual", sourceIds: ["invalid"] }).success).toBe(false);
  });

  it("prioritizes newer conversation excerpts and stays within the summary budget", () => {
    const summary = summarizeTurns("User: " + "old context ".repeat(100), [
      { sequence: "8", role: "user", status: "complete", parts: [{ type: "text", text: "Remember case PORT-917." }] },
      { sequence: "9", role: "assistant", status: "complete", parts: [{ type: "text", text: "The follow-up is in nineteen minutes." }] },
    ], 36);
    expect(summary).toContain("PORT-917");
    expect(summary).toContain("nineteen minutes");
    expect(summary).not.toContain("old context");
    expect(estimateTokens(summary)).toBeLessThanOrEqual(36);
  });
});
