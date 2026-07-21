import { describe, expect, test } from "bun:test";
import { verifiedOwnedHelpers, type HelperIdentity } from "../helper-ownership";

describe("helper ownership verification", () => {
  test("rejects a stale PID after a device helper is replaced", () => {
    const owned = [{ device: "device-a", pid: 100 }];
    const current = new Map<string, HelperIdentity>([
      ["device-a", { device: "device-a", pid: 200 }],
    ]);

    expect(verifiedOwnedHelpers(owned, (device) => current.get(device) ?? null)).toEqual([]);
  });

  test("accepts the replacement after ownership is updated", () => {
    const owned = [{ device: "device-b", pid: 200 }];
    const current = new Map<string, HelperIdentity>([
      ["device-b", { device: "device-b", pid: 200 }],
    ]);

    expect(verifiedOwnedHelpers(owned, (device) => current.get(device) ?? null)).toEqual(owned);
  });

  test("deduplicates identities before shutdown", () => {
    const helper = { device: "device-a", pid: 100 };
    expect(verifiedOwnedHelpers([helper, helper], () => helper)).toEqual([helper]);
  });
});
