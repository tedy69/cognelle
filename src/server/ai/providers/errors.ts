import { APICallError, LoadAPIKeyError } from "ai";
import type { ProviderType } from "@/lib/ai-providers";
import { AppError } from "../../errors";

const providerNames: Partial<Record<ProviderType, string>> = {
  google: "Gemini", openai: "OpenAI", anthropic: "Anthropic", groq: "Groq", openrouter: "OpenRouter",
  deepseek: "DeepSeek", mistral: "Mistral", xai: "xAI", ollama: "Ollama",
};

export function providerHttpError(status: number, provider?: ProviderType | "test", upstreamCode?: string) {
  const name = (provider && provider !== "test" && providerNames[provider]) || "The provider";
  if (status === 401) return new AppError("PROVIDER_CREDENTIAL_INVALID", `${name} could not validate the API key. Check or replace it in Intelligence.`, 401);
  if (status === 403) return new AppError("PROVIDER_PERMISSION", `${name} denied this request. Check the API key’s access and account permissions.`, 403);
  if (status === 402 || upstreamCode === "insufficient_balance" || upstreamCode === "billing_hard_limit_reached") {
    return new AppError("PROVIDER_BILLING_REQUIRED", `${name} needs available account credit or billing. Check your provider account.`, 402);
  }
  if (status === 429 || upstreamCode === "insufficient_quota" || upstreamCode === "RESOURCE_EXHAUSTED") {
    return new AppError("PROVIDER_RATE_LIMIT", `${name} reached its rate limit. Try again after the limit resets.`, 429);
  }
  if (status === 404 || upstreamCode === "model_not_found") {
    return new AppError("PROVIDER_MODEL_UNAVAILABLE", `${name} could not find the requested model or operation. Check its identifier and availability.`, 404);
  }
  if (status === 413 || upstreamCode === "context_length_exceeded") {
    return new AppError("PROVIDER_CONTEXT_LIMIT", `${name} rejected the context length. Shorten the input or choose a model with a larger window.`, 413);
  }
  if (status === 408 || status === 504) {
    return new AppError("PROVIDER_TIMEOUT", `${name} did not respond in time. Try again.`, 504);
  }
  if (status === 400 || status === 422) {
    return new AppError("PROVIDER_INPUT_UNSUPPORTED", `${name} rejected the request. Check whether the selected model supports this operation.`, 422);
  }
  return new AppError("PROVIDER_UNAVAILABLE", `${name} is temporarily unavailable. Try again shortly.`, 503);
}

function upstreamCode(error: { data?: unknown; responseBody?: string }) {
  const body = error.data;
  if (body && typeof body === "object") {
    const nested = "error" in body && body.error && typeof body.error === "object" ? body.error : body;
    const code = "code" in nested ? nested.code : "status" in nested ? nested.status : undefined;
    if (typeof code === "string") return code;
  }
  if (error.responseBody && error.responseBody.length <= 8192) {
    try {
      const data: unknown = JSON.parse(error.responseBody);
      return upstreamCode({ data });
    } catch {}
  }
}

export function normalizeProviderError(error: unknown, provider?: ProviderType | "test"): AppError {
  if (error instanceof AppError) return error;
  if (APICallError.isInstance(error)) {
    if (error.cause instanceof AppError) return error.cause;
    return providerHttpError(error.statusCode ?? 503, provider, upstreamCode(error));
  }
  if (LoadAPIKeyError.isInstance(error)) return providerHttpError(401, provider);
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return providerHttpError(408, provider);
    if (error.name === "AI_InvalidResponseDataError" || error.name === "AI_JSONParseError" || error.name === "SyntaxError") {
      return new AppError("PROVIDER_RESPONSE_INVALID", "The provider returned an unreadable response. Check the model and connection.", 502);
    }
    if (error.cause && error.cause !== error && (error.cause instanceof AppError || APICallError.isInstance(error.cause))) {
      return normalizeProviderError(error.cause, provider);
    }
  }
  return providerHttpError(503, provider);
}
