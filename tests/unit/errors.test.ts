import { describe, expect, it } from "vitest";
import { z } from "zod";
import { APICallError } from "ai";
import { geminiBillingError } from "@/server/ai";
import { AppError, routeError } from "@/server/errors";

describe("HTTP error mapping", () => {
  it("preserves an intentional bounded public error", async () => {
    const response = routeError(new AppError("QUOTA_REACHED", "The daily limit has been reached.", 429));
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      requestId: expect.any(String),
      error: { code: "QUOTA_REACHED", message: "The daily limit has been reached." },
    });
  });

  it("maps validation failures to a generic invalid request", async () => {
    const rejected = z.object({ token: z.number() }).safeParse({ token: "private input" });
    expect(rejected.success).toBe(false);
    const response = routeError(rejected.error);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("private input");
  });

  it("omits sensitive exception details from unexpected failures", async () => {
    const response = routeError(new Error("private exception details"));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private exception details");
  });
});

describe("Gemini billing error", () => {
  it("exposes a safe billing message for a provider HTTP 402", async () => {
    const providerError = new APICallError({
      url: "https://example.test/embedding",
      requestBodyValues: ["private document"],
      statusCode: 402,
      message: "private provider details",
    });
    const response = routeError(geminiBillingError(providerError));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "GEMINI_BILLING_UNAVAILABLE" } });
    expect(geminiBillingError(new Error("other failure"))).toBeUndefined();
  });
});
