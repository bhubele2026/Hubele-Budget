import { describe, expect, it, vi } from "vitest";

// A failed CARD chunk must not fail the whole ROUTE; the route's own chunk still rejects (review item 7).
vi.mock("../pages/budget/picture/PictureCard", () => {
  throw new Error("card chunk failed");
});
vi.mock("../pages/budget", () => ({ default: () => null }));
vi.mock("../pages/watch/MorningRead", () => ({ MorningRead: () => null }));
vi.mock("../pages/watch/AskBox", () => ({ default: () => null }));
vi.mock("../pages/watch", () => {
  throw new Error("route chunk failed");
});

import { importBudget, importWatch } from "./routePrefetch";

describe("route importers with card chunks", () => {
  it("a failed card chunk does not fail the route", async () => {
    const m = await importBudget();
    expect(typeof m.default).toBe("function");
  });
  it("the route's own chunk failing still rejects", async () => {
    await expect(importWatch()).rejects.toThrow();
  });
});
