import { describe, expect, test } from "bun:test";
import { authorizeTunnelRequest } from "../quick-tunnel";

const TOKEN = "a".repeat(43);
const PUBLIC_URL = "https://example-preview.trycloudflare.com";

describe("Quick Tunnel access gate", () => {
  test("exchanges the private launch token for a secure host-only cookie", async () => {
    const response = authorizeTunnelRequest(new Request(`${PUBLIC_URL}/?token=${TOKEN}`, {
      headers: { "x-forwarded-proto": "https" },
    }), TOKEN);

    expect(response?.status).toBe(302);
    expect(response?.headers.get("location")).toBe("/");
    expect(response?.headers.get("set-cookie")).toContain(`serve_sim_access=${TOKEN}`);
    expect(response?.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response?.headers.get("set-cookie")).toContain("SameSite=Strict");
    expect(response?.headers.get("set-cookie")).toContain("Secure");
    expect(await response?.text()).toBe("");
  });

  test("accepts the access cookie for same-origin requests", () => {
    const response = authorizeTunnelRequest(new Request(`${PUBLIC_URL}/exec`, {
      method: "POST",
      headers: {
        cookie: `serve_sim_access=${TOKEN}`,
        origin: PUBLIC_URL,
      },
    }), TOKEN);

    expect(response).toBeNull();
  });

  test("rejects missing credentials", () => {
    const response = authorizeTunnelRequest(new Request(PUBLIC_URL), TOKEN);
    expect(response?.status).toBe(401);
  });

  test("rejects a sibling trycloudflare origin even with the cookie", () => {
    const response = authorizeTunnelRequest(new Request(`${PUBLIC_URL}/exec`, {
      method: "POST",
      headers: {
        cookie: `serve_sim_access=${TOKEN}`,
        origin: "https://attacker.trycloudflare.com",
      },
    }), TOKEN);

    expect(response?.status).toBe(403);
  });
});
