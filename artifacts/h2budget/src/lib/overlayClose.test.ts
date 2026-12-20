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

  it("gives the outside content back to assistive tech while leaving, and takes it again if the layer is reopened", async () => {
    installClosingReleasesClicks();
    document.body.innerHTML = ""; // the earlier case leaves two open layers behind
    const page = document.createElement("div");
    page.setAttribute("aria-hidden", "true");
    page.setAttribute("data-aria-hidden", "true");
    document.body.appendChild(page);
    const d = document.createElement("div");
    d.setAttribute("role", "dialog");
    d.setAttribute("data-state", "open");
    document.body.appendChild(d);
    document.body.style.pointerEvents = "none";
    d.setAttribute("data-state", "closed");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.style.pointerEvents).toBe("");
    expect(page.hasAttribute("aria-hidden")).toBe(false);
    d.setAttribute("data-state", "open"); // a second figure opened it again during the exit
    await new Promise((r) => setTimeout(r, 0));
    expect(document.body.style.pointerEvents).toBe("none");
    expect(page.getAttribute("aria-hidden")).toBe("true");
    d.setAttribute("data-state", "closed");
    await new Promise((r) => setTimeout(r, 0));
    document.body.style.pointerEvents = "";
    d.remove();
    page.remove();
  });
});
