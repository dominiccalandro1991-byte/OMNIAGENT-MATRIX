import { z } from "zod";
import { OMNI_LIMITS } from "../src/limits.ts";

export const MAX_REQUEST_BYTES = OMNI_LIMITS.MAX_EVENT_BYTES;
export const MAX_JSON_DEPTH = 16;
export const MAX_CONCURRENCY = 4;
export const OUTBOUND_TIMEOUT_MS = 10_000;

export type BoundedBodyResult =
  | { ok: true; raw: Uint8Array }
  | { ok: false; status: number; code: string; message: string };

export async function readBoundedRawBody(
  req: Request,
  maxBytes: number = MAX_REQUEST_BYTES,
): Promise<BoundedBodyResult> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${maxBytes} bytes.`,
      };
    }
  }

  if (!req.body) {
    return { ok: true, raw: new Uint8Array(0) };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return {
            ok: false,
            status: 413,
            code: "PAYLOAD_TOO_LARGE",
            message: `Request body exceeds ${maxBytes} bytes.`,
          };
        }
        chunks.push(value);
      }
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "BODY_READ_FAILED",
      message: "Failed to read request body.",
    };
  }

  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, raw: out };
}

export function measureJsonDepth(value: unknown, maxAllowed = MAX_JSON_DEPTH): number {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  let deepest = 0;

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    const { node, depth } = current;
    if (depth > deepest) deepest = depth;
    if (deepest > maxAllowed) {
      return deepest;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        stack.push({ node: item, depth: depth + 1 });
      }
    } else if (node !== null && typeof node === "object") {
      for (const val of Object.values(node)) {
        stack.push({ node: val, depth: depth + 1 });
      }
    }
  }
  return deepest;
}

export type ParsedStrictBody<T> =
  | { ok: true; data: T; raw: Uint8Array }
  | { ok: false; status: number; code: string; message: string };

export async function parseStrictJsonBody<S extends z.ZodType>(
  req: Request,
  schema: S,
  maxBytes: number = MAX_REQUEST_BYTES,
  maxDepth: number = MAX_JSON_DEPTH,
): Promise<ParsedStrictBody<z.infer<S>>> {
  const bodyResult = await readBoundedRawBody(req, maxBytes);
  if (!bodyResult.ok) return bodyResult;

  if (bodyResult.raw.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_BODY",
      message: "JSON request body is required.",
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(new TextDecoder().decode(bodyResult.raw));
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Malformed JSON payload.",
    };
  }

  const depth = measureJsonDepth(parsedUnknown, maxDepth);
  if (depth > maxDepth) {
    return {
      ok: false,
      status: 400,
      code: "JSON_DEPTH_EXCEEDED",
      message: `JSON nesting exceeds maximum depth of ${maxDepth}.`,
    };
  }

  const validated = schema.safeParse(parsedUnknown);
  if (!validated.success) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      message: validated.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; "),
    };
  }

  return { ok: true, data: validated.data, raw: bodyResult.raw };
}

export type OriginCheckResult =
  | { ok: true }
  | { ok: false; status: number; code: string; message: string };

export function verifySameOriginMutation(req: Request): OriginCheckResult {
  const expectedHostRaw = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const expectedHost = expectedHostRaw?.split(",")[0]?.trim().toLowerCase();

  const origin = req.headers.get("origin");
  if (origin !== null) {
    if (!expectedHost) {
      return {
        ok: false,
        status: 403,
        code: "ORIGIN_HOST_UNAVAILABLE",
        message: "Unable to verify request host for origin check.",
      };
    }
    try {
      const originUrl = new URL(origin);
      if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
        return {
          ok: false,
          status: 403,
          code: "CROSS_ORIGIN_FORBIDDEN",
          message: "Unsupported Origin protocol.",
        };
      }
      if (originUrl.host.toLowerCase() !== expectedHost) {
        return {
          ok: false,
          status: 403,
          code: "CROSS_ORIGIN_FORBIDDEN",
          message: "Origin header does not match application host.",
        };
      }
    } catch {
      return {
        ok: false,
        status: 403,
        code: "CROSS_ORIGIN_FORBIDDEN",
        message: "Invalid Origin header.",
      };
    }
    return { ok: true };
  }

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return {
      ok: false,
      status: 403,
      code: "CROSS_ORIGIN_FORBIDDEN",
      message: "Cross-site state-changing requests are forbidden.",
    };
  }

  const referer = req.headers.get("referer");
  if (referer !== null) {
    if (!expectedHost) {
      return {
        ok: false,
        status: 403,
        code: "CROSS_ORIGIN_FORBIDDEN",
        message: "Unable to verify Referer host.",
      };
    }
    try {
      const refUrl = new URL(referer);
      if (refUrl.host.toLowerCase() !== expectedHost) {
        return {
          ok: false,
          status: 403,
          code: "CROSS_ORIGIN_FORBIDDEN",
          message: "Referer header does not match application host.",
        };
      }
    } catch {
      return {
        ok: false,
        status: 403,
        code: "CROSS_ORIGIN_FORBIDDEN",
        message: "Invalid Referer header.",
      };
    }
    return { ok: true };
  }

  const hasCookie = Boolean(req.headers.get("cookie"));
  const hasExplicitHeader = Boolean(req.headers.get("x-requested-with"));
  if (hasCookie && !hasExplicitHeader) {
    return {
      ok: false,
      status: 403,
      code: "CSRF_ORIGIN_REQUIRED",
      message: "Cookie-authenticated mutations require an Origin header.",
    };
  }

  return { ok: true };
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const boundedLimit = Math.max(1, Math.min(limit, MAX_CONCURRENCY, items.length));
  const results: Array<R | undefined> = new Array(items.length).fill(undefined);
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers: Array<Promise<void>> = [];
  for (let i = 0; i < boundedLimit; i += 1) {
    workers.push(runWorker());
  }
  await Promise.all(workers);

  const finalized: R[] = [];
  for (const item of results) {
    if (item !== undefined) {
      finalized.push(item);
    }
  }
  return finalized;
}
