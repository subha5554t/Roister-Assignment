/**
 * Long-lived worker entrypoint.
 *
 * The same `runTick` used by the Vercel tick route will run here for hosts that
 * prefer a background process (Render/Railway/Fly). The pipeline engine lands in
 * Phase 6; this placeholder keeps `npm run worker` valid from Phase 0.
 */
console.log("[worker] roister pipeline worker — implementation lands in Phase 6.");
