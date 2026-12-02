"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Drives the pipeline from the browser.
 *
 * The server exposes a tick endpoint that advances the campaign by exactly one
 * stage. This component calls it on a short interval while the campaign is
 * running, so a campaign progresses without anybody watching the server and
 * without relying on a cron schedule (which most free tiers throttle).
 *
 * The tick endpoint is idempotent and lease-guarded, so a double click or two
 * open tabs can never run the same stage twice.
 */
export function PipelineTicker({
  campaignId,
  active,
  intervalMs = 2_000,
}: {
  campaignId: string;
  active: boolean;
  intervalMs?: number;
}) {
  const queryClient = useQueryClient();
  const running = useRef(false);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (cancelled || running.current) return;
      running.current = true;

      try {
        const response = await fetch(`/api/campaigns/${campaignId}/tick`, {
          method: "POST",
          headers: { "content-type": "application/json" },
        });

        if (response.ok) {
          const body = (await response.json()) as {
            done?: boolean;
            status?: string;
            reason?: string;
          };

          // Refresh everything the UI shows about this campaign.
          void queryClient.invalidateQueries({ queryKey: ["campaign", campaignId] });
          void queryClient.invalidateQueries({ queryKey: ["campaigns"] });

          // Stop polling once the campaign reached a terminal state.
          if (
            body.done ||
            body.status === "completed" ||
            body.status === "completed_with_errors" ||
            body.status === "paused" ||
            body.status === "failed"
          ) {
            return;
          }
        }
      } catch {
        // A failed poll is not fatal: the next attempt retries.
      } finally {
        running.current = false;
      }

      if (!cancelled) timer = setTimeout(tick, intervalMs);
    };

    // Kick off immediately rather than waiting for the first interval.
    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [campaignId, active, intervalMs, queryClient]);

  return null;
}
