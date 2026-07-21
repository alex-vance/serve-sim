import { randomBytes, timingSafeEqual } from "crypto";
import { spawn, type ChildProcess } from "child_process";
import { appendFileSync, existsSync } from "fs";
import { join } from "path";

const ACCESS_COOKIE = "serve_sim_access";
const QUICK_TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

export interface QuickTunnel {
  url: string;
  child: ChildProcess;
}

export function createTunnelAccessToken(): string {
  return randomBytes(32).toString("base64url");
}

function tokensMatch(actual: string | null | undefined, expected: string): boolean {
  if (!actual) return false;
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return null;
}

function requestOriginMatchesHost(request: Request, url: URL): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}

/**
 * Require the unguessable launch URL once, then keep the browser authorized
 * with a host-only cookie. Quick Tunnels do not provide authentication, and
 * serve-sim's preview can execute simulator-management commands on the host.
 */
export function authorizeTunnelRequest(request: Request, expectedToken: string): Response | null {
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token");

  if (request.method === "GET" && tokensMatch(queryToken, expectedToken)) {
    url.searchParams.delete("token");
    const forwardedProto = request.headers.get("x-forwarded-proto");
    const secure = forwardedProto === "https" || url.protocol === "https:";
    const cookie = [
      `${ACCESS_COOKIE}=${expectedToken}`,
      "HttpOnly",
      "SameSite=Strict",
      "Path=/",
      "Max-Age=86400",
      secure ? "Secure" : "",
    ].filter(Boolean).join("; ");
    const location = url.pathname + (url.searchParams.size > 0 ? `?${url.searchParams}` : "");
    return new Response(null, {
      status: 302,
      headers: {
        Location: location || "/",
        "Set-Cookie": cookie,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  const authorized = tokensMatch(cookieValue(request.headers.get("cookie"), ACCESS_COOKIE), expectedToken);
  if (!authorized) {
    return new Response("Unauthorized. Use the complete private URL printed by serve-sim.\n", {
      status: 401,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  // A sibling trycloudflare.com page is considered same-site by browsers.
  // Check the exact origin as well so it cannot drive /exec or open a control
  // WebSocket with the host-only cookie.
  if (!requestOriginMatchesHost(request, url)) {
    return new Response("Forbidden origin.\n", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  return null;
}

export function findCloudflared(): string | null {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    if (!directory) continue;
    const candidate = join(directory, "cloudflared");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function startQuickTunnel(
  cloudflaredPath: string,
  originUrl: string,
  logFile: string,
): Promise<QuickTunnel> {
  return new Promise((resolve, reject) => {
    // /dev/null deliberately bypasses a user-level config.yml, which
    // Cloudflare documents as incompatible with Quick Tunnels.
    const child = spawn(cloudflaredPath, [
      "tunnel",
      "--config", "/dev/null",
      "--no-autoupdate",
      "--url", originUrl,
      "--loglevel", "info",
    ], { stdio: ["ignore", "pipe", "pipe"] });

    let settled = false;
    let diagnostics = "";
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error(`Timed out waiting for a Quick Tunnel URL.\n${diagnostics.trim()}`));
    }, 30_000);

    const consume = (chunk: Buffer | string) => {
      const text = chunk.toString();
      try { appendFileSync(logFile, text); } catch {}
      diagnostics = (diagnostics + text).slice(-16_000);
      if (settled) return;
      const match = text.match(QUICK_TUNNEL_URL_RE) ?? diagnostics.match(QUICK_TUNNEL_URL_RE);
      if (!match) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ url: match[0], child });
    };

    child.stdout?.on("data", consume);
    child.stderr?.on("data", consume);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(
        `cloudflared exited before creating a Quick Tunnel (code=${code}, signal=${signal}).\n${diagnostics.trim()}`,
      ));
    });
  });
}
