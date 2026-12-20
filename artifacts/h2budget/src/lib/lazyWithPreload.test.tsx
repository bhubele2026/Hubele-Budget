import { describe, it, expect, vi, afterEach } from "vitest";
import { Component, Suspense, type ReactNode } from "react";
import { render, screen, act, cleanup } from "@testing-library/react";
import { WhenLoaded, lazyWithPreload } from "./lazyWithPreload";

const Page = () => <div data-testid="page">page</div>;

afterEach(cleanup);

describe("lazyWithPreload", () => {
  it("renders without the Suspense fallback once the chunk is preloaded", async () => {
    const importer = vi.fn(() => Promise.resolve({ default: Page }));
    const Lazy = lazyWithPreload(importer);
    await act(async () => {
      await Lazy.preload();
    });
    render(
      <Suspense fallback={<div data-testid="fallback" />}>
        <Lazy />
      </Suspense>,
    );
    // Synchronous: the very first commit already has the page.
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(screen.queryByTestId("fallback")).toBeNull();
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it("shows the fallback on a genuine cold load, then the page", async () => {
    let release: (m: { default: typeof Page }) => void = () => {};
    const importer = () => new Promise<{ default: typeof Page }>((r) => (release = r));
    const Lazy = lazyWithPreload(importer);
    render(
      <Suspense fallback={<div data-testid="fallback" />}>
        <Lazy />
      </Suspense>,
    );
    expect(screen.getByTestId("fallback")).toBeTruthy();
    await act(async () => release({ default: Page }));
    expect(await screen.findByTestId("page")).toBeTruthy();
  });

  it("shares one load between preload and render, and forgets a failure", async () => {
    const importer = vi
      .fn<() => Promise<{ default: typeof Page }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ default: Page });
    const Lazy = lazyWithPreload(importer);
    await expect(Lazy.preload()).rejects.toThrow("offline");
    await Lazy.preload();
    await Lazy.preload();
    expect(importer).toHaveBeenCalledTimes(2);
  });
});

describe("WhenLoaded: the frame now, the content the moment the chunk is in (never a Suspense throttle later)", () => {
  it("shows the frame, then swaps the card in at once when the chunk arrives, with no Suspense fallback of its own", async () => {
    vi.useFakeTimers();
    let release: (m: { default: typeof Page }) => void = () => {};
    const importer = () => new Promise<{ default: typeof Page }>((r) => (release = r));
    const Lazy = lazyWithPreload(importer);
    render(
      <Suspense fallback={<div data-testid="net" />}>
        <WhenLoaded importer={importer} fallback={<div data-testid="frame" />}>
          <Lazy />
        </WhenLoaded>
      </Suspense>,
    );
    expect(screen.getByTestId("frame")).toBeTruthy();
    expect(screen.queryByTestId("net")).toBeNull();
    // 20 ms after the chunk lands the card is there: React's 300 ms reveal hold is not in this path.
    await act(async () => {
      release({ default: Page });
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(screen.queryByTestId("frame")).toBeNull();
    expect(screen.queryByTestId("net")).toBeNull();
    vi.useRealTimers();
  });

  it("an already-loaded chunk renders the card on the very first commit", async () => {
    const importer = () => Promise.resolve({ default: Page });
    const Lazy = lazyWithPreload(importer);
    await act(async () => {
      await Lazy.preload();
    });
    render(
      <WhenLoaded importer={importer} fallback={<div data-testid="frame" />}>
        <Lazy />
      </WhenLoaded>,
    );
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(screen.queryByTestId("frame")).toBeNull();
  });

  it("a chunk that fails to load hands over to the card's own load (its error boundary), never a frame forever", async () => {
    const importer = () => Promise.reject(new Error("offline"));
    const Lazy = lazyWithPreload(importer as never);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? <div data-testid="boundary" /> : this.props.children;
      }
    }
    render(
      <Boundary>
        <Suspense fallback={<div data-testid="net" />}>
          <WhenLoaded importer={importer} fallback={<div data-testid="frame" />}>
            <Lazy />
          </WhenLoaded>
        </Suspense>
      </Boundary>,
    );
    await act(async () => {});
    expect(screen.queryByTestId("frame")).toBeNull();
    expect(await screen.findByTestId("boundary")).toBeTruthy();
    spy.mockRestore();
  });
});
