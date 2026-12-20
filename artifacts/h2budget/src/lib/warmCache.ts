// (PERF) The cache options a warm-up read carries, spelled out. They are the SAME numbers the page's own hook ends up with
// (App.tsx's defaults and `setQueryDefaults` families), so a warmed answer is "fresh" for exactly as long as the page would
// call it fresh, and is kept as long: never a shorter life than the page expects, never a longer one.
export const MIN = 60_000;
/** App default: `/api/budget/months/*`, weekly split, balance history, … (App.tsx `defaultOptions.queries`). */
export const WARM_DEFAULT = { staleTime: 5 * MIN, gcTime: 30 * MIN } as const;
/** App.tsx SLOW_CACHE families: settings, categories, debts, recurring items, avalanche settings and extra, Plaid items. */
export const WARM_SLOW = { staleTime: 30 * MIN, gcTime: 30 * MIN } as const;
/** App.tsx FORECAST_CACHE: the 90-day bundle and its cash signal. */
export const WARM_FORECAST = { staleTime: 5 * MIN, gcTime: 30 * MIN } as const;
/** App.tsx TXN_CACHE: transaction windows. */
export const WARM_TXN = { staleTime: 2 * MIN, gcTime: 30 * MIN } as const;
