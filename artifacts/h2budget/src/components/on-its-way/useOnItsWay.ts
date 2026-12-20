import { getGetOnItsWayQueryKey, useGetOnItsWay } from "@workspace/api-client-react/features";

/**
 * ⭐ (ON ITS WAY) THE ONE READ of the card payments the bank has not matched yet (`GET /api/forecast/on-its-way`).
 * The chip, the pop-up behind it and the Forecast's marked rows all read THIS query (one key, so one request): the page
 * paints it from the device's kept copy (`lib/queryPersist.ts`) and asks again in the background (`warmOnItsWay`).
 */
export const ON_ITS_WAY_PARAMS = { limit: 100 } as const;
const MIN = 60_000;
export const ON_ITS_WAY_CACHE = { staleTime: MIN, gcTime: 30 * MIN } as const;

export const onItsWayKey = () => getGetOnItsWayQueryKey(ON_ITS_WAY_PARAMS);

export function useOnItsWay() {
  return useGetOnItsWay(ON_ITS_WAY_PARAMS, { query: { queryKey: onItsWayKey(), ...ON_ITS_WAY_CACHE } });
}
