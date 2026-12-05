import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { nextCookies } from "better-auth/next-js";
import { ensureNeonMigrations, getNeonPool } from "./db.ts";

function getGlobalMemoryAuthDb(): Record<string, Array<Record<string, unknown>>> {
  const g = globalThis as {
    __omniBetterAuthMemDb?: Record<string, Array<Record<string, unknown>>>;
  };
  if (!g.__omniBetterAuthMemDb) {
    g.__omniBetterAuthMemDb = {
      user: [],
      session: [],
      account: [],
      verification: [],
    };
  }
  return g.__omniBetterAuthMemDb;
}

function resolveAuthSecret(): string {
  const envSecret = process.env.BETTER_AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (process.env.VERCEL_ENV === "production") {
    throw new Error("BETTER_AUTH_SECRET must be configured in production.");
  }
  const g = globalThis as { __omniEphemeralAuthSecret?: string };
  if (!g.__omniEphemeralAuthSecret) {
    g.__omniEphemeralAuthSecret = randomBytes(32).toString("hex");
  }
  return g.__omniEphemeralAuthSecret;
}

function resolveTrustedOrigins(request?: Request): string[] {
  const origins = new Set<string>([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrl) origins.add(appUrl);
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) origins.add(`https://${vercelUrl}`);

  if (request) {
    const reqOrigin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (reqOrigin && host) {
      try {
        const parsedOrigin = new URL(reqOrigin);
        const normalizedHost = host.split(",")[0]?.trim().toLowerCase();
        if (normalizedHost && parsedOrigin.host.toLowerCase() === normalizedHost) {
          origins.add(parsedOrigin.origin);
        }
      } catch {
        // Ignore malformed origin header
      }
    }
    if (process.env.VERCEL_ENV !== "production" && reqOrigin) {
      try {
        const parsedOrigin = new URL(reqOrigin);
        if (
          parsedOrigin.hostname.endsWith(".run.app") ||
          parsedOrigin.hostname.endsWith(".vercel.app") ||
          parsedOrigin.hostname === "localhost" ||
          parsedOrigin.hostname === "127.0.0.1"
        ) {
          origins.add(parsedOrigin.origin);
        }
      } catch {
        // Ignore malformed origin
      }
    }
  }

  return Array.from(origins);
}

const neonPool = getNeonPool();

export const auth = betterAuth({
  secret: resolveAuthSecret(),
  database: neonPool ?? memoryAdapter(getGlobalMemoryAuthDb()),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  trustedOrigins: async (request) => resolveTrustedOrigins(request),
  advanced: {
    useSecureCookies: process.env.VERCEL_ENV === "production",
    trustedProxyHeaders: true,
    defaultCookieAttributes:
      process.env.VERCEL_ENV === "production" || Boolean(process.env.K_SERVICE)
        ? { sameSite: "none", secure: true, partitioned: true }
        : undefined,
  },
  plugins: [nextCookies()],
});

export interface AuthenticatedOperator {
  userId: string;
  email: string;
  name: string;
}

export async function getSessionOperator(req: Request): Promise<AuthenticatedOperator | null> {
  if (neonPool) {
    await ensureNeonMigrations();
  }
  try {
    const sessionData = await auth.api.getSession({
      headers: req.headers,
    });
    if (!sessionData || !sessionData.user) {
      return null;
    }
    return {
      userId: sessionData.user.id,
      email: sessionData.user.email,
      name: sessionData.user.name,
    };
  } catch {
    return null;
  }
}

export function isPreviewModeAllowed(): boolean {
  return process.env.VERCEL_ENV !== "production" && process.env.NODE_ENV !== "production";
}
