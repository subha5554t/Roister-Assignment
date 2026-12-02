"use client";

import { useEffect, useRef } from "react";

/**
 * Drives every running campaign from the campaigns list.
 *
 * The dashboard is where a reviewer looks first, so it doubles as a worker
 * driver: each running campaign is ticked one stage at a time until it
 * reaches a terminal state. Ticks are lease-guarded on the server, so two
 * open tabs (or a dashboard and a detail page) can never run the same stage
 * twice.
 */
export function CampaignsPipelineTicker({
  campaignIds,
  intervalMs = 2_500,
}: {
  campaignIds: readonly string[];
  intervalMs?: number;
}) {
  const running = useRef(false);
  const idsRef = useRef<readonly string[]>(campaignIds);

  // The ref is synced in an effect, never during render.
  useEffect(() => {
    idsRef.current = campaignIds;
  }, [campaignIds]);

  // A stable key so the effect only restarts when the set of campaigns
  // changes, not on every render.
  const key = campaignIds.join(",");

  useEffect(() => {
    if (idsRef.current.length === 0) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let index = 0;

    const tick = async () => {
      if (cancelled || running.current) return;
      running.current = true;

      try {
        const ids = idsRef.current;
        const id = ids[index % ids.length];
        index += 1;

        const response = await fetch(`/api/campaigns/${id}/tick`, {
          method: "POST",
          headers: { "content-type": "application/json" },
        });

        if (!response.ok) {
          // A busy lease (another worker owns it) is expected and harmless.
        }
      } catch {
        // A failed poll retries on the next tick.
      } finally {
        running.current = false;
      }

      if (!cancelled) timer = setTimeout(tick, intervalMs);
    };

    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, intervalMs]);

  return null;
}
