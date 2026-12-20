import { describe, expect, it } from "vitest";
import { installClosingReleasesClicks } from "./overlayClose";

describe("a closing modal never eats a click", () => {
  it("gives the page its clicks back the moment a modal says closed, unless another is open", async () => {
    installClosingReleasesClicks();
    const a = document.createElement("div");
    a.setAttribute("role", "dialog");
    a.setAttribute("data-state", "open");
    document.body.appendChild(a);
    document.body.style.pointerEvents = "none"; // what Radix sets while a modal is up
    a.setAttribute("data-state", "closed");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.style.pointerEvents).toBe("");
    // a second modal still open behind: the page stays locked
    const b = document.createElement("div");
    b.setAttribute("role", "dialog");
    b.setAttribute("data-state", "open");
    document.body.appendChild(b);
    const c = document.createElement("div");
    c.setAttribute("role", "dialog");
    c.setAttribute("data-state", "open");
    document.body.appendChild(c);
    document.body.style.pointerEvents = "none";
    c.setAttribute("data-state", "closed");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.style.pointerEvents).toBe("none");
    document.body.style.pointerEvents = "";
  });
});
