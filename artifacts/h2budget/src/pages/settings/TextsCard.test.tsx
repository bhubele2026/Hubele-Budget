import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// (Watch W2) Settings > Texts: the verify flow's states, the switches and times saving through the one PUT, the
// preview line, and the owner-only greetings block (hidden from a member). Names and numbers are made up.

const m = vi.hoisted(() => ({
  view: null as null | Record<string, unknown>,
  members: [] as Array<Record<string, unknown>>,
  start: vi.fn(),
  confirm: vi.fn(),
  update: vi.fn(),
  test: vi.fn(),
  member: vi.fn(),
  startOk: true,
  startIsSuccess: false,
  membersEnabled: [] as boolean[],
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react/features", () => ({
  getGetWatchTextsQueryKey: () => ["watch-texts"],
  getListWatchTextMembersQueryKey: () => ["watch-text-members"],
  useGetWatchTexts: () => ({ data: m.view ?? undefined, isError: false, isLoading: false }),
  useListWatchTextMembers: (o: { query: { enabled: boolean } }) => {
    m.membersEnabled.push(o.query.enabled);
    return { data: o.query.enabled ? m.members : undefined, isLoading: false };
  },
  useUpdateWatchTexts: () => ({ mutate: m.update, isPending: false }),
  useStartWatchTextVerification: () => ({
    mutate: (...a: unknown[]) => {
      m.start(...a);
      m.startIsSuccess = true;
      (a[1] as { onSuccess: (o: unknown) => void }).onSuccess({ sent: true, devCode: m.startOk ? "482913" : undefined });
    },
    isPending: false,
    get isSuccess() {
      return m.startIsSuccess;
    },
    reset: () => {
      m.startIsSuccess = false;
    },
  }),
  useConfirmWatchTextVerification: () => ({ mutate: m.confirm, isPending: false }),
  useSendWatchTestText: () => ({ mutate: m.test, isPending: false }),
  useUpdateWatchTextMember: () => ({ mutate: m.member, isPending: false }),
}));

import { TextsCard, timeLabel } from "./TextsCard";

const base = {
  phoneLast4: null,
  verified: false,
  stopped: false,
  alertsOn: true,
  morningOn: true,
  quietStart: "22:00",
  quietEnd: "07:00",
  morningAt: "07:00",
  greeting: null,
  senderName: null,
  tone: "blunt",
  volume: "all",
  mode: "preview",
  consentText: "I agree to get H2 Budget texts at this number.",
  isOwner: false,
  deliveries: [],
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TextsCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.view = { ...base };
  m.members = [];
  m.startOk = true;
  m.startIsSuccess = false;
  m.membersEnabled = [];
  for (const f of [m.start, m.confirm, m.update, m.test, m.member]) f.mockClear();
});
afterEach(() => cleanup());

describe("Settings > Texts", () => {
  it("in preview it says texts are not connected, nothing is sent, and the Watch page has the alerts", () => {
    renderCard();
    expect(screen.getByTestId("texts-mode").textContent).toBe("Texts are not connected yet. Nothing is sent. Alerts show on the Watch page.");
  });

  it("when connected it does not say that", () => {
    m.view = { ...base, mode: "live" };
    renderCard();
    expect(screen.getByTestId("texts-mode").textContent).toBe("Texts are on.");
  });

  it("verify flow: number, send code, enter the code, confirm", () => {
    renderCard();
    const send = screen.getByTestId("texts-send-code") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(screen.getByTestId("texts-consent").textContent).toContain("I agree to get H2 Budget texts");
    fireEvent.change(screen.getByTestId("texts-phone"), { target: { value: "(555) 555-0101" } });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(m.start.mock.calls[0]![0]).toEqual({ data: { phone: "(555) 555-0101" } });
    // The code step replaces the number step.
    expect(screen.queryByTestId("texts-phone")).toBeNull();
    expect(screen.getByTestId("texts-dev-code").textContent).toContain("482913");
    const confirm = screen.getByTestId("texts-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("texts-code"), { target: { value: "48a2913" } });
    expect((screen.getByTestId("texts-code") as HTMLInputElement).value).toBe("482913");
    fireEvent.click(confirm);
    expect(m.confirm.mock.calls[0]![0]).toEqual({ data: { code: "482913" } });
  });

  it("with no preview code returned (production) it never shows one", () => {
    m.startOk = false;
    renderCard();
    fireEvent.change(screen.getByTestId("texts-phone"), { target: { value: "5555550101" } });
    fireEvent.click(screen.getByTestId("texts-send-code"));
    expect(screen.queryByTestId("texts-dev-code")).toBeNull();
  });

  it("verified shows only the last four, and a test text can be sent", () => {
    m.view = { ...base, verified: true, phoneLast4: "0101" };
    renderCard();
    expect(screen.getByTestId("texts-verified").textContent).toBe("Verified •• 0101");
    expect(screen.queryByTestId("texts-phone")).toBeNull();
    fireEvent.click(screen.getByTestId("texts-test"));
    expect(m.test).toHaveBeenCalledTimes(1);
  });

  it("the test button waits for a verified number", () => {
    renderCard();
    expect((screen.getByTestId("texts-test") as HTMLButtonElement).disabled).toBe(true);
  });

  it("Change opens the number step again", () => {
    m.view = { ...base, verified: true, phoneLast4: "0101" };
    renderCard();
    fireEvent.click(screen.getByTestId("texts-change"));
    expect(screen.getByTestId("texts-phone")).toBeTruthy();
  });

  it("the two switches and the times save through one PUT each", () => {
    renderCard();
    expect(screen.getByTestId("texts-alerts").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTestId("texts-alerts"));
    expect(m.update.mock.calls[0]![0]).toEqual({ data: { alertsOn: false } });
    fireEvent.click(screen.getByTestId("texts-morning"));
    expect(m.update.mock.calls[1]![0]).toEqual({ data: { morningOn: false } });
    fireEvent.change(screen.getByTestId("texts-morning-at"), { target: { value: "08:30" } });
    expect(m.update.mock.calls[2]![0]).toEqual({ data: { morningAt: "08:30" } });
    fireEvent.change(screen.getByTestId("texts-quiet-start"), { target: { value: "21:00" } });
    fireEvent.change(screen.getByTestId("texts-quiet-end"), { target: { value: "06:30" } });
    expect(m.update.mock.calls[3]![0]).toEqual({ data: { quietStart: "21:00" } });
    expect(m.update.mock.calls[4]![0]).toEqual({ data: { quietEnd: "06:30" } });
  });

  it("the volume saves through the one PUT: All or Morning only", () => {
    renderCard();
    expect((screen.getByTestId("texts-volume") as HTMLSelectElement).value).toBe("all");
    expect(Array.from((screen.getByTestId("texts-volume") as HTMLSelectElement).options).map((o) => o.textContent)).toEqual(["All", "Morning only"]);
    fireEvent.change(screen.getByTestId("texts-volume"), { target: { value: "morning" } });
    expect(m.update.mock.calls[0]![0]).toEqual({ data: { volume: "morning" } });
  });

  it("tone is the owner's call, per member: no tone control in the member's own list of settings", () => {
    renderCard();
    expect(screen.queryByTestId("texts-tone")).toBeNull();
    expect(screen.queryByTestId("texts-greetings")).toBeNull();
    expect(screen.queryByTestId("texts-member-tone")).toBeNull();
  });

  it("shows the saved times in 12-hour words", () => {
    renderCard();
    expect((screen.getByTestId("texts-morning-at") as HTMLSelectElement).value).toBe("07:00");
    expect(timeLabel("07:00")).toBe("7:00 AM");
    expect(timeLabel("00:30")).toBe("12:30 AM");
    expect(timeLabel("12:00")).toBe("12:00 PM");
    expect(timeLabel("22:00")).toBe("10:00 PM");
  });

  it("a stopped member is told to confirm again", () => {
    m.view = { ...base, stopped: true };
    renderCard();
    expect(screen.getByTestId("texts-stopped").textContent).toContain("STOP");
  });

  it("lists what would have been sent, with the words, and not the code text", () => {
    m.view = {
      ...base,
      deliveries: [
        { id: "1", at: "2026-12-18T18:00:00Z", kind: "alert", status: "previewed", body: "Dining: $88 of $50. $38 over. Nothing left until Sunday.\nH2" },
        { id: "2", at: "2026-12-18T17:00:00Z", kind: "verification", status: "previewed", body: null },
      ],
    };
    renderCard();
    const rows = screen.getAllByTestId("texts-recent-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain("Dining: $88 of $50.");
    expect(screen.getByTestId("texts-recent").textContent).toContain("What would have been sent");
  });

  describe("one rule above the greetings, never two", () => {
    const rulesAbove = () => {
      const g = screen.getByTestId("texts-greetings");
      const prev = g.previousElementSibling as HTMLElement;
      // A rule is the greetings' own top border, or the bottom border of the block right above it.
      const own = g.className.includes("border-t");
      const above = prev.className.split(" ").includes("border-b");
      return { own, above };
    };
    it("with no recent texts the row above already ends in a rule: the greetings add none", () => {
      m.view = { ...base, isOwner: true };
      m.members = [{ userId: "u1", firstName: "Alex", isYou: true, verified: true, alertsOn: true, greeting: null, senderName: null, tone: "blunt" }];
      renderCard();
      const { own, above } = rulesAbove();
      expect(above).toBe(true);
      expect(own).toBe(false);
    });
    it("with recent texts above (no rule of their own) the greetings bring the one rule", () => {
      m.view = { ...base, isOwner: true, deliveries: [{ id: "1", at: "2026-12-18T18:00:00Z", kind: "alert", status: "previewed", body: "x\nH2" }] };
      m.members = [{ userId: "u1", firstName: "Alex", isYou: true, verified: true, alertsOn: true, greeting: null, senderName: null, tone: "blunt" }];
      renderCard();
      const { own, above } = rulesAbove();
      expect(own).toBe(true);
      expect(above).toBe(false);
    });
  });

  describe("the owner's block", () => {
    it("is hidden from a member, and the members are not even asked for", () => {
      renderCard();
      expect(screen.queryByTestId("texts-greetings")).toBeNull();
      expect(m.membersEnabled.every((e) => e === false)).toBe(true);
    });

    it("shows each member's greeting and 'Speaks for' to the owner, and saves on leaving a field", () => {
      m.view = { ...base, isOwner: true };
      m.members = [
        { userId: "u1", firstName: "Alex", isYou: true, verified: true, alertsOn: true, greeting: null, senderName: "Alex", tone: "blunt" },
        { userId: "u2", firstName: "Sam", isYou: false, verified: false, alertsOn: true, greeting: "Morning, Sam.", senderName: null, tone: "snarky" },
      ];
      renderCard();
      expect(screen.getByTestId("texts-greetings").textContent).toContain("How H2 greets each of you");
      const rows = screen.getAllByTestId("texts-greeting-row");
      expect(rows).toHaveLength(2);
      expect(rows[0]!.textContent).toContain("Alex (you)");
      const greet = rows[1]!.querySelector('[data-testid="texts-greeting"]') as HTMLInputElement;
      expect(greet.value).toBe("Morning, Sam.");
      fireEvent.change(greet, { target: { value: "Hey Sam." } });
      fireEvent.blur(greet);
      expect(m.member.mock.calls[0]![0]).toEqual({ userId: "u2", data: { greeting: "Hey Sam.", senderName: null, tone: "snarky" } });
      // Leaving a field unchanged saves nothing.
      fireEvent.blur(rows[0]!.querySelector('[data-testid="texts-sender"]') as HTMLInputElement);
      expect(m.member).toHaveBeenCalledTimes(1);
      // The owner sets another member's tone from the same row.
      fireEvent.change(rows[0]!.querySelector('[data-testid="texts-member-tone"]') as HTMLSelectElement, { target: { value: "plain" } });
      expect(m.member.mock.calls[1]![0]).toEqual({ userId: "u1", data: { greeting: null, senderName: "Alex", tone: "plain" } });
      // A cleared greeting is sent as null.
      const sender = rows[0]!.querySelector('[data-testid="texts-sender"]') as HTMLInputElement;
      fireEvent.change(sender, { target: { value: "" } });
      fireEvent.blur(sender);
      expect(m.member.mock.calls[2]![0]).toEqual({ userId: "u1", data: { greeting: null, senderName: null, tone: "plain" } });
    });
  });
});
