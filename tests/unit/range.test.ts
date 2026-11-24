import { describe, expect, it } from "vitest";
import { byteRange } from "@/server/http/range";

describe("document preview byte ranges", () => {
  it("accepts a bounded, open-ended or suffix byte range", () => {
    expect(byteRange("bytes=4-11", 40)).toEqual({ start: 4, end: 11 });
    expect(byteRange("bytes=4-", 40)).toEqual({ start: 4, end: 39 });
    expect(byteRange("bytes=-6", 40)).toEqual({ start: 34, end: 39 });
    expect(byteRange("bytes=3-99", 40)).toEqual({ start: 3, end: 39 });
  });

  it("rejects unsupported units, multiple ranges and invalid bounds", () => {
    for (const input of ["items=0-10", "bytes=3-2", "bytes=60-", "bytes=-", "bytes=0-1,5-7", "bytes=-0"]) {
      expect(byteRange(input, 40)).toBeNull();
    }
    expect(byteRange("bytes=0-", 0)).toBeNull();
  });
});
