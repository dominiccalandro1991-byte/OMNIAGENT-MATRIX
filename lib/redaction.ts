const SENSITIVE_KEY_FRAGMENTS = [
  "secret",
  "token",
  "password",
  "passwd",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "privatekey",
  "private_key",
  "service_role",
  "database_url",
  "webhook",
  "credential",
];

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk_(live|test)_[A-Za-z0-9]{10,}\b/g,
  /\brk_(live|test)_[A-Za-z0-9]{10,}\b/g,
  /\bwhsec_[A-Za-z0-9]{10,}\b/g,
  /\bsk-or-v1-[A-Za-z0-9]{10,}\b/g,
  /\bxai-[A-Za-z0-9_-]{10,}\b/g,
  /\bghp_[A-Za-z0-9]{12,}\b/g,
  /\bAIza[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi,
  /\bpostgres(?:ql)?:\/\/[^\s"']+/gi,
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return SENSITIVE_KEY_FRAGMENTS.some((frag) => normalized.includes(frag));
}

export function redactStringSecrets(input: string): string {
  let out = input;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out;
}

export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 16) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactStringSecrets(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSecrets(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}
