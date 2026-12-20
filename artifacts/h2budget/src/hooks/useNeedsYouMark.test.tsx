import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({ data: undefined as { ids: string[] } | undefined }));
vi.mock("@/pages/banking/needsYouApi", () => ({ useNeedsYou: () => ({ data: h.data }) }));

import { useNeedsYouMark } from "./useNeedsYouMark";

describe("useNeedsYouMark: the one Needs-you test", () => {
  it("marks exactly the server's counted ids, and nothing while the set is unknown", () => {
    h.data = undefined;
    expect(renderHook(() => useNeedsYouMark()).result.current("a")).toBe(false);
    h.data = { ids: ["a", "c"] };
    const { result } = renderHook(() => useNeedsYouMark());
    expect(["a", "b", "c"].map((id) => result.current(id))).toEqual([true, false, true]);
  });
});
