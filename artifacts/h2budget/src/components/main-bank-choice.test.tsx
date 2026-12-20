import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// (New bank, items A and B) The Main bank choice: one radio per bank account, exactly one on, a pick calls the adapter,
// and the "Pick your main bank" state when the server cannot tell. The adapter is mocked: no network.
const h = vi.hoisted(() => ({
  data: undefined as unknown,
  chosen: [] as string[],
  fail: false,
  toasts: [] as unknown[],
}));
vi.mock("@/lib/newBankApi", () => ({
  useMainBank: () => ({ data: h.data }),
  useChooseMainBank: () => ({
    choose: (id: string, o?: { onError?: (e: unknown) => void }) => {
      h.chosen.push(id);
      if (h.fail) o?.onError?.(new Error("no"));
    },
    isPending: false,
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: (t: unknown) => h.toasts.push(t) }) }));

import { MainBankChoice } from "./main-bank-choice";

const acct = (id: string, name: string, mask: string, isMain = false) => ({ id, accountId: `ext-${id}`, name, mask, subtype: "checking", institutionName: "Test Bank", isMain });
afterEach(() => {
  cleanup();
  h.chosen = [];
  h.fail = false;
  h.toasts = [];
});

describe("Main bank choice", () => {
  it("lists every bank account by name and masked digits and turns exactly one on", () => {
    h.data = { state: "ok", mainBankId: "b", accounts: [acct("a", "Everyday Checking", "1111"), acct("b", "Issuer Checking", "3301", true), acct("c", "Savings", "7700")] };
    render(<MainBankChoice />);
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(radios.map((r) => r.checked)).toEqual([false, true, false]);
    expect(screen.getByText(/Everyday Checking ••1111/)).toBeTruthy();
    expect(screen.getByText(/Issuer Checking ••3301/)).toBeTruthy();
    expect(screen.queryByTestId("main-bank-pick")).toBeNull();
  });

  it("choosing another account calls the adapter once with that account's id", () => {
    h.data = { state: "ok", mainBankId: "b", accounts: [acct("a", "Everyday Checking", "1111"), acct("b", "Issuer Checking", "3301", true)] };
    render(<MainBankChoice />);
    fireEvent.click(screen.getByLabelText("Main bank: Everyday Checking ••1111"));
    expect(h.chosen).toEqual(["a"]);
  });

  it("choosing the one already on calls nothing", () => {
    h.data = { state: "ok", mainBankId: "b", accounts: [acct("a", "One", "1111"), acct("b", "Two", "3301", true)] };
    render(<MainBankChoice />);
    fireEvent.click(screen.getByLabelText("Main bank: Two ••3301"));
    expect(h.chosen).toEqual([]);
  });

  it("two accounts and none chosen: says Pick your main bank, and no radio is on", () => {
    h.data = { state: "pick", mainBankId: null, accounts: [acct("a", "One", "1111"), acct("b", "Two", "3301")] };
    render(<MainBankChoice />);
    expect(screen.getByTestId("main-bank-pick").textContent).toBe("Pick your main bank");
    expect((screen.getAllByRole("radio") as HTMLInputElement[]).some((r) => r.checked)).toBe(false);
    expect(screen.getByTestId("main-bank").getAttribute("data-state")).toBe("pick");
  });

  it("the pick chip can be left to a page that says it in its own title", () => {
    h.data = { state: "pick", mainBankId: null, accounts: [acct("a", "One", "1111"), acct("b", "Two", "3301")] };
    render(<MainBankChoice pickChip={false} />);
    expect(screen.queryByTestId("main-bank-pick")).toBeNull();
  });

  it("while the answer loads: nothing yet", () => {
    h.data = undefined;
    const { container } = render(<MainBankChoice />);
    expect(container.firstChild).toBeNull();
  });

  it("one bank account (today's household): nothing to choose, nothing shown", () => {
    h.data = { state: "ok", mainBankId: "a", accounts: [acct("a", "One", "1111", true)] };
    const { container } = render(<MainBankChoice />);
    expect(container.firstChild).toBeNull();
  });

  it("no bank account: nothing at all", () => {
    h.data = { state: "none", mainBankId: null, accounts: [] };
    const { container } = render(<MainBankChoice />);
    expect(container.firstChild).toBeNull();
  });

  it("a failed choice tells the person", () => {
    h.fail = true;
    h.data = { state: "ok", mainBankId: "b", accounts: [acct("a", "One", "1111"), acct("b", "Two", "3301", true)] };
    render(<MainBankChoice />);
    fireEvent.click(screen.getByLabelText("Main bank: One ••1111"));
    expect(h.toasts).toHaveLength(1);
  });
});
