export interface HelperIdentity {
  device: string;
  pid: number;
}

/**
 * Resolve only owned helpers whose current per-device state file still names
 * the same PID. Callers must use the returned identity immediately before
 * signalling so a stale ownership record cannot target a replacement helper.
 */
export function verifiedOwnedHelpers(
  owned: HelperIdentity[],
  readCurrent: (device: string) => HelperIdentity | null,
): HelperIdentity[] {
  const verified: HelperIdentity[] = [];
  const seen = new Set<string>();

  for (const helper of owned) {
    const key = `${helper.device}:${helper.pid}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const current = readCurrent(helper.device);
    if (current?.device === helper.device && current.pid === helper.pid) {
      verified.push(helper);
    }
  }

  return verified;
}
