import { test, expect, type Page } from "@playwright/test";
import {
  cleanupTestUsers,
  createTestUser,
  signInAndOpen,
} from "./helpers/clerk";
import { expectChaseRegister, provisionAmexCard, provisionChaseBank } from "./helpers/bank";

/**
 * End-to-end coverage for task #629:
 *
 * Rows whose category is the system-managed "Ignore" say so in words
 * ("Ignored") on the Register, gated on `data-ignored="true"`. Switching the
 * row back to a non-Ignore category clears the label and sets
 * `data-ignored="false"`. The Cards page draws no such mark; its case pins the
 * filing under Ignore and back (see the note in that test).
 *
 * (C9 repair) The Chase rows are the shared account-page row now: the
 * category is the row's `CategoryPicker` (`button-category-picker`), not
 * the old inline badge (`badge-category-*`), and an ignored row carries the
 * word "Ignored" instead of the old fade. Both pages open only on a linked
 * account, so each case first gives its user one (helpers/bank.ts).
 *
 * The behavior was previously verified only by inspection — this
 * spec locks it in.
 */

const provisionedUserIds: string[] = [];

test.afterAll(async () => {
  await cleanupTestUsers(provisionedUserIds);
});

type ApiResult<T> =
  | { ok: true; status: number; body: T }
  | { ok: false; status: number; body: unknown };

async function apiCall<T>(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const result = await page.evaluate(
    async (args): Promise<ApiResult<T>> => {
      const res = await fetch(args.path, {
        method: args.method,
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: args.body == null ? undefined : JSON.stringify(args.body),
      });
      let parsed: unknown = null;
      const text = await res.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      if (!res.ok) {
        return { ok: false, status: res.status, body: parsed };
      }
      return { ok: true, status: res.status, body: parsed as T };
    },
    { method, path, body },
  );
  if (!result.ok) {
    throw new Error(
      `API ${method} ${path} failed (${result.status}): ${JSON.stringify(result.body)}`,
    );
  }
  return result.body;
}

function thisMonthStart(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** A day on the HOUSEHOLD calendar (America/Chicago), `offset` days from today. */
function householdIso(offset = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + offset)).toISOString().slice(0, 10);
}

type Category = { id: string; name: string };

async function fetchCategories(page: Page): Promise<Category[]> {
  // The system-managed "Ignore" row is seeded by the first category WRITE
  // (`prepareBudgetCategories`); GET /api/budget/categories only reads.
  return apiCall<Category[]>(page, "GET", "/api/budget/categories");
}

test.describe("Ignore'd row dimming (#629)", () => {
  test("Transactions page: picking Ignore dims the row, restoring the category clears it", async ({
    page,
  }) => {
    const { userId, email, password } = await createTestUser(
      "txn-ignore-dim-629",
      provisionedUserIds,
    );
    await provisionChaseBank(userId);

    // Tomorrow, on the household calendar, and the month it falls in: the
    // Month view lists a day after today (labelled, never totalled).
    const tomorrow = householdIso(1);
    const monthStart = `${tomorrow.slice(0, 7)}-01`;
    await signInAndOpen(
      page,
      email,
      password,
      `/transactions?month=${monthStart}`,
    );
    await expectChaseRegister(page);

    // A real (non-system) category to start the row on, and a second one to
    // restore it to after Ignore.
    const suffix = Math.random().toString(36).slice(2, 8);
    const groceriesName = `Groceries629-${suffix}`;
    const diningName = `Dining629-${suffix}`;
    const groceries = await apiCall<Category>(
      page,
      "POST",
      "/api/budget/categories",
      { name: groceriesName, kind: "expense", groupName: "Food" },
    );
    const dining = await apiCall<Category>(
      page,
      "POST",
      "/api/budget/categories",
      { name: diningName, kind: "expense", groupName: "Food" },
    );

    // The first category write seeds the household's system categories, Ignore among them (a read no longer does).
    const cats = await fetchCategories(page);
    const ignoreCat = cats.find((c) => c.name === "Ignore");
    expect(ignoreCat, "Ignore should be seeded by the first category write").toBeTruthy();

    // Dated tomorrow and not flagged: not in the forecast, so not dimmed for
    // that reason (a posted checking row always is — CH-37).
    const txn = await apiCall<{ id: string }>(
      page,
      "POST",
      "/api/transactions",
      {
        occurredOn: tomorrow,
        description: `IGNORE-DIM-${suffix.toUpperCase()} MARKET`,
        amount: "-12.34",
        categoryId: groceries.id,
        forecastFlag: false,
      },
    );

    await page.goto(`/transactions?month=${monthStart}`);
    await expectChaseRegister(page);

    const row = page.getByTestId(`row-tx-${txn.id}`);
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Baseline: not ignored, not in the forecast, no dim.
    await expect(row).toHaveAttribute("data-ignored", "false");
    await expect(row).toHaveAttribute("data-sent", "false");
    await expect(row).not.toContainText("Ignored");

    const isPatch = (req: { method: () => string; url: () => string }) =>
      req.method() === "PATCH" &&
      new URL(req.url()).pathname === `/api/transactions/${txn.id}`;

    // --- Pick Ignore through the row's category picker.
    {
      const reqP = page.waitForRequest(isPatch, { timeout: 10_000 });
      await row.getByTestId("button-category-picker").selectOption({ label: "Ignore" });
      const req = await reqP;
      const sent = JSON.parse(req.postData() ?? "{}") as Record<
        string,
        unknown
      >;
      expect(sent.categoryId).toBe(ignoreCat!.id);
    }

    // The row picks up data-ignored + the dim.
    await expect(row).toHaveAttribute("data-ignored", "true", {
      timeout: 10_000,
    });
    await expect(row).toContainText("Ignored");

    // --- Restoring to a non-Ignore category clears the dim.
    {
      const reqP = page.waitForRequest(isPatch, { timeout: 10_000 });
      await row.getByTestId("button-category-picker").selectOption({ label: diningName });
      const req = await reqP;
      const sent = JSON.parse(req.postData() ?? "{}") as Record<
        string,
        unknown
      >;
      expect(sent.categoryId).toBe(dining.id);
    }
    await expect(row).toHaveAttribute("data-ignored", "false", {
      timeout: 10_000,
    });
    await expect(row).not.toContainText("Ignored");
  });

  test("Cards page: the row's category select files the charge under Ignore and back again", async ({
    page,
  }) => {
    const { userId, email, password } = await createTestUser(
      "amex-ignore-dim-629",
      provisionedUserIds,
    );
    await provisionAmexCard(userId);

    await signInAndOpen(page, email, password, "/amex");

    const suffix = Math.random().toString(36).slice(2, 8);
    const otherCat = await apiCall<Category>(
      page,
      "POST",
      "/api/budget/categories",
      { name: `Misc629-${suffix}`, kind: "expense", groupName: "Other" },
    );
    // The first category write seeds the system categories, Ignore among them.
    const cats = await fetchCategories(page);
    const ignoreCat = cats.find((c) => c.name === "Ignore");
    expect(ignoreCat, "Ignore should be seeded by the first category write").toBeTruthy();

    const description = `AMEX IGNORE-DIM ${suffix}`;
    const txn = await apiCall<{ id: string }>(
      page,
      "POST",
      "/api/transactions",
      {
        occurredOn: todayIso(),
        description,
        amount: "9.99",
        source: "amex",
        categoryId: otherCat.id,
      },
    );

    const isPatch = (req: { method: () => string; url: () => string }) =>
      req.method() === "PATCH" &&
      new URL(req.url()).pathname === `/api/transactions/${txn.id}`;

    // (Stage 4) One Cards page, one table for every card: a charge is a row with a category select and nothing else.
    // The page draws no "Ignored" mark and no dim (the Register does), so the pin here is the filing itself: the
    // select sends the Ignore category, then the other one, and shows each after the save.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/amex");
    const row = page.getByTestId(`row-amex-${txn.id}`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    const select = row.getByRole("combobox", { name: /^Category for / });
    await expect(select).toHaveValue(otherCat.id);

    {
      const reqP = page.waitForRequest(isPatch, { timeout: 10_000 });
      await select.selectOption({ label: "Ignore" });
      const sent = JSON.parse((await reqP).postData() ?? "{}") as Record<string, unknown>;
      expect(sent.categoryId).toBe(ignoreCat!.id);
    }
    await expect(select).toHaveValue(ignoreCat!.id, { timeout: 10_000 });

    {
      const reqP = page.waitForRequest(isPatch, { timeout: 10_000 });
      await select.selectOption({ label: otherCat.name });
      const sent = JSON.parse((await reqP).postData() ?? "{}") as Record<string, unknown>;
      expect(sent.categoryId).toBe(otherCat.id);
    }
    await expect(select).toHaveValue(otherCat.id, { timeout: 10_000 });
  });
});
