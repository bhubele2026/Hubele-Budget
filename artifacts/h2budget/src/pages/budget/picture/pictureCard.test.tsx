// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@workspace/api-client-react", () => ({
  useGetBudgetPicture: () => ({ data: undefined, isError: true }),
}));

import PictureCard from "./PictureCard";

describe("PictureCard switch", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it("defaults to Funnel, marks the pressed view, and remembers the choice", () => {
    render(<PictureCard monthStart="2026-11-01" />);
    expect(screen.getByTestId("picture-view-funnel").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("picture-view-calendar"));
    expect(screen.getByTestId("picture-view-calendar").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("picture-view-funnel").getAttribute("aria-pressed")).toBe("false");
    expect(window.localStorage.getItem("h2:budget-picture-view")).toBe("calendar");
    cleanup();
    render(<PictureCard monthStart="2026-11-01" />);
    expect(screen.getByTestId("picture-view-calendar").getAttribute("aria-pressed")).toBe("true");
  });
});
