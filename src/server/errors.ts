import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import { logger } from "./logger";

export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const missing = (resource: string) =>
  new AppError("NOT_FOUND", `${resource} is unavailable.`, 404);

export function routeError(error: unknown) {
  const requestId = randomUUID();
  const normalized = error instanceof AppError
    ? error
    : error instanceof ZodError
      ? new AppError("INVALID_REQUEST", "Check the submitted fields and try again.", 400)
      : new AppError("INTERNAL_ERROR", "Cognelle could not complete that request.", 500);
  if (normalized.status >= 500 && !(error instanceof AppError)) {
    logger.error({ requestId, kind: error instanceof Error ? error.name : typeof error }, "Request failed");
  }
  return Response.json(
    { error: { code: normalized.code, message: normalized.message }, requestId },
    { status: normalized.status },
  );
}
