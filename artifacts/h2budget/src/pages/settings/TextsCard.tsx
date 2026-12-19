import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWatchTextsQueryKey,
  getListWatchTextMembersQueryKey,
  useConfirmWatchTextVerification,
  useGetWatchTexts,
  useListWatchTextMembers,
  useSendWatchTestText,
  useStartWatchTextVerification,
  useUpdateWatchTextMember,
  useUpdateWatchTexts,
  type UpdateWatchTextsBody,
  type WatchTextMember,
  type WatchTexts,
} from "@workspace/api-client-react/features";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { OWN_INVALIDATION } from "@/lib/mutationInvalidation";
import { Card, btn, btnSecondarySm, categorySelect, fieldLabel } from "@/ui";

/**
 * SETTINGS · TEXTS (Watch W2): my number, the two switches, quiet hours, the morning time, a test text, and the last
 * texts to me. The owner also writes how H2 greets each member.
 *
 * Nothing here moves money: every write is OWN_INVALIDATION and refreshes only its own reads. A member gets texts only
 * after THEY typed their own number and confirmed the code sent to it. Until the texting service is connected the
 * card says so, and "texts" are previews: the list below shows what WOULD have been sent.
 */

const CACHE = { staleTime: 30_000, gcTime: 30 * 60_000 } as const;
const row =
  "flex items-center justify-between gap-3 border-b border-brand-line py-3 last:border-b-0";
const control = "h-9 text-label";
/** Local tap size: every control on this card is at least 36 px tall. */
const TAP = "min-h-9";
const SELECT = `${categorySelect} !h-9`;

/** 00:00 to 23:30, half-hourly, as the server stores them. */
const TIMES = Array.from(
  { length: 48 },
  (_, i) =>
    `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);

export function timeLabel(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  const ap = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${ap}`;
}

function withCurrent(options: string[], current: string): string[] {
  return options.includes(current) ? options : [...options, current].sort();
}

const TONE_OPTIONS = [
  { value: "blunt", label: "Blunt" },
  { value: "snarky", label: "Snarky" },
  { value: "plain", label: "Plain" },
] as const;

const KIND_LABEL: Record<string, string> = {
  alert: "Alert",
  scheduled: "Morning",
  test: "Test",
  verification: "Code",
  reply: "Reply",
};

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function TextsCard() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const texts = useGetWatchTexts({
    query: { queryKey: getGetWatchTextsQueryKey(), ...CACHE },
  });
  const t = texts.data;
  const isOwner = t?.isOwner === true;
  const members = useListWatchTextMembers({
    query: {
      queryKey: getListWatchTextMembersQueryKey(),
      enabled: isOwner,
      ...CACHE,
    },
  });

  const own = { mutation: { meta: OWN_INVALIDATION } };
  const update = useUpdateWatchTexts(own);
  const start = useStartWatchTextVerification(own);
  const confirm = useConfirmWatchTextVerification(own);
  const test = useSendWatchTestText(own);

  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [asking, setAsking] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const put = (data: UpdateWatchTextsBody) =>
    update.mutate(
      { data },
      {
        onSuccess: (view: WatchTexts) => {
          qc.setQueryData(getGetWatchTextsQueryKey(), view);
          void qc.invalidateQueries({ queryKey: getGetWatchTextsQueryKey() });
        },
        onError: () =>
          toast({
            title: "Couldn't save that. It's as it was.",
            variant: "destructive",
          }),
      },
    );

  const sendCode = () =>
    start.mutate(
      { data: { phone } },
      {
        onSuccess: (out) => {
          setAsking(true);
          setCode("");
          setDevCode(out.devCode ?? null);
          setNote(null);
          void qc.invalidateQueries({ queryKey: getGetWatchTextsQueryKey() });
        },
        onError: (e) =>
          toast({
            title: messageOf(e, "Couldn't send the code."),
            variant: "destructive",
          }),
      },
    );

  const confirmCode = () =>
    confirm.mutate(
      { data: { code } },
      {
        onSuccess: (view: WatchTexts) => {
          qc.setQueryData(getGetWatchTextsQueryKey(), view);
          start.reset();
          setAsking(false);
          setPhone("");
          setCode("");
          setDevCode(null);
        },
        onError: (e) =>
          toast({
            title: messageOf(e, "That code did not work."),
            variant: "destructive",
          }),
      },
    );

  const sendTest = () =>
    test.mutate(undefined, {
      onSuccess: (out) => {
        setNote(
          out.status === "previewed" ? "Previewed. Nothing was sent." : "Sent.",
        );
        void qc.invalidateQueries({ queryKey: getGetWatchTextsQueryKey() });
      },
      onError: (e) =>
        toast({
          title: messageOf(e, "Couldn't send the test."),
          variant: "destructive",
        }),
    });

  if (!t) {
    return (
      <Card title="Texts" data-testid="settings-texts">
        <p className="text-label text-secondary-ink">
          {texts.isError ? "Texts did not load." : "Loading"}
        </p>
      </Card>
    );
  }

  const preview = t.mode !== "live";
  const verified = t.verified;
  const changing = asking || !verified;

  return (
    <Card title="Texts" data-testid="settings-texts">
      <p
        className="mb-2 text-label text-secondary-ink"
        data-testid="texts-mode"
      >
        {preview
          ? "Texts are not connected yet. Nothing is sent. Alerts show on the Watch page."
          : "Texts are on."}
      </p>

      <div className="border-b border-brand-line">
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Label htmlFor="texts-phone">My number</Label>
          {verified && !asking ? (
            <span className="flex items-center gap-2">
              <span
                className="fig text-label text-foreground"
                data-testid="texts-verified"
              >
                Verified •• {t.phoneLast4}
              </span>
              <button
                type="button"
                className={`${btnSecondarySm} ${TAP}`}
                onClick={() => {
                  start.reset();
                  setAsking(true);
                }}
                data-testid="texts-change"
              >
                Change
              </button>
            </span>
          ) : null}
          {changing ? (
            <span className="flex flex-wrap items-center gap-2">
              {!asking || !start.isSuccess ? (
                <>
                  <Input
                    id="texts-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="(555) 555-0100"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={`${control} w-40`}
                    data-testid="texts-phone"
                  />
                  <button
                    type="button"
                    className={`${btn} ${TAP}`}
                    disabled={!phone.trim() || start.isPending}
                    onClick={sendCode}
                    data-testid="texts-send-code"
                  >
                    Send code
                  </button>
                </>
              ) : (
                <>
                  <Input
                    id="texts-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="6-digit code"
                    aria-label="6-digit code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    className={`${control} w-32`}
                    data-testid="texts-code"
                  />
                  <button
                    type="button"
                    className={`${btn} ${TAP}`}
                    disabled={code.length !== 6 || confirm.isPending}
                    onClick={confirmCode}
                    data-testid="texts-confirm"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    className={`${btnSecondarySm} ${TAP}`}
                    onClick={() => {
                      setAsking(false);
                      start.reset();
                      setDevCode(null);
                    }}
                    data-testid="texts-cancel"
                  >
                    Cancel
                  </button>
                </>
              )}
            </span>
          ) : null}
        </div>
        {changing ? (
          <div className="space-y-1 pb-3">
            {asking && start.isSuccess && devCode ? (
              <p
                className="text-label text-secondary-ink"
                data-testid="texts-dev-code"
              >
                Preview code:{" "}
                <span className="fig text-foreground">{devCode}</span>
              </p>
            ) : null}
            {asking && start.isSuccess && preview && !devCode ? (
              <p className="text-label text-secondary-ink">
                Texts are not connected yet, so no code can reach a phone.
              </p>
            ) : null}
            <p
              className="text-micro text-secondary-ink"
              data-testid="texts-consent"
            >
              {t.consentText}
            </p>
          </div>
        ) : null}
      </div>
      {t.stopped ? (
        <p
          className="py-2 text-label text-secondary-ink"
          data-testid="texts-stopped"
        >
          You replied STOP. Confirm your number again to get texts.
        </p>
      ) : null}

      <div className={row}>
        <Label htmlFor="texts-alerts" className="flex min-h-9 flex-1 items-center">Text me when the budget is broken</Label>
        <Switch
          id="texts-alerts"
          checked={t.alertsOn}
          onCheckedChange={(v) => put({ alertsOn: v === true })}
          aria-label="Text me when the budget is broken"
          data-testid="texts-alerts"
        />
      </div>
      <div className={row}>
        <Label htmlFor="texts-morning" className="flex min-h-9 flex-1 items-center">Text me every morning</Label>
        <Switch
          id="texts-morning"
          checked={t.morningOn}
          onCheckedChange={(v) => put({ morningOn: v === true })}
          aria-label="Text me every morning"
          data-testid="texts-morning"
        />
      </div>
      <div className={row}>
        <Label htmlFor="texts-volume">How often</Label>
        <select
          id="texts-volume"
          className={SELECT}
          value={t.volume}
          onChange={(e) =>
            put({ volume: e.target.value as UpdateWatchTextsBody["volume"] })
          }
          data-testid="texts-volume"
        >
          <option value="all">All</option>
          <option value="morning">Morning only</option>
        </select>
      </div>
      <div className={row}>
        <Label htmlFor="texts-morning-at">Morning text at</Label>
        <TimeSelect
          id="texts-morning-at"
          value={t.morningAt}
          onChange={(v) => put({ morningAt: v })}
          testId="texts-morning-at"
        />
      </div>
      <div className={row}>
        <span className="text-label font-medium text-foreground">
          Quiet hours
        </span>
        <span className="flex items-center gap-2">
          <TimeSelect
            id="texts-quiet-start"
            value={t.quietStart}
            onChange={(v) => put({ quietStart: v })}
            testId="texts-quiet-start"
            label="Quiet from"
          />
          <span className={fieldLabel}>to</span>
          <TimeSelect
            id="texts-quiet-end"
            value={t.quietEnd}
            onChange={(v) => put({ quietEnd: v })}
            testId="texts-quiet-end"
            label="Quiet until"
          />
        </span>
      </div>
      <div className={row}>
        <span
          className="text-label text-secondary-ink"
          data-testid="texts-test-note"
          aria-live="polite"
        >
          {note ?? ""}
        </span>
        <button
          type="button"
          className={`${btnSecondarySm} ${TAP}`}
          disabled={!verified || test.isPending}
          onClick={sendTest}
          data-testid="texts-test"
        >
          Send a test text
        </button>
      </div>

      {t.deliveries.length ? (
        <div className="mt-3" data-testid="texts-recent">
          <h3 className="mb-1 text-micro font-medium text-secondary-ink">
            {preview ? "What would have been sent" : "Recent texts"}
          </h3>
          <ul className="divide-y divide-brand-line">
            {t.deliveries
              .filter((d) => d.kind !== "verification")
              .slice(0, 5)
              .map((d) => (
                <li
                  key={d.id}
                  className="py-2 text-label"
                  data-testid="texts-recent-row"
                >
                  <div className="flex items-baseline justify-between gap-3 text-micro text-secondary-ink">
                    <span>
                      {KIND_LABEL[d.kind] ?? d.kind} · {d.status}
                    </span>
                    <span className="fig">{when(d.at)}</span>
                  </div>
                  {d.body ? (
                    <p className="mt-0.5 whitespace-pre-line text-foreground">
                      {d.body}
                    </p>
                  ) : null}
                </li>
              ))}
          </ul>
        </div>
      ) : null}

      {isOwner ? (
        <Greetings
          members={members.data}
          loading={members.isLoading}
          ruled={t.deliveries.length > 0}
        />
      ) : null}
    </Card>
  );
}

function messageOf(e: unknown, fallback: string): string {
  const data = (e as { data?: { error?: unknown } } | null)?.data;
  return typeof data?.error === "string" && data.error ? data.error : fallback;
}

function TimeSelect(props: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  testId: string;
  label?: string;
}) {
  return (
    <select
      id={props.id}
      className={SELECT}
      value={props.value}
      aria-label={props.label}
      onChange={(e) => props.onChange(e.target.value)}
      data-testid={props.testId}
    >
      {withCurrent(TIMES, props.value).map((v) => (
        <option key={v} value={v}>
          {timeLabel(v)}
        </option>
      ))}
    </select>
  );
}

/** The owner writes how H2 opens a text to each member, and whose name it signs. */
function Greetings(props: {
  members: WatchTextMember[] | undefined;
  loading: boolean;
  /** Only the recent-texts list above has no rule of its own; the settings rows end in one already (never two). */
  ruled: boolean;
}) {
  return (
    <div
      className={`mt-4 pt-3 ${props.ruled ? "border-t border-brand-line" : ""}`}
      data-testid="texts-greetings"
    >
      <h3 className="mb-2 text-label font-medium text-foreground">
        How H2 greets each of you
      </h3>
      {props.members ? (
        props.members.map((m) => <GreetingRow key={m.userId} m={m} />)
      ) : (
        <p className="text-label text-secondary-ink">
          {props.loading ? "Loading" : "Couldn't load the members."}
        </p>
      )}
    </div>
  );
}

function GreetingRow({ m }: { m: WatchTextMember }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const save = useUpdateWatchTextMember({
    mutation: { meta: OWN_INVALIDATION },
  });
  const [greeting, setGreeting] = useState(m.greeting ?? "");
  const [sender, setSender] = useState(m.senderName ?? "");
  const [tone, setTone] = useState(m.tone);
  useEffect(() => setTone(m.tone), [m.tone]);
  useEffect(() => setGreeting(m.greeting ?? ""), [m.greeting]);
  useEffect(() => setSender(m.senderName ?? ""), [m.senderName]);

  const commit = (nextTone: WatchTextMember["tone"] = tone) => {
    const g = greeting.trim();
    const s = sender.trim();
    if (
      g === (m.greeting ?? "") &&
      s === (m.senderName ?? "") &&
      nextTone === m.tone
    )
      return;
    save.mutate(
      {
        userId: m.userId,
        data: {
          greeting: g === "" ? null : g,
          senderName: s === "" ? null : s,
          tone: nextTone,
        },
      },
      {
        onSuccess: () => {
          void qc.invalidateQueries({
            queryKey: getListWatchTextMembersQueryKey(),
          });
          void qc.invalidateQueries({ queryKey: getGetWatchTextsQueryKey() });
        },
        onError: () =>
          toast({
            title: "Couldn't save that. It's as it was.",
            variant: "destructive",
          }),
      },
    );
  };

  return (
    <div
      className="grid grid-cols-2 items-center gap-2 border-b border-brand-line py-2 last:border-b-0 sm:grid-cols-[5.5rem_minmax(0,1fr)_8.5rem_6rem] sm:border-b-0 sm:py-1.5"
      data-testid="texts-greeting-row"
    >
      <span className="col-span-2 truncate text-label font-medium text-foreground sm:col-span-1 sm:font-normal">
        {m.isYou && m.firstName !== "You"
          ? `${m.firstName} (you)`
          : m.firstName}
      </span>
      <Input
        value={greeting}
        maxLength={80}
        placeholder="Greeting"
        aria-label={`Greeting for ${m.firstName}`}
        onChange={(e) => setGreeting(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className={`${control} col-span-2 sm:col-span-1`}
        data-testid="texts-greeting"
      />
      <Input
        value={sender}
        maxLength={40}
        placeholder="Speaks for"
        aria-label={`Speaks for, in ${m.firstName}'s texts`}
        onChange={(e) => setSender(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className={control}
        data-testid="texts-sender"
      />
      <select
        className={SELECT}
        value={tone}
        aria-label={`Tone for ${m.firstName}`}
        onChange={(e) => {
          const next = e.target.value as WatchTextMember["tone"];
          setTone(next);
          commit(next);
        }}
        data-testid="texts-member-tone"
      >
        {TONE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
