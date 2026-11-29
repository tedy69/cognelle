import { describe, expect, it } from "vitest";
import { deterministicEmbedding, normalizeEmbedding } from "@/server/ai/embeddings/driver";
import { embeddingVersion } from "@/server/ai/embeddings/profiles";

describe("embedding profile contracts", () => {
  it("preserves legacy fingerprints and identifies model, dimensions, and custom endpoint", () => {
    expect(embeddingVersion("test", "hash-words-v1", 768)).toBe("fixture:hash-words-v1:768:l2");
    expect(embeddingVersion("gemini", "gemini-embedding-001", 768)).toBe("gemini:gemini-embedding-001:768:l2:retrieval-tasks");
    const original = embeddingVersion("openai-compatible", "example", 96, "http://model-1.invalid/v1");
    expect(original).not.toBe(embeddingVersion("openai-compatible", "example", 96, "http://model-2.invalid/v1"));
    expect(original).not.toContain("model-1.invalid");
  });

  it("validates a provider result's dimensions and finite nonzero norm", () => {
    expect(normalizeEmbedding([3, 4], 2)).toEqual([0.6, 0.8]);
    expect(() => normalizeEmbedding([1, 2], 1)).toThrow(/incompatible dimensions/);
    expect(() => normalizeEmbedding([1, Number.NaN], 2)).toThrow(/incompatible dimensions/);
    expect(() => normalizeEmbedding([0, 0], 2)).toThrow(/normalized/);
  });

  it("keeps fixture requests deterministic and variant by profile even at equal dimensions", () => {
    const first = deterministicEmbedding("blue dial calibration", 96, "profile-a");
    expect(first).toHaveLength(96);
    expect(first).toEqual(deterministicEmbedding("blue dial calibration", 96, "profile-a"));
    expect(first).not.toEqual(deterministicEmbedding("blue dial calibration", 96, "profile-b"));
  });
});
