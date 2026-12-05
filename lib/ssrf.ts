import dns from "node:dns/promises";
import net from "node:net";

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsAddressRecord[]>;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "169.254.169.254",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function inCidr4(ipInt: number, baseIp: string, maskBits: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function extractMappedIpv4(ipv6: string): string | null {
  const lower = ipv6.toLowerCase();
  if (!lower.startsWith("::ffff:")) return null;
  const tail = lower.slice(7);
  if (net.isIPv4(tail)) return tail;
  const hexParts = tail.split(":");
  if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
    const hi = parseInt(hexParts[0], 16);
    const lo = parseInt(hexParts[1], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, "");
  const ip = trimmed.split("%")[0] ?? trimmed;
  const version = net.isIP(ip);
  if (version === 0) return true;

  if (version === 4) {
    const ipInt = ipv4ToInt(ip);
    if (ipInt === null) return true;
    return (
      inCidr4(ipInt, "0.0.0.0", 8) ||
      inCidr4(ipInt, "10.0.0.0", 8) ||
      inCidr4(ipInt, "100.64.0.0", 10) ||
      inCidr4(ipInt, "127.0.0.0", 8) ||
      inCidr4(ipInt, "169.254.0.0", 16) ||
      inCidr4(ipInt, "172.16.0.0", 12) ||
      inCidr4(ipInt, "192.0.0.0", 24) ||
      inCidr4(ipInt, "192.0.2.0", 24) ||
      inCidr4(ipInt, "192.168.0.0", 16) ||
      inCidr4(ipInt, "198.18.0.0", 15) ||
      inCidr4(ipInt, "198.51.100.0", 24) ||
      inCidr4(ipInt, "203.0.113.0", 24) ||
      inCidr4(ipInt, "224.0.0.0", 4) ||
      inCidr4(ipInt, "240.0.0.0", 4)
    );
  }

  const mappedV4 = extractMappedIpv4(ip);
  if (mappedV4 !== null) {
    return isPrivateOrReservedIp(mappedV4);
  }

  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 ULA
  if (
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true; // fe80::/10 link-local
  }
  if (lower.startsWith("ff")) return true; // ff00::/8 multicast
  return false;
}

export type SafeUrlResult =
  | { ok: true; url: URL; resolvedIps: string[] }
  | { ok: false; status: number; code: string; message: string };

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true, verbatim: true });
};

export async function assertSafeOutboundUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<SafeUrlResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_TARGET_URL",
      message: "Target URL is malformed.",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      status: 403,
      code: "SSRF_HTTPS_REQUIRED",
      message: "Outbound URLs must use https:// strictly.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: 403,
      code: "SSRF_CREDENTIALS_FORBIDDEN",
      message: "Embedded credentials in outbound URLs are forbidden.",
    };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return {
      ok: false,
      status: 403,
      code: "SSRF_BLOCKED_HOST",
      message: "Outbound target host is blocked by SSRF policy.",
    };
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return {
        ok: false,
        status: 403,
        code: "SSRF_PRIVATE_IP",
        message: "Direct private, loopback, or metadata IP targets are blocked.",
      };
    }
    return { ok: true, url: parsed, resolvedIps: [hostname] };
  }

  try {
    const records = await lookupFn(hostname);
    if (records.length === 0) {
      return {
        ok: false,
        status: 400,
        code: "DNS_RESOLUTION_EMPTY",
        message: "Target hostname did not resolve to any address.",
      };
    }
    const resolvedIps: string[] = [];
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return {
          ok: false,
          status: 403,
          code: "SSRF_DNS_REBINDING_BLOCKED",
          message: "Target hostname resolved to a private or reserved IP address.",
        };
      }
      resolvedIps.push(rec.address);
    }
    return { ok: true, url: parsed, resolvedIps };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "DNS_RESOLUTION_FAILED",
      message: "Unable to resolve outbound target hostname.",
    };
  }
}

export function sanitizeDisplayHref(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
