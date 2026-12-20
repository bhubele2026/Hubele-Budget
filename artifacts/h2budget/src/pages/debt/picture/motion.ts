// THE DEBT PICTURE'S TIMINGS THAT SCRIPT READS, in one place (the run's length is `RUN_SECONDS` in useClock.ts; the CSS-driven durations are the
// `--dp-*` custom properties in index.css). Tune them together. Reduced motion and lite never ease at all.

/** How soon a circle follows a new reading: the time constant (ms) of an ease-out with no overshoot. */
export const TAU_SHAPE_MS = 400;
/** A piece that is going: its last shrink to nothing takes about 900 ms. */
export const TAU_GONE_MS = 215;
/** How soon a cluster follows its place (making room, drifting back after a drag), time constant in ms. */
export const TAU_MOVE_MS = 300;
/** The longest anything keeps settling after a press, a release or a plan point, then it snaps to rest and the loop stops. */
export const SETTLE_MS = 2800;
