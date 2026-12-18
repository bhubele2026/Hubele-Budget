import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BarRow,
  BigNumber,
  Card,
  CategorySelect,
  ChoiceChips,
  Chip,
  Label,
  MediumNumber,
  Money,
  PlanBar,
  RankedBars,
  cents,
  monthShare,
  th,
  whole,
} from "./ui";

afterEach(cleanup);

describe("cents rule: whole dollars on big numbers, bars and chips; cents in tables and on the two exceptions", () => {
  it("whole() rounds half away from zero and never prints cents", () => {
    expect(whole(2275.4)).toBe("$2,275");
    expect(whole(2274.5)).toBe("$2,275");
    expect(whole("1880.99")).toBe("$1,881");
    expect(whole(-1234.5)).toBe("−$1,235");
    expect(whole(0)).toBe("$0");
  });
  it("cents() always prints two decimals", () => {
    expect(cents(1881.47)).toBe("$1,881.47");
    expect(cents("750")).toBe("$750.00");
    expect(cents(-0.001)).toBe("$0.00");
  });
  it("a missing amount is a dash, never $0", () => {
    expect(whole(null)).toBe("—");
    expect(cents(undefined)).toBe("—");
  });
  it("<Money> is whole by default, cents on request", () => {
    render(
      <>
        <Money value={1881.47} />
        <Money value={1881.47} cents />
      </>,
    );
    expect(screen.getByText("$1,881")).toBeTruthy();
    expect(screen.getByText("$1,881.47")).toBeTruthy();
  });
});

describe("label, big number, medium number", () => {
  it("Label is the 12 px medium wide-tracked capital label", () => {
    render(<Label>Checking</Label>);
    const el = screen.getByText("Checking");
    for (const c of ["text-micro", "font-medium", "uppercase", "tracking-label"]) expect(el.className).toContain(c);
  });
  it("BigNumber is 48 px medium with a small grey unit; MediumNumber is the 30 px step; bad is orange", () => {
    render(
      <>
        <BigNumber value="$2,275" unit="today" data-testid="big" />
        <MediumNumber value="$1,881" unit="Capital One" />
        <BigNumber value="$9" tone="bad" data-testid="bad" />
      </>,
    );
    const big = within(screen.getByTestId("big"));
    expect(big.getByText("$2,275").className).toContain("text-big");
    expect(big.getByText("$2,275").className).toContain("font-medium");
    expect(big.getByText("today").className).toContain("text-secondary-ink");
    expect(screen.getByText("$1,881").className).toContain("text-medium");
    expect(within(screen.getByTestId("bad")).getByText("$9").className).toContain("text-bad");
  });
});

describe("Card", () => {
  it("is the white 14 px card: title left, the small grey fact right", () => {
    render(
      <Card title="Over budget" aside="December" data-testid="c">
        body
      </Card>,
    );
    const c = screen.getByTestId("c");
    expect(c.className).toContain("surface");
    expect(c.className).toContain("rounded-card");
    expect(within(c).getByRole("heading", { name: "Over budget" })).toBeTruthy();
    expect(within(c).getByText("December").className).toContain("text-secondary-ink");
  });
  it("a card with onClick is a real button", () => {
    const f = vi.fn();
    render(<Card onClick={f}>x</Card>);
    fireEvent.click(screen.getByRole("button"));
    expect(f).toHaveBeenCalled();
  });
});

describe("chips: facts and choices", () => {
  it("Chip tones: plain, good (green), bad (orange)", () => {
    render(
      <>
        <Chip>Low $750 · Jan 7</Chip>
        <Chip tone="good">Matches bank</Chip>
        <Chip tone="bad">Late</Chip>
      </>,
    );
    expect(screen.getByText("Low $750 · Jan 7").className).toContain("bg-chip-bg");
    expect(screen.getByText("Matches bank").className).toContain("bg-chip-good-bg");
    expect(screen.getByText("Late").className).toContain("text-bad-ink");
  });
  it("ChoiceChips fills the picked one navy, and a click picks", () => {
    const f = vi.fn();
    render(
      <ChoiceChips
        ariaLabel="Range"
        value="month"
        onChange={f}
        options={[
          { value: "week", label: "Week" },
          { value: "month", label: "Month" },
          { value: "year", label: "Year" },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Month" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Month" }).className).toContain("bg-choice-on-bg");
    expect(screen.getByRole("button", { name: "Week" }).className).not.toContain("bg-choice-on-bg");
    fireEvent.click(screen.getByRole("button", { name: "Year" }));
    expect(f).toHaveBeenCalledWith("year");
  });
});

describe("ranked bars: longest first, sized against the longest", () => {
  it("sorts by value descending and sizes widths against the first", () => {
    render(
      <RankedBars
        tone="over"
        rows={[
          { key: "b", name: "Dining", value: 50, amount: "$50" },
          { key: "a", name: "Shopping", value: 200, amount: "$200" },
          { key: "c", name: "Utilities", value: 100, amount: "$100" },
        ]}
      />,
    );
    const names = Array.from(screen.getByTestId("ranked-bars").children).map((r) => r.children[0]!.textContent);
    expect(names).toEqual(["Shopping", "Utilities", "Dining"]);
    const widths = Array.from(screen.getByTestId("ranked-bars").querySelectorAll(".bar-sweep")).map((s) => (s as HTMLElement).style.width);
    expect(widths).toEqual(["100%", "50%", "25%"]);
  });
  it("a row with a note keeps both pieces whole: the date beside the name, never cut", () => {
    render(<RankedBars rows={[{ key: "a", name: "Mortgage (long name here)", note: "Dec 5", value: 10, amount: "$10" }]} />);
    const row = screen.getByTestId("ranked-bars").children[0]!;
    expect(row.children[0]!.textContent).toBe("Mortgage (long name here)·Dec 5");
    expect(row.children[0]!.className).not.toContain("truncate");
    expect(row.children[0]!.children[1]!.className).toContain("whitespace-nowrap");
  });
  it("one row on its own: tone picks the token colour; an empty list draws nothing; max 0 is not a divide by zero", () => {
    render(<BarRow name="Vibee" value={5} max={0} amount="$5" tone="money" />);
    expect(document.querySelector(".bg-money-in")).toBeTruthy();
    expect((document.querySelector(".bg-money-in") as HTMLElement).style.width).toBe("0%");
    cleanup();
    render(<RankedBars rows={[]} />);
    expect(screen.getByTestId("ranked-bars").children).toHaveLength(0);
  });
});

describe("PlanBar: a 6 px track filled to spent ÷ plan, orange over, a thin tick at today's share", () => {
  it("fills spent ÷ plan and is navy within the plan", () => {
    render(<PlanBar spent={50} plan={200} todayShare={0.5} data-testid="pb" />);
    const bar = screen.getByTestId("pb");
    expect(bar.className).toContain("h-1.5");
    const fill = bar.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("25%");
    expect(fill.className).toContain("bg-brand-fill");
    expect(fill.className).not.toContain("bg-bad");
    expect(bar.getAttribute("aria-label")).toBe("Within plan");
  });
  it("is orange when over, clamped at a full track", () => {
    render(<PlanBar spent={300} plan={200} data-testid="pb" />);
    const fill = screen.getByTestId("pb").firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("100%");
    expect(fill.className).toContain("bg-bad");
    expect(screen.getByTestId("pb").getAttribute("aria-label")).toBe("Over plan");
  });
  it("the tick sits at today's share of the month, and monthShare is day ÷ days", () => {
    render(<PlanBar spent={1} plan={2} todayShare={monthShare(17, 31)} />);
    expect(screen.getByTestId("plan-bar-tick").style.left).toContain("54.83");
    expect(monthShare(17, 31)).toBeCloseTo(0.5484, 3);
    expect(monthShare(40, 31)).toBe(1);
    expect(monthShare(-3, 31)).toBe(0);
    expect(monthShare(1, 0)).toBe(0);
  });
  it("no plan: an empty track, spending with no plan reads as over", () => {
    render(<PlanBar spent={0} plan={0} data-testid="none" />);
    expect((screen.getByTestId("none").firstElementChild as HTMLElement).style.width).toBe("0%");
    cleanup();
    render(<PlanBar spent={20} plan={0} data-testid="nb" />);
    expect(screen.getByTestId("nb").getAttribute("aria-label")).toBe("Over plan");
  });
});

describe("category picker: a plain select, orange outline when the app is not sure", () => {
  it("is a select holding its value; unsure adds the orange ring and a data hook", () => {
    const f = vi.fn();
    render(
      <>
        <CategorySelect value="a" options={[{ value: "a", label: "Groceries" }, { value: "b", label: "Dining" }]} onChange={f} />
        <CategorySelect
          value=""
          placeholder="Pick"
          ariaLabel="Unsure one"
          unsure
          options={[{ value: "a", label: "Groceries" }]}
          onChange={f}
        />
      </>,
    );
    const sure = screen.getAllByRole("combobox")[0] as HTMLSelectElement;
    expect(sure.value).toBe("a");
    expect(sure.className).not.toContain("ring-bad");
    expect(sure.hasAttribute("data-unsure")).toBe(false);
    fireEvent.change(sure, { target: { value: "b" } });
    expect(f).toHaveBeenCalledWith("b");
    const unsure = screen.getByLabelText("Unsure one");
    expect(unsure.className).toContain("ring-bad");
    expect(unsure.hasAttribute("data-unsure")).toBe(true);
  });
});

describe("table header: small capitals", () => {
  it("th is uppercase, tracked, secondary grey", () => {
    for (const c of ["uppercase", "tracking-label", "text-secondary-ink", "text-micro"]) expect(th).toContain(c);
  });
});

describe("the kit is drawn on tokens", () => {
  const css = readFileSync(join(import.meta.dirname, "index.css"), "utf8");
  const ui = readFileSync(join(import.meta.dirname, "ui.tsx"), "utf8");
  const kit = ui.slice(ui.indexOf("THE REBUILD KIT"));

  it("no hex, rgb() or palette utility in the rebuild kit", () => {
    const code = kit.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(code.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(code.match(/rgba?\(/g)).toBeNull();
    expect(code.match(/\b(?:bg|text|ring|border)-(?:red|green|blue|amber|orange|yellow|teal|emerald|slate|zinc|stone)-\d/g)).toBeNull();
  });

  // Each look token, with a light value in @theme and a dark value in the dark block.
  const TOKENS = [
    "--shadow-card",
    "--card-edge",
    "--color-secondary-ink",
    "--color-money-in",
    "--color-chip-bg",
    "--color-chip-good-bg",
    "--color-chip-good-ink",
    "--color-choice-on-bg",
    "--color-choice-on-ink",
    "--color-track",
    "--color-tick",
    "--color-tab-line",
  ];
  const darkStart = css.indexOf('html[data-theme="dark"] {');
  it.each(TOKENS)("%s has a light value and a dark value", (t) => {
    const re = new RegExp(`${t}:`);
    expect(css.slice(0, darkStart)).toMatch(re);
    expect(css.slice(darkStart)).toMatch(re);
  });

  it("the card is 20 px and the ground is #eef0f3", () => {
    expect(css).toMatch(/--radius-card:\s*20px/);
    expect(css).toMatch(/--background:\s*216 17\.2% 94\.3%/);
  });
});
