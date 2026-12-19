// (Owner, 2026-12-18) GET /members lists THIS household only, and DELETE /members/:id acts only on one of its members.
//
// Made-up users: the owner, a real member (a `household_members` row in the owner's household), an outsider (an account
// in the sign-in service with no row here, like an old test login) and a member of another household. The sign-in
// service is a stub that returns all of them whatever it is asked, as the real one does when it is not filtered.

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";
import { eq, inArray } from "drizzle-orm";

const TAG = `${process.pid}-${randomUUID().slice(0, 8)}`;
const OWNER = `scope-owner-${TAG}`;
const MEMBER = `scope-member-${TAG}`;
const OUTSIDER = `scope-outsider-${TAG}`;
const OTHER_OWNER = `scope-other-${TAG}`;
let HOUSEHOLD = "";

process.env.OWNER_EMAIL = "owner@example.com";

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: { userId?: string; actualUserId?: string; householdId?: string; householdOwnerId?: string },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = OWNER;
    req.actualUserId = OWNER;
    req.householdId = HOUSEHOLD;
    req.householdOwnerId = OWNER;
    next();
  },
  evictHouseholdCacheFor: () => {},
}));

const deletedUsers: string[] = [];
const revokedInvitations: string[] = [];
let listedInvitations: Array<Record<string, unknown>> = [];
const askedFor: Array<string[] | undefined> = [];
const emails: Record<string, string> = {
  [OWNER]: "owner@example.com",
  [MEMBER]: "member@example.com",
  [OUTSIDER]: "outsider+clerk_test@example.com",
  [OTHER_OWNER]: "other@example.com",
};
const everyUser = () =>
  Object.entries(emails).map(([id, email], i) => ({
    id,
    primaryEmailAddressId: `e-${id}`,
    emailAddresses: [{ id: `e-${id}`, emailAddress: email }],
    firstName: id.split("-")[1],
    lastName: "Test",
    username: null,
    imageUrl: "",
    createdAt: i,
    lastSignInAt: null,
  }));

vi.mock("@clerk/express", () => ({
  clerkClient: {
    users: {
      getUser: async (id: string) => {
        const u = everyUser().find((x) => x.id === id);
        if (!u) throw new Error("not found");
        return u;
      },
      // Answers with EVERY user, whatever it is asked: the route must not rely on the filter alone.
      getUserList: async (opts: { userId?: string[] }) => {
        askedFor.push(opts.userId);
        return { data: everyUser() };
      },
      deleteUser: async (id: string) => {
        deletedUsers.push(id);
      },
    },
    invitations: {
      getInvitationList: async (opts: { status?: string; offset?: number }) => ({
        data: (opts.offset ?? 0) > 0 ? [] : listedInvitations.filter((i) => i.status === opts.status),
      }),
      revokeInvitation: async (id: string) => {
        revokedInvitations.push(id);
        return {};
      },
    },
  },
}));

import { db, householdMembersTable, householdsTable, profilesTable, recapSettingsTable } from "@workspace/db";
import membersRouter from "../routes/members";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
  next();
});
app.use(membersRouter);

let server: Server;
let baseUrl: string;

async function cleanup() {
  const ids = [OWNER, MEMBER, OUTSIDER, OTHER_OWNER];
  await db.delete(householdMembersTable).where(inArray(householdMembersTable.userId, ids));
  await db.delete(householdsTable).where(inArray(householdsTable.ownerUserId, ids));
  await db.delete(profilesTable).where(inArray(profilesTable.id, ids));
}

beforeAll(async () => {
  await cleanup();
  HOUSEHOLD = (await createTestHousehold(OWNER)).householdId;
  await db.insert(householdMembersTable).values({ userId: MEMBER, householdId: HOUSEHOLD, role: "member", invitedEmail: emails[MEMBER] });
  await createTestHousehold(OTHER_OWNER);
  server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
});

beforeEach(() => {
  revokedInvitations.length = 0;
  listedInvitations = [];
  deletedUsers.length = 0;
  askedFor.length = 0;
});

describe("GET /members lists this household only", () => {
  it("lists the owner and a real member; not an outsider account, not another household's owner", async () => {
    const res = await fetch(`${baseUrl}/members`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; isOwner: boolean }>;
    expect(body.map((m) => m.id).sort()).toEqual([OWNER, MEMBER].sort());
    expect(body.find((m) => m.id === OWNER)!.isOwner).toBe(true);
    expect(body.find((m) => m.id === MEMBER)!.isOwner).toBe(false);
    expect(body.find((m) => m.id === OUTSIDER)).toBeUndefined();
    expect(body.find((m) => m.id === OTHER_OWNER)).toBeUndefined();
  });

  it("asks the sign-in service only for this household's ids", async () => {
    await fetch(`${baseUrl}/members`);
    expect(askedFor).toHaveLength(1);
    expect([...(askedFor[0] ?? [])].sort()).toEqual([OWNER, MEMBER].sort());
  });
});

describe("DELETE /members/:id acts only on a member of this household", () => {
  it("an account outside the household is refused (404) and nothing is deleted", async () => {
    const res = await fetch(`${baseUrl}/members/${OUTSIDER}`, { method: "DELETE" });
    expect(res.status).toBe(404);
    expect(deletedUsers).toEqual([]);
    const other = await fetch(`${baseUrl}/members/${OTHER_OWNER}`, { method: "DELETE" });
    expect(other.status).toBe(404);
    expect(deletedUsers).toEqual([]);
    const rows = await db.select().from(householdMembersTable).where(eq(householdMembersTable.userId, OTHER_OWNER));
    expect(rows).toHaveLength(1);
  });

  it("a real member is removed (row gone, account deleted); the owner cannot remove themselves", async () => {
    const self = await fetch(`${baseUrl}/members/${OWNER}`, { method: "DELETE" });
    expect(self.status).toBe(400);
    // (Watch) A removed member's verified number is cleared: a reply from it can no longer act for anyone.
    await db.insert(recapSettingsTable).values({ householdId: HOUSEHOLD, userId: MEMBER, phoneE164: "+15555550150", verifiedAt: new Date() }).onConflictDoNothing();
    const res = await fetch(`${baseUrl}/members/${MEMBER}`, { method: "DELETE" });
    expect(res.status).toBe(204);
    expect(deletedUsers).toEqual([MEMBER]);
    const [texts] = await db.select().from(recapSettingsTable).where(eq(recapSettingsTable.userId, MEMBER));
    expect(texts).toMatchObject({ phoneE164: null, verifiedAt: null });
    const rows = await db.select().from(householdMembersTable).where(eq(householdMembersTable.userId, MEMBER));
    expect(rows).toHaveLength(0);
  });
});

describe("DELETE /members/:id and invitations", () => {
  it("revokes this household's (and an older unstamped) invitation to the member, not another household's", async () => {
    const email = emails[MEMBER];
    // An earlier test may have removed the member: make sure the row is there.
    await db.insert(householdMembersTable).values({ userId: MEMBER, householdId: HOUSEHOLD, role: "member", invitedEmail: email }).onConflictDoNothing();
    listedInvitations = [
      { id: "inv-mine", emailAddress: email, status: "accepted", publicMetadata: { householdId: HOUSEHOLD } },
      { id: "inv-other", emailAddress: email, status: "accepted", publicMetadata: { householdId: randomUUID() } },
      { id: "inv-old", emailAddress: email, status: "pending" },
    ];
    const res = await fetch(`${baseUrl}/members/${MEMBER}`, { method: "DELETE" });
    expect(res.status).toBe(204);
    expect(revokedInvitations.sort()).toEqual(["inv-mine", "inv-old"]);
    expect(revokedInvitations).not.toContain("inv-other");
  });
});
