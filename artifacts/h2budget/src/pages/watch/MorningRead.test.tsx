import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

const m = vi.hoisted(() => ({ data: undefined as unknown, loading: false }));
vi.mock("@workspace/api-client-react/features", () => ({
  getGetWatchMorningQueryKey: () => ["watch-morning"],
  useGetWatchMorning: () => ({ data: m.data, isLoading: m.loading }),
}));

import { MorningRead } from "./MorningRead";

afterEach(() => cleanup());

describe("MorningRead", () => {
  it("shows the words as written, the day, and whether it was texted", () => {
    m.data = {
      morning: {
        forDate: "2026-12-18",
        text: "Clean day yesterday. $212 of $350 left this week.\nH2, for Alex",
        status: "previewed",
        generatedAt: "2026-12-18T13:00:00Z",
      },
    };
    render(<MorningRead />);
    expect(screen.getByTestId("morning-read-text").textContent).toBe("Clean day yesterday. $212 of $350 left this week.\nH2, for Alex");
    expect(screen.getByTestId("morning-read").textContent).toContain("Friday, Dec 18");
    expect(screen.getByTestId("morning-read-meta").textContent).toBe("Previewed, not texted · written 7:00 AM");
  });

  it("renders nothing, not an empty card, when there is none yet; while loading it holds the card's frame (no words)", () => {
    m.data = { morning: null };
    const { container } = render(<MorningRead />);
    expect(container.innerHTML).toBe("");
    expect(screen.queryByTestId("morning-read")).toBeNull();
    m.data = undefined;
    m.loading = true;
    const again = render(<MorningRead />);
    expect(screen.queryByTestId("morning-read")).toBeNull();
    expect(again.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(again.container.textContent).toBe("");
    m.loading = false;
  });
});
