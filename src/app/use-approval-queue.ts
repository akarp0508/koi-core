import { useEffect, useState } from "react";
import { z } from "zod";
import { ApprovalQueue } from "../core/approvals.js";
import { SingleValue } from "../core/single-value.js";
import type { VaultPlatform } from "../core/vault-setup.js";

const approvalSettings = z.object({
  /** Tools the user approved "never ask again" on this device. */
  always: z.array(z.string()).default([]),
  /** Every tool approved "never ask again" on this device. */
  allTools: z.boolean().default(false),
});

/**
 * The queue that tool calls wait in for the user's approval. Tools approved "for good" are kept in
 * this device's own settings (outside the vault, so sync never touches them). A new request flags the
 * window when the platform can. Undefined for a moment while the saved choices are read.
 */
export function useApprovalQueue(platform: VaultPlatform): ApprovalQueue | undefined {
  const [queue, setQueue] = useState<ApprovalQueue>();

  useEffect(() => {
    let current = true;
    let stop = () => {};
    (async () => {
      let saved: SingleValue<z.infer<typeof approvalSettings>> | undefined;
      try {
        saved = await SingleValue.open(await platform.configFileSystem(), approvalSettings, "approvals.json");
      } catch {
        // Unreadable settings: approvals still work, they just aren't remembered across restarts.
      }
      if (!current) return;
      const created = new ApprovalQueue({
        always: saved?.get().always,
        onAlwaysChange: (always) => void saved?.update({ always }).catch(() => {}),
        allAlways: saved?.get().allTools,
        onAllAlwaysChange: (allTools) => void saved?.update({ allTools }).catch(() => {}),
      });
      let waiting = 0;
      stop = created.subscribe(() => {
        const now = created.getSnapshot().length;
        if (now > waiting) platform.requestAttention?.();
        waiting = now;
      });
      setQueue(created);
    })();
    return () => {
      current = false;
      stop();
    };
  }, [platform]);

  return queue;
}
