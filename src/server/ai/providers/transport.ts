import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch } from "undici";
import { AppError } from "../../errors";

type Address = { address: string; family: 4 | 6 };
type Lookup = (hostname: string) => Promise<readonly { address: string; family: number }[]>;
const maxBody = 8 * 1024 * 1024;

function invalidEndpoint(message = "Use a valid provider URL without credentials, a query, or a fragment.") {
  return new AppError("PROVIDER_ENDPOINT_INVALID", message, 422);
}

function hostname(url: URL) {
  return url.hostname.replace(/^\[|\]$/gu, "");
}

function privateOrigins() {
  const entries = (process.env.AI_ALLOWED_PRIVATE_PROVIDER_ORIGINS ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  const origins = new Set<string>();
  for (const entry of entries) {
    try {
      const url = new URL(entry);
      if ((url.protocol === "https:" || url.protocol === "http:") && url.pathname === "/" &&
          !url.username && !url.password && !url.search && !url.hash) origins.add(url.origin);
    } catch {}
  }
  return origins;
}

export function checkProviderAddress(ip: string, localApproved: boolean): Address {
  const family = isIP(ip);
  if (family !== 4 && family !== 6) throw invalidEndpoint("The provider host did not resolve to a supported address.");
  if (ip.includes("%")) throw invalidEndpoint("Scoped provider IP addresses are unavailable.");
  const address = ipaddr.process(ip);
  const range = address.range();
  if (range === "unicast" || (localApproved && ["private", "loopback", "uniqueLocal"].includes(range))) {
    return { address: ip, family };
  }
  throw invalidEndpoint("This provider host resolves to an address that Cognelle cannot access.");
}

export function parseProviderEndpoint(raw: string) {
  if (/[\u0000-\u0020\u007f\\?#]/u.test(raw)) throw invalidEndpoint();
  let url: URL;
  try { url = new URL(raw); } catch { throw invalidEndpoint(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      /%2f|%5c/iu.test(url.pathname) || hostname(url).endsWith(".")) throw invalidEndpoint();
  const approved = privateOrigins().has(url.origin);
  if (url.protocol !== "https:" && !approved) {
    throw invalidEndpoint("Use HTTPS or ask your administrator to approve the exact private provider origin.");
  }
  if (isIP(hostname(url))) checkProviderAddress(hostname(url), approved);
  return url.href.replace(/\/+$/u, "");
}

const resolveAll: Lookup = (name) => lookup(name, { all: true, order: "verbatim" });

export async function resolveProviderAddresses(raw: string, signal: AbortSignal, resolve = resolveAll) {
  const url = new URL(parseProviderEndpoint(raw));
  const host = hostname(url);
  const approved = privateOrigins().has(url.origin);
  signal.throwIfAborted();
  if (isIP(host)) return [checkProviderAddress(host, approved)];
  let removeAbort = () => {};
  try {
    const cancelled = new Promise<never>((_, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      removeAbort = () => signal.removeEventListener("abort", abort);
    });
    const records = await Promise.race([resolve(host), cancelled]);
    if (!records.length) throw invalidEndpoint("The provider host has no usable DNS records.");
    return records.map(({ address }) => checkProviderAddress(address, approved));
  } catch (error) {
    if (error instanceof AppError || signal.aborted) throw error;
    throw invalidEndpoint("The provider host could not be resolved.");
  } finally {
    removeAbort();
  }
}

type ProviderResponse = {
  body: {
    cancel(reason?: unknown): Promise<void>;
    getReader(): {
      read(): Promise<{ done?: boolean; value?: unknown }>;
      cancel(reason?: unknown): Promise<void>;
    };
  } | null;
  status: number;
  statusText: string;
  headers: Iterable<[string, string]>;
};

function boundedResponse(response: ProviderResponse, release: (error?: Error) => void) {
  const headers = new Headers([...response.headers]);
  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel().catch(() => {});
    release();
    throw invalidEndpoint("The provider returned a redirect. Enter its final API URL.");
  }
  if (!response.body) {
    release();
    return new Response(null, { status: response.status, statusText: response.statusText, headers });
  }
  const input = response.body.getReader();
  let bytes = 0;
  const limitError = () => new AppError("PROVIDER_RESPONSE_LIMIT", "The provider response exceeded the configured size limit.", 502);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await input.read();
        if (done) {
          release();
          controller.close();
          return;
        }
        if (!(value instanceof Uint8Array)) {
          throw new AppError("PROVIDER_RESPONSE_INVALID", "The provider returned an unreadable response.", 502);
        }
        bytes += value.byteLength;
        if (bytes > maxBody) {
          await input.cancel();
          throw limitError();
        }
        controller.enqueue(value);
      } catch (error) {
        release(error instanceof Error ? error : undefined);
        controller.error(error);
      }
    },
    async cancel(reason) {
      try { await input.cancel(reason); } finally { release(); }
    },
  });
  return new Response(stream, { status: response.status, statusText: response.statusText, headers });
}

function signalFor(request: Request, timeoutMs: number) {
  return AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
}

export function providerFetch(origin: string, timeoutMs: number, custom: boolean, testFetch?: typeof fetch): typeof fetch {
  const allowed = new URL(origin);
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== allowed.origin || url.username || url.password) {
      throw invalidEndpoint("The provider attempted to use an unexpected destination.");
    }
    const signal = signalFor(request, timeoutMs);
    if (!custom || testFetch) {
      const response = await (testFetch ?? fetch)(request, { redirect: "manual", signal, cache: "no-store" });
      return boundedResponse(response, () => {});
    }

    const checked = new URL(url);
    checked.search = "";
    checked.hash = "";
    const addresses = await resolveProviderAddresses(checked.href, signal);
    const host = hostname(allowed).toLowerCase();
    const agent = new Agent({
      connect: {
        lookup(name, options, callback) {
          if (name.toLowerCase() !== host) {
            callback(Object.assign(new Error("Unexpected provider host"), { code: "EAI_FAIL" }), "", 4);
            return;
          }
          const family = typeof options.family === "number" ? options.family : 0;
          const matches = addresses.filter((address) => !family || address.family === family);
          if (!matches.length) {
            callback(Object.assign(new Error("No verified address for the requested family"), { code: "EAI_FAIL" }), "", 4);
          } else if (options.all) {
            callback(null, matches);
          } else {
            callback(null, matches[0].address, matches[0].family);
          }
        },
      },
    });
    const release = (error?: Error) => {
      if (error) void agent.destroy(error).catch(() => {});
      else void agent.close().catch(() => {});
    };
    try {
      const body = request.body ? await request.arrayBuffer() : undefined;
      const response = await undiciFetch(url, {
        method: request.method,
        headers: [...request.headers],
        body,
        redirect: "manual",
        dispatcher: agent,
        signal,
      });
      return boundedResponse(response, release);
    } catch (error) {
      release(error instanceof Error ? error : undefined);
      if (signal.aborted) throw signal.reason;
      throw error;
    }
  };
}
