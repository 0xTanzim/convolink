import { describe, expect, it } from "bun:test";
import { LockService } from "../../src/core/services/lock.service.js";

describe("LockService heartbeat renewal", () => {
  it("renews expiresAt during long-running withLock execution and cleans up on completion", async () => {
    const svc = new LockService();
    const targetId = `hb-test-${Date.now()}`;
    let lockedMidway = false;

    await svc.withLock(
      targetId,
      async () => {
        await new Promise((r) => setTimeout(r, 150));
        lockedMidway = svc.isLocked(targetId);
      },
      { ttlMs: 100, renewIntervalMs: 35 },
    );

    expect(lockedMidway).toBe(true);
    expect(svc.isLocked(targetId)).toBe(false);
  });
});
