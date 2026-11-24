import { beforeEach, describe, expect, it, vi } from "vitest";
import { mentionsKnowledge, retrievalSignals, shouldRetrieve } from "@/server/http/chat-policy";
import { hasKnowledgeMatch } from "@/server/retrieval";

vi.mock("@/server/retrieval", () => ({ hasKnowledgeMatch: vi.fn() }));

describe("intelligence routing", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("skips the knowledge probe for General and an explicitly empty scope", async () => {
    expect(await shouldRetrieve("workspace", { mode: "general", documentIds: ["document"] }, "Use my files")).toBe(false);
    expect(await shouldRetrieve("workspace", { mode: "auto", documentIds: [] }, "Use my files")).toBe(false);
    expect(await shouldRetrieve("workspace", { mode: "knowledge", documentIds: [] }, "Use my files")).toBe(false);
    expect(hasKnowledgeMatch).not.toHaveBeenCalled();
  });

  it("uses explicit indexed scope and source language without a separate probe", async () => {
    expect(await shouldRetrieve("workspace", { mode: "knowledge", documentIds: null }, "Explain the deadline")).toBe(true);
    expect(await shouldRetrieve("workspace", { mode: "auto", documentIds: ["document"] }, "Explain the deadline")).toBe(true);
    expect(await shouldRetrieve("workspace", { mode: "auto", documentIds: null }, "Summarize my documents")).toBe(true);
    expect(mentionsKnowledge("Menurut dokumen saya, berapa biayanya?")).toBe(true);
    expect(hasKnowledgeMatch).not.toHaveBeenCalled();
  });

  it("checks distinct meaningful terms and exact identifiers locally for other Auto questions", async () => {
    vi.mocked(hasKnowledgeMatch).mockResolvedValue(false);
    expect(await shouldRetrieve("workspace", { mode: "auto", documentIds: null }, "What is the HBR-204 deadline?")).toBe(false);
    expect(hasKnowledgeMatch).toHaveBeenCalledWith("workspace", null, ["hbr-204", "deadline"], ["hbr-204"]);
    expect(retrievalSignals("Tolong jelaskan deadline deadline tersebut.")).toEqual({ terms: ["deadline"], identifiers: [] });
  });
});
