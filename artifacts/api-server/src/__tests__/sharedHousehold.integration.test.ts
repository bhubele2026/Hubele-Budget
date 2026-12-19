import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";

const OWNER_ID = `owner-${process.pid}-${randomUUID().slice(0, 8)}`;
const MEMBER_ID = `member-${process.pid}-${randomUUID().slice(0, 8)}`;
const STRANGER_ID = `stranger-${process.pid}-${randomUUID().slice(0, 8)}`;
const OTHER_OWNER_ID = `otherowner-${process.pid}-${randomUUID().slice(0, 8)}`;
const GUEST_ID = `guest-${process.pid}-${randomUUID().slice(0, 8)}`;
const GUEST_EMAIL = `guest-${process.pid}-${randomUUID().slice(0, 6)}@example.test`;
const OTHER_OWNER_EMAIL = `otherowner-${process.pid}-${randomUUID().slice(0, 6)}@example.test`;
const OWNER_EMAIL = `owner-${process.pid}-${randomUUID().slice(0, 6)}@example.test`;
const MEMBER_EMAIL = `member-${process.pid}-${randomUUID().slice(0, 6)}@example.test`;
const STRANGER_EMAIL = `stranger-${process.pid}-${randomUUID().slice(0, 6)}@example.test`;

// Pin OWNER_EMAIL before requireOwner module loads so getOwnerEmail() reads it.
process.env.OWNER_EMAIL = OWNER_EMAIL;

// Track which emails have been "invited" (and accepted) by the owner.
// MEMBER_EMAIL is in this set; STRANGER_EMAIL is NOT — that's the
// invitation gate that proves uninvited Clerk accounts can't see
// household data.
// Value = the invitation's `publicMetadata` (undefined = an older, unstamped invitation).
// When set, the mock answers with exactly this list, in this order (newest first, like `orderBy: "-created_at"`).
let acceptedOverride: Array<{ emailAddress: string; publicMetadata?: Record<string, unknown> }> | null = null;
// When true the invitation lookup throws (the sign-in service is down or times out).
let invitationLookupFails = false;
const acceptedInvitations = new Map<string, Record<string, unknown> | undefined>([
  [MEMBER_EMAIL.toLowerCase(), undefined],
]);

vi.mock("@clerk/express", () => ({
  clerkClient: {
    users: {
      getUserList: vi.fn(async (opts: { emailAddress?: string[] }) => {
        const target = opts.emailAddress?.[0]?.toLowerCase().trim();
        if (target === OWNER_EMAIL.toLowerCase()) {
          return { data: [{ id: OWNER_ID }] };
        }
        return { data: [] };
      }),
      getUser: vi.fn(async (id: string) => {
        const map: Record<string, string> = {
          [OWNER_ID]: OWNER_EMAIL,
          [MEMBER_ID]: MEMBER_EMAIL,
          [STRANGER_ID]: STRANGER_EMAIL,
          [OTHER_OWNER_ID]: OTHER_OWNER_EMAIL,
          [GUEST_ID]: GUEST_EMAIL,
        };
        const email = map[id];
        if (!email) throw new Error("not found");
        return {
          id,
          primaryEmailAddressId: "primary",
          emailAddresses: [{ id: "primary", emailAddress: email }],
        };
      }),
    },
    invitations: {
      getInvitationList: vi.fn(
        async (opts: { status?: string; limit?: number; offset?: number }) => {
          if (invitationLookupFails) throw new Error("sign-in service timed out");
          if (opts.status !== "accepted") return { data: [] };
          if (acceptedOverride) return (opts.offset ?? 0) > 0 ? { data: [] } : { data: acceptedOverride };
          if ((opts.offset ?? 0) > 0) return { data: [] };
          return {
            data: Array.from(acceptedInvitations).map(([emailAddress, publicMetadata]) => ({
              emailAddress,
              ...(publicMetadata ? { publicMetadata } : {}),
            })),
          };
        },
      ),
    },
  },
  getAuth: vi.fn(),
}));

import {
  db,
  profilesTable,
  transactionsTable,
  householdsTable,
  householdMembersTable,
} from "@workspace/db";
import {
  requireAuth,
  _resetHouseholdCacheForTests,
} from "../middlewares/requireAuth";

async function cleanupAll(): Promise<void> {
  const ids = [OWNER_ID, MEMBER_ID, STRANGER_ID, OTHER_OWNER_ID, GUEST_ID];
  await db
    .delete(transactionsTable)
    .where(inArray(transactionsTable.userId, ids));
  await db
    .delete(householdMembersTable)
    .where(inArray(householdMembersTable.userId, ids));
  // Households orphaned by the cascade above? Owner-by-userId rows aren't
  // tracked on households directly; we just clean up profiles which carry
  // a back-pointer in legacy code paths.
  await db.delete(profilesTable).where(inArray(profilesTable.id, ids));
}

beforeAll(async () => {
  await cleanupAll();
});

afterAll(async () => {
  await cleanupAll();
});

beforeEach(async () => {
  acceptedInvitations.delete(GUEST_EMAIL.toLowerCase());
  acceptedOverride = null;
  invitationLookupFails = false;
  _resetHouseholdCacheForTests();
  await cleanupAll();
});

interface FakeReq {
  userId?: string;
  actualUserId?: string;
  householdId?: string;
  householdOwnerId?: string;
  log: { warn: (...a: unknown[]) => void };
}

async function callRequireAuthAs(actualUserId: string): Promise<FakeReq> {
  const { getAuth } = await import("@clerk/express");
  (getAuth as ReturnType<typeof vi.fn>).mockReturnValueOnce({
    userId: actualUserId,
    sessionClaims: undefined,
  });
  const req: FakeReq = { log: { warn: () => undefined } };
  await new Promise<void>((resolve, reject) => {
    requireAuth(
      req as unknown as Parameters<typeof requireAuth>[0],
      {
        status() {
          return {
            json() {
              reject(new Error("unauthorized"));
            },
          };
        },
      } as unknown as Parameters<typeof requireAuth>[1],
      (err?: unknown) => (err ? reject(err) : resolve()),
    );
  });
  return req;
}

describe("(#623) shared household data model", () => {
  it("invited member shares the owner's household via household_members membership", async () => {
    // Owner signs in first → bootstraps household + self-membership.
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    expect(ownerReq.actualUserId).toBe(OWNER_ID);
    expect(ownerReq.userId).toBe(OWNER_ID);
    expect(ownerReq.householdOwnerId).toBe(OWNER_ID);
    const ownerHouseholdId = ownerReq.householdId!;
    expect(ownerHouseholdId).toBeTruthy();

    // Owner inserts a transaction, scoped to the owner household.
    await db.insert(transactionsTable).values({
      userId: OWNER_ID,
      householdId: ownerHouseholdId,
      occurredOn: "2026-05-01",
      description: "Shared household coffee",
      amount: "-4.50",
      source: "manual",
    });

    // Invited member signs in → joins the owner's household via the
    // accepted-invitation bootstrap; req.userId stays the actor's id
    // (no remap), but req.householdId points at the owner household so
    // every household-scoped query returns the owner's data.
    const memberReq = await callRequireAuthAs(MEMBER_ID);
    expect(memberReq.actualUserId).toBe(MEMBER_ID);
    expect(memberReq.userId).toBe(MEMBER_ID);
    expect(memberReq.householdId).toBe(ownerHouseholdId);
    expect(memberReq.householdOwnerId).toBe(OWNER_ID);

    // Membership row persists so subsequent requests skip the Clerk
    // invitation lookup.
    const memberRows = await db
      .select()
      .from(householdMembersTable)
      .where(eq(householdMembersTable.userId, MEMBER_ID));
    expect(memberRows).toHaveLength(1);
    expect(memberRows[0].householdId).toBe(ownerHouseholdId);

    // Member's data query (keyed on req.householdId) returns the owner's row.
    const rowsAsMember = await db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.householdId, memberReq.householdId!));
    expect(rowsAsMember.map((r) => r.description)).toContain(
      "Shared household coffee",
    );
  });

  it("uninvited stranger gets their OWN household — no access to the owner's data", async () => {
    // Bootstrap owner household first.
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    const ownerHouseholdId = ownerReq.householdId!;
    await db.insert(transactionsTable).values({
      userId: OWNER_ID,
      householdId: ownerHouseholdId,
      occurredOn: "2026-05-01",
      description: "Owner-only secret",
      amount: "-9.99",
      source: "manual",
    });

    // STRANGER_EMAIL is NOT in acceptedInvitations and is not the owner.
    // requireAuth must self-isolate them into their own household.
    const strangerReq = await callRequireAuthAs(STRANGER_ID);
    expect(strangerReq.actualUserId).toBe(STRANGER_ID);
    expect(strangerReq.userId).toBe(STRANGER_ID);
    expect(strangerReq.householdOwnerId).toBe(STRANGER_ID);
    expect(strangerReq.householdId).toBeTruthy();
    expect(strangerReq.householdId).not.toBe(ownerHouseholdId);

    // Their household-scoped query returns nothing — owner's row is invisible.
    const rowsAsStranger = await db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.householdId, strangerReq.householdId!));
    expect(rowsAsStranger).toHaveLength(0);

    // The stranger's household_members row points at their own household,
    // not the owner's — defense in depth against any leak path.
    const [strangerMembership] = await db
      .select()
      .from(householdMembersTable)
      .where(eq(householdMembersTable.userId, STRANGER_ID));
    expect(strangerMembership?.householdId).toBe(strangerReq.householdId);
    expect(strangerMembership?.householdId).not.toBe(ownerHouseholdId);
  });

  it("the owner's household exists in the households table and is unaffected by stranger sign-ins", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    const ownerHouseholdId = ownerReq.householdId!;
    await db.insert(transactionsTable).values({
      userId: OWNER_ID,
      householdId: ownerHouseholdId,
      occurredOn: "2026-05-01",
      description: "Mortgage",
      amount: "-1500.00",
      source: "manual",
    });

    // A stranger signs in first and gets self-isolated.
    await callRequireAuthAs(STRANGER_ID);

    // Owner signs in again — same household resolved.
    const ownerReq2 = await callRequireAuthAs(OWNER_ID);
    expect(ownerReq2.userId).toBe(OWNER_ID);
    expect(ownerReq2.householdId).toBe(ownerHouseholdId);

    const rows = await db
      .select()
      .from(transactionsTable)
      .where(eq(transactionsTable.householdId, ownerReq2.householdId!));
    expect(rows.map((r) => r.description)).toContain("Mortgage");

    // households table has exactly one row for the owner.
    const ownerHouseholds = await db
      .select()
      .from(householdsTable)
      .where(eq(householdsTable.id, ownerHouseholdId));
    expect(ownerHouseholds).toHaveLength(1);
  });

  // (Owner, 2026-12-18) An accepted invitation joins the household that SENT it (its stamp), never another one.
  it("an invitation stamped for household B puts the guest in household B, not the configured owner's household A", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    const otherReq = await callRequireAuthAs(OTHER_OWNER_ID);
    expect(otherReq.householdId).not.toBe(ownerReq.householdId);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), { householdId: otherReq.householdId });

    const guestReq = await callRequireAuthAs(GUEST_ID);
    expect(guestReq.householdId).toBe(otherReq.householdId);
    expect(guestReq.householdOwnerId).toBe(OTHER_OWNER_ID);
    expect(guestReq.householdId).not.toBe(ownerReq.householdId);
  });

  it("an invitation stamped for a household that does not exist joins nobody's household (own, isolated)", async () => {
    await callRequireAuthAs(OWNER_ID);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), { householdId: randomUUID() });
    const guestReq = await callRequireAuthAs(GUEST_ID);
    expect(guestReq.householdOwnerId).toBe(GUEST_ID);
  });

  it("an older unstamped invitation still joins the configured owner's household", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), undefined);
    const guestReq = await callRequireAuthAs(GUEST_ID);
    expect(guestReq.householdId).toBe(ownerReq.householdId);
    expect(guestReq.householdOwnerId).toBe(OWNER_ID);
  });

  it("a stamp that is not a UUID is treated as 'household not found': the guest gets their own household, not the owner's, and no error", async () => {
    await callRequireAuthAs(OWNER_ID);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), { householdId: "not-a-uuid'; drop" });
    const guestReq = await callRequireAuthAs(GUEST_ID);
    expect(guestReq.householdOwnerId).toBe(GUEST_ID);
  });

  it("two accepted invitations for one person: the newest (first listed) wins", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    const otherReq = await callRequireAuthAs(OTHER_OWNER_ID);
    // Newest first: the one stamped for household B, then an older one stamped for household A.
    acceptedOverride = [
      { emailAddress: GUEST_EMAIL, publicMetadata: { householdId: otherReq.householdId } },
      { emailAddress: GUEST_EMAIL, publicMetadata: { householdId: ownerReq.householdId } },
    ];
    expect((await callRequireAuthAs(GUEST_ID)).householdId).toBe(otherReq.householdId);
    // And the other way round: the newest names A.
    await db.delete(householdMembersTable).where(eq(householdMembersTable.userId, GUEST_ID));
    _resetHouseholdCacheForTests();
    acceptedOverride = [...acceptedOverride].reverse();
    expect((await callRequireAuthAs(GUEST_ID)).householdId).toBe(ownerReq.householdId);
  });

  it("an existing member holding a newer invitation stamped for another household stays where they are", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    const otherReq = await callRequireAuthAs(OTHER_OWNER_ID);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), undefined);
    expect((await callRequireAuthAs(GUEST_ID)).householdId).toBe(ownerReq.householdId);
    _resetHouseholdCacheForTests();
    acceptedOverride = [{ emailAddress: GUEST_EMAIL, publicMetadata: { householdId: otherReq.householdId } }];
    const again = await callRequireAuthAs(GUEST_ID);
    expect(again.householdId).toBe(ownerReq.householdId);
    expect(again.householdOwnerId).toBe(OWNER_ID);
  });

  it("the invitation lookup throws on first sign-in: the person gets their own household, never someone else's", async () => {
    const ownerReq = await callRequireAuthAs(OWNER_ID);
    acceptedInvitations.set(GUEST_EMAIL.toLowerCase(), undefined);
    invitationLookupFails = true;
    const guestReq = await callRequireAuthAs(GUEST_ID);
    expect(guestReq.householdOwnerId).toBe(GUEST_ID);
    expect(guestReq.householdId).not.toBe(ownerReq.householdId);
  });
});
