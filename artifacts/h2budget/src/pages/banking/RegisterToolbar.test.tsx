// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RegisterToolbar } from "./RegisterToolbar";

afterEach(cleanup);
const base = {
  mode: "wk" as const, onMode: vi.fn(), label: "Dec 13 – 19", onPrev: vi.fn(), onNext: vi.fn(), nextDisabled: false,
  search: "", onSearch: vi.fn(), needsYou: 3, rows: "12 rows",
};

describe("RegisterToolbar", () => {
  it("Week / Month / Year, the range with arrows, search, the need-you chip and the rows count", () => {
    render(<RegisterToolbar {...base} />);
    expect(screen.getByTestId("register-range-label").textContent).toBe("Dec 13 – 19");
    for (const w of ["Week", "Month", "Year"]) expect(screen.getByText(w)).toBeTruthy();
    fireEvent.click(screen.getByText("Month"));
    expect(base.onMode).toHaveBeenCalledWith("mo");
    expect(screen.getByTestId("register-needs-you").textContent).toBe("3 need you");
    expect(screen.getByTestId("register-rows").textContent).toBe("12 rows");
    fireEvent.click(screen.getByTestId("register-prev"));
    fireEvent.click(screen.getByTestId("register-next"));
    expect(base.onPrev).toHaveBeenCalledTimes(1);
    expect(base.onNext).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByTestId("register-search"), { target: { value: "taco" } });
    expect(base.onSearch).toHaveBeenCalledWith("taco");
  });
  it("Later is off at the current window; no chip when nothing needs you or the count is unknown", () => {
    const { rerender } = render(<RegisterToolbar {...base} nextDisabled needsYou={0} />);
    expect((screen.getByTestId("register-next") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("register-needs-you")).toBeNull();
    rerender(<RegisterToolbar {...base} needsYou={null} />);
    expect(screen.queryByTestId("register-needs-you")).toBeNull();
  });
});
