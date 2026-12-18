import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import React, { useRef } from "react";
import { useBarPill } from "./layout";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Bar() {
  const nav = useRef<HTMLElement | null>(null);
  const pill = useRef<HTMLElement | null>(null);
  useBarPill(nav, pill, "a");
  return (
    <nav ref={nav}>
      <span ref={pill} data-testid="pill" />
      <a className="bar-btn" aria-current="page" data-testid="lit">A</a>
      <a className="bar-btn">B</a>
    </nav>
  );
}

describe("useBarPill", () => {
  it("places the pill again when the web fonts finish loading", async () => {
    let done: () => void = () => {};
    const ready = new Promise<void>((r) => (done = r));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    Object.defineProperty(document, "fonts", { value: { ready }, configurable: true });
    const { getByTestId } = render(<Bar />);
    const lit = getByTestId("lit");
    Object.defineProperty(lit, "offsetWidth", { value: 77, configurable: true });
    Object.defineProperty(lit, "offsetHeight", { value: 30, configurable: true });
    const pill = getByTestId("pill");
    expect(pill.style.width).not.toBe("77px");
    await act(async () => {
      done();
      await ready;
    });
    expect(pill.style.width).toBe("77px");
    expect(pill.style.height).toBe("30px");
    Reflect.deleteProperty(document, "fonts");
  });
});
