import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ownerOf } from "./useOwner";

/**
 * (Q4) The owner gate has three answers. "Unknown" (the request is out) draws a
 * same-size placeholder: never the owner's controls, never the denial.
 */
describe("ownerOf", () => {
  it("true, false and unknown are three different answers", () => {
    expect(ownerOf({ data: { isOwner: true } })).toBe(true);
    expect(ownerOf({ data: { isOwner: false } })).toBe(false);
    expect(ownerOf({ data: undefined, isLoading: true })).toBe("unknown");
  });
  it("if /me itself failed, the controls show and the server decides", () => {
    expect(ownerOf({ data: undefined, isError: true })).toBe(true);
  });
});

const h = vi.hoisted(() => ({ me: undefined as unknown }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react")>()),
  useGetMe: () => ({ data: h.me, isLoading: h.me === undefined, isError: false }),
}));

import { useOwner } from "./useOwner";

afterEach(() => cleanup());

describe("useOwner reads the shared /me", () => {
  function Probe() {
    return <span data-testid="o">{String(useOwner())}</span>;
  }
  it("unknown while out, then the answer", () => {
    h.me = undefined;
    const { rerender } = render(<Probe />);
    expect(screen.getByTestId("o").textContent).toBe("unknown");
    h.me = { isOwner: false };
    rerender(<Probe />);
    expect(screen.getByTestId("o").textContent).toBe("false");
  });
});
