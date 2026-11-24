import { describe, expect, it } from "vitest";
import { readJson, readUpload } from "@/server/http/request";

describe("bounded HTTP input", () => {
  it("accepts JSON and rejects a malformed body with a safe error", async () => {
    const request = new Request("http://localhost/api", { method: "POST", body: '{"title":"Cognelle"}' });
    expect(await readJson(request)).toEqual({ title: "Cognelle" });
    const malformed = new Request("http://localhost/api", { method: "POST", body: "invalid" });
    await expect(readJson(malformed)).rejects.toMatchObject({ code: "INVALID_JSON" });
  });

  it("rejects large JSON whether or not a length header exists", async () => {
    const body = JSON.stringify({ text: "a".repeat(25 * 1024) });
    for (const headers of [undefined, { "Content-Length": String(Buffer.byteLength(body)) }]) {
      const request = new Request("http://localhost/api", { method: "POST", headers, body });
      await expect(readJson(request)).rejects.toMatchObject({ status: 413, code: "BODY_TOO_LARGE" });
    }
  });

  it("rejects multiple files and enforces the payload limit", async () => {
    const file = new File(["fixture"], "notes.txt", { type: "text/plain" });
    const form = new FormData();
    form.append("file", file);
    const request = () => new Request("http://localhost/api", { method: "POST", body: form });
    await expect(readUpload(request(), 6)).rejects.toMatchObject({ status: 413, code: "FILE_TOO_LARGE" });
    const result = await readUpload(request(), 7);
    expect(await result.text()).toBe("fixture");
    form.append("file", file);
    await expect(readUpload(request(), 100)).rejects.toMatchObject({ code: "INVALID_UPLOAD" });
  });
});
