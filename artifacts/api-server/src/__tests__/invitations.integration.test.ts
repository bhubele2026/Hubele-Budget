import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import express from "express";

const OWNER_USER = `owner-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
const NON_OWNER_USER = `member-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;

// A second household whose owner-level caller carries the same configured owner email (the only way past
// `requireOwner`): the household stamp is what must keep the two apart.
const OTHER_OWNER_USER = `other-owner-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;

let currentUserId = OWNER_USER;
let TEST_HOUSEHOLD_ID_OTHER: string;
let TEST_HOUSEHOLD_ID_OWNER: string;
let TEST_HOUSEHOLD_ID_MEMBER: string;
process.env.OWNER_EMAIL = "owner@example.com";
process.env.APP_URL = "https://h2budget.example.com";
delete process.env.INVITATION_REDIRECT_URL;

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    req: {
      userId?: string;
      actualUserId?: string;
      householdId?: string;
      householdOwnerId?: string;
    },
    _res: unknown,
    next: () => void,
  ) => {
    req.userId = currentUserId;
    req.actualUserId = currentUserId;
    if (currentUserId === OWNER_USER) {
      req.householdId = TEST_HOUSEHOLD_ID_OWNER;
      req.householdOwnerId = OWNER_USER;
    } else if (currentUserId === OTHER_OWNER_USER) {
      req.householdId = TEST_HOUSEHOLD_ID_OTHER;
      req.householdOwnerId = OTHER_OWNER_USER;
    } else {
      req.householdId = TEST_HOUSEHOLD_ID_MEMBER;
      req.householdOwnerId = NON_OWNER_USER;
    }
    next();
  },
}));

const createInvitationCalls: Array<Record<string, unknown>> = [];
const revokeInvitationCalls: string[] = [];
let listInvitationsResult: Array<Record<string, unknown>> = [];
let listUsersResult: Array<Record<string, unknown>> = [];

vi.mock("@clerk/express", () => ({
  clerkClient: {
    users: {
      getUser: async (userId: string) => {
        if (userId === OWNER_USER || userId === OTHER_OWNER_USER) {
          return {
            id: userId,
            primaryEmailAddressId: "e1",
            emailAddresses: [{ id: "e1", emailAddress: "owner@example.com" }],
            firstName: "Owner",
            lastName: "User",
            username: "owner",
          };
        }
        return {
          id: userId,
          primaryEmailAddressId: "e2",
          emailAddresses: [{ id: "e2", emailAddress: "member@example.com" }],
          firstName: "Mem",
          lastName: "Ber",
          username: "memb",
        };
      },
      getUserList: async () => ({ data: listUsersResult }),
    },
    invitations: {
      getInvitationList: async () => ({ data: listInvitationsResult }),
      createInvitation: async (params: Record<string, unknown>) => {
        createInvitationCalls.push(params);
        return {
          id: `inv-${randomUUID()}`,
          emailAddress: params.emailAddress,
          status: "pending",
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
          url: "https://accounts.example.com/invite",
          revoked: false,
        };
      },
      revokeInvitation: async (id: string) => {
        revokeInvitationCalls.push(id);
        return {
          id,
          emailAddress: "revoked@example.com",
          status: "revoked",
          createdAt: 1700000000000,
          updatedAt: 1700000000001,
          revoked: true,
        };
      },
    },
  },
}));

import { db, profilesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import meRouter from "../routes/me";
import invitationsRouter from "../routes/invitations";
import membersRouter from "../routes/members";
import { createTestHousehold } from "./_helpers/testHousehold";

const app = express();
app.use(express.json());
app.use((req: { log?: unknown }, _res, next) => {
  req.log = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
  next();
});
app.use(meRouter);
app.use(invitationsRouter);
app.use(membersRouter);

let server: Server;
let baseUrl: string;

async function cleanup() {
  for (const u of [OWNER_USER, NON_OWNER_USER, OTHER_OWNER_USER]) {
    await db.delete(profilesTable).where(eq(profilesTable.id, u));
  }
}

beforeAll(async () => {
  const _ho = await createTestHousehold(OWNER_USER);
  TEST_HOUSEHOLD_ID_OWNER = _ho.householdId;
  const _hm = await createTestHousehold(NON_OWNER_USER);
  TEST_HOUSEHOLD_ID_MEMBER = _hm.householdId;
  const _hx = await createTestHousehold(OTHER_OWNER_USER);
  TEST_HOUSEHOLD_ID_OTHER = _hx.householdId;
  await cleanup();
  server = createServer(app);
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await cleanup();
  await new Promise<void>((res) => server.close(() => res()));
});

beforeEach(async () => {
  await cleanup();
  createInvitationCalls.length = 0;
  revokeInvitationCalls.length = 0;
  listInvitationsResult = [];
  listUsersResult = [];
  currentUserId = OWNER_USER;
});

describe("GET /me", () => {
  it("returns isOwner:true for the owner email", async () => {
    currentUserId = OWNER_USER;
    const res = await fetch(`${baseUrl}/me`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isOwner: boolean; email: string };
    expect(body.isOwner).toBe(true);
    expect(body.email).toBe("owner@example.com");
  });

  it("returns isOwner:false for non-owner emails", async () => {
    currentUserId = NON_OWNER_USER;
    const res = await fetch(`${baseUrl}/me`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { isOwner: boolean; email: string };
    expect(body.isOwner).toBe(false);
    expect(body.email).toBe("member@example.com");
  });
});

describe("Owner-only invitation endpoints", () => {
  it("rejects non-owner POST /invitations with 403", async () => {
    currentUserId = NON_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "newby@example.com" }),
    });
    expect(res.status).toBe(403);
    expect(createInvitationCalls).toEqual([]);
  });

  it("rejects non-owner GET /invitations with 403", async () => {
    currentUserId = NON_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations`);
    expect(res.status).toBe(403);
  });

  it("rejects non-owner DELETE /invitations/:id with 403", async () => {
    currentUserId = NON_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations/inv-abc`, {
      method: "DELETE",
    });
    expect(res.status).toBe(403);
    expect(revokeInvitationCalls).toEqual([]);
  });

  it("rejects non-owner GET /members with 403", async () => {
    currentUserId = NON_OWNER_USER;
    const res = await fetch(`${baseUrl}/members`);
    expect(res.status).toBe(403);
  });

  it("owner can create an invitation and Clerk SDK is called with the email + redirectUrl", async () => {
    currentUserId = OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "newby@example.com" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      id: string;
      emailAddress: string;
      status: string;
    };
    expect(body.emailAddress).toBe("newby@example.com");
    expect(body.status).toBe("pending");
    expect(createInvitationCalls).toHaveLength(1);
    expect(createInvitationCalls[0]).toMatchObject({
      emailAddress: "newby@example.com",
      notify: true,
    });
    expect(typeof createInvitationCalls[0].redirectUrl).toBe("string");
    expect(String(createInvitationCalls[0].redirectUrl)).toMatch(/sign-up$/);
    // Stamped with the inviting household.
    expect(createInvitationCalls[0].publicMetadata).toEqual({ householdId: TEST_HOUSEHOLD_ID_OWNER });
  });

  it("rejects invalid email payloads with 400", async () => {
    currentUserId = OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    expect(res.status).toBe(400);
    expect(createInvitationCalls).toEqual([]);
  });

  it("owner can list invitations", async () => {
    currentUserId = OWNER_USER;
    listInvitationsResult = [
      {
        id: "inv-1",
        emailAddress: "a@example.com",
        status: "pending",
        createdAt: 1,
        updatedAt: 2,
        url: "https://x",
      },
      {
        id: "inv-2",
        emailAddress: "b@example.com",
        status: "accepted",
        createdAt: 3,
        updatedAt: 4,
      },
    ];
    const res = await fetch(`${baseUrl}/invitations`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ id: string; status: string }>;
    expect(body.map((i) => i.id)).toEqual(["inv-1", "inv-2"]);
    expect(body[0].status).toBe("pending");
  });

  it("owner can revoke a pending invitation", async () => {
    currentUserId = OWNER_USER;
    listInvitationsResult = [
      { id: "inv-zzz", emailAddress: "z@example.com", status: "pending", createdAt: 1, updatedAt: 2 },
    ];
    const res = await fetch(`${baseUrl}/invitations/inv-zzz`, {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect(revokeInvitationCalls).toEqual(["inv-zzz"]);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe("revoked");
  });

  it("owner sees themselves as Owner in /members, and not an account of another household", async () => {
    currentUserId = OWNER_USER;
    listUsersResult = [
      {
        id: OWNER_USER,
        primaryEmailAddressId: "e1",
        emailAddresses: [{ id: "e1", emailAddress: "owner@example.com" }],
        firstName: "O",
        lastName: "ne",
        username: "o",
        imageUrl: "",
        createdAt: 1,
        lastSignInAt: 2,
      },
      {
        id: NON_OWNER_USER,
        primaryEmailAddressId: "e2",
        emailAddresses: [{ id: "e2", emailAddress: "member@example.com" }],
        firstName: "M",
        lastName: "em",
        username: "m",
        imageUrl: "",
        createdAt: 3,
        lastSignInAt: null,
      },
    ];
    const res = await fetch(`${baseUrl}/members`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{
      id: string;
      email: string;
      isOwner: boolean;
    }>;
    const owner = body.find((m) => m.id === OWNER_USER)!;
    expect(owner.isOwner).toBe(true);
    // (2026-12-18) NON_OWNER_USER has an account but its own household, not this one: it is not listed.
    // (membersHouseholdScope.integration.test.ts covers a real member and an outsider side by side.)
    expect(body.find((m) => m.id === NON_OWNER_USER)).toBeUndefined();
  });
});

import { resolveInvitationRedirectUrl } from "../routes/invitations";

describe("resolveInvitationRedirectUrl", () => {
  const ORIGINAL_APP_URL = process.env.APP_URL;
  const ORIGINAL_INVITATION = process.env.INVITATION_REDIRECT_URL;

  beforeEach(() => {
    delete process.env.APP_URL;
    delete process.env.INVITATION_REDIRECT_URL;
  });

  afterAll(() => {
    if (ORIGINAL_APP_URL === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = ORIGINAL_APP_URL;
    if (ORIGINAL_INVITATION === undefined) delete process.env.INVITATION_REDIRECT_URL;
    else process.env.INVITATION_REDIRECT_URL = ORIGINAL_INVITATION;
  });

  it("prefers the explicit INVITATION_REDIRECT_URL env var", () => {
    process.env.INVITATION_REDIRECT_URL = "https://invites.example.com/welcome";
    process.env.APP_URL = "https://h2budget.example.com";
    const url = resolveInvitationRedirectUrl({
      headers: { host: "request.example.com", "x-forwarded-proto": "https" },
    });
    expect(url).toBe("https://invites.example.com/welcome");
  });

  it("falls back to APP_URL with /sign-up when INVITATION_REDIRECT_URL is unset", () => {
    process.env.APP_URL = "https://h2budget.example.com";
    const url = resolveInvitationRedirectUrl({
      headers: { host: "anything.replit.dev" },
    });
    expect(url).toBe("https://h2budget.example.com/sign-up");
  });

  it("refuses a *.replit.dev request host with no env config", () => {
    const url = resolveInvitationRedirectUrl({
      headers: {
        host: "abcd-1234.spock.replit.dev",
        "x-forwarded-host": "abcd-1234.spock.replit.dev",
        "x-forwarded-proto": "https",
      },
    });
    expect(url).toBeNull();
  });

  it("refuses a *.repl.co request host with no env config", () => {
    const url = resolveInvitationRedirectUrl({
      headers: { host: "myapp.user.repl.co", "x-forwarded-proto": "https" },
    });
    expect(url).toBeNull();
  });

  it("refuses localhost with no env config", () => {
    const url = resolveInvitationRedirectUrl({
      headers: { host: "localhost:5000" },
    });
    expect(url).toBeNull();
  });

  it("refuses an unsafe host even when APP_URL is set to a dev host", () => {
    process.env.APP_URL = "https://abcd-1234.spock.replit.dev";
    const url = resolveInvitationRedirectUrl({
      headers: { host: "real.example.com", "x-forwarded-proto": "https" },
    });
    expect(url).toBeNull();
  });

  it("accepts a normal public host in request headers and appends /sign-up", () => {
    const url = resolveInvitationRedirectUrl({
      headers: {
        host: "h2budget.example.com",
        "x-forwarded-host": "h2budget.example.com",
        "x-forwarded-proto": "https",
      },
    });
    expect(url).toBe("https://h2budget.example.com/sign-up");
  });
});

describe("Invitation endpoints with no safe public URL", () => {
  const ORIGINAL_APP_URL = process.env.APP_URL;

  beforeEach(() => {
    delete process.env.APP_URL;
    delete process.env.INVITATION_REDIRECT_URL;
    currentUserId = OWNER_USER;
    createInvitationCalls.length = 0;
    revokeInvitationCalls.length = 0;
  });

  afterAll(() => {
    if (ORIGINAL_APP_URL === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = ORIGINAL_APP_URL;
  });

  it("POST /invitations refuses with 4xx and a clear message; Clerk is not called", async () => {
    const res = await fetch(`${baseUrl}/invitations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-host": "abcd-1234.spock.replit.dev",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({ email: "newby@example.com" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/public app URL/i);
    expect(createInvitationCalls).toEqual([]);
  });

  it("POST /invitations/:id/resend refuses with 4xx; no revoke or create is called", async () => {
    listInvitationsResult = [
      {
        id: "inv-existing",
        emailAddress: "wife@example.com",
        status: "pending",
        createdAt: 1,
        updatedAt: 2,
      },
    ];
    const res = await fetch(`${baseUrl}/invitations/inv-existing/resend`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-host": "abcd-1234.spock.replit.dev",
        "x-forwarded-proto": "https",
      },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/public app URL/i);
    expect(createInvitationCalls).toEqual([]);
    expect(revokeInvitationCalls).toEqual([]);
  });

  it("Resend works once APP_URL is configured: produces a fresh invite with a working link", async () => {
    process.env.APP_URL = "https://h2budget.example.com";
    listInvitationsResult = [
      {
        id: "inv-existing",
        emailAddress: "wife@example.com",
        status: "pending",
        createdAt: 1,
        updatedAt: 2,
      },
    ];
    const res = await fetch(`${baseUrl}/invitations/inv-existing/resend`, {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    expect(res.status).toBe(201);
    expect(revokeInvitationCalls).toEqual(["inv-existing"]);
    expect(createInvitationCalls).toHaveLength(1);
    expect(String(createInvitationCalls[0].redirectUrl)).toBe(
      "https://h2budget.example.com/sign-up",
    );
  });
});


/**
 * (Owner, 2026-12-18) Invitations are scoped to the household that sent them. The sign-in service holds one list for the
 * whole instance; the stamp (`publicMetadata.householdId`) says whose each one is.
 */
describe("Invitations are scoped to the household", () => {
  const mk = (id: string, publicMetadata?: Record<string, unknown>) => ({
    id,
    emailAddress: `${id}@example.com`,
    status: "pending",
    createdAt: 1,
    updatedAt: 2,
    ...(publicMetadata ? { publicMetadata } : {}),
  });
  const seed = () => {
    listInvitationsResult = [
      mk("inv-a", { householdId: TEST_HOUSEHOLD_ID_OWNER }),
      mk("inv-b", { householdId: TEST_HOUSEHOLD_ID_OTHER }),
      mk("inv-old"),
    ];
  };

  it("a new invitation from the second household carries that household's stamp", async () => {
    currentUserId = OTHER_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "guest@example.com" }),
    });
    expect(res.status).toBe(201);
    expect(createInvitationCalls[0].publicMetadata).toEqual({ householdId: TEST_HOUSEHOLD_ID_OTHER });
  });

  it("the list shows only this household's invitations (plus the legacy ones, for the owner's own household)", async () => {
    seed();
    currentUserId = OWNER_USER;
    const mine = (await (await fetch(`${baseUrl}/invitations`)).json()) as Array<{ id: string }>;
    expect(mine.map((i) => i.id).sort()).toEqual(["inv-a", "inv-old"]);
    // The response never carries the stamp.
    expect(JSON.stringify(mine)).not.toContain("householdId");
  });

  it("a second household's owner-level caller sees its own, never household A's", async () => {
    seed();
    currentUserId = OTHER_OWNER_USER;
    const theirs = (await (await fetch(`${baseUrl}/invitations`)).json()) as Array<{ id: string }>;
    expect(theirs.map((i) => i.id)).not.toContain("inv-a");
    expect(theirs.map((i) => i.id)).toContain("inv-b");
  });

  it("a second household's owner-level caller cannot revoke household A's invitation (404, nothing revoked)", async () => {
    seed();
    currentUserId = OTHER_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations/inv-a`, { method: "DELETE" });
    expect(res.status).toBe(404);
    expect(revokeInvitationCalls).toEqual([]);
    // An id that exists nowhere answers the same way, so nothing reveals A's invitation.
    const none = await fetch(`${baseUrl}/invitations/inv-nowhere`, { method: "DELETE" });
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual(await (await fetch(`${baseUrl}/invitations/inv-a`, { method: "DELETE" })).json());
    // Its own can be revoked.
    const own = await fetch(`${baseUrl}/invitations/inv-b`, { method: "DELETE" });
    expect(own.status).toBe(200);
    expect(revokeInvitationCalls).toEqual(["inv-b"]);
  });

  it("a second household's owner-level caller cannot resend household A's invitation (404, nothing created or revoked)", async () => {
    seed();
    currentUserId = OTHER_OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations/inv-a/resend`, { method: "POST" });
    expect(res.status).toBe(404);
    expect(revokeInvitationCalls).toEqual([]);
    expect(createInvitationCalls).toEqual([]);
  });

  it("resend keeps working for the household's own invitation and re-stamps it", async () => {
    seed();
    currentUserId = OWNER_USER;
    const res = await fetch(`${baseUrl}/invitations/inv-a/resend`, { method: "POST" });
    expect(res.status).toBe(201);
    expect(revokeInvitationCalls).toEqual(["inv-a"]);
    expect(createInvitationCalls[0]).toMatchObject({
      emailAddress: "inv-a@example.com",
      publicMetadata: { householdId: TEST_HOUSEHOLD_ID_OWNER },
    });
  });

  // Legacy rule: an unstamped invitation is the configured owner's (the account whose email is OWNER_EMAIL, in the
  // household it owns). Here two accounts carry that email only because the test needs a second caller past
  // `requireOwner`; in the live app the email is one account, so no second household can claim a legacy invitation.
  it("legacy (unstamped) invitations: the configured owner can list, revoke and resend them; a non-owner cannot reach them", async () => {
    seed();
    currentUserId = NON_OWNER_USER;
    expect((await fetch(`${baseUrl}/invitations/inv-old`, { method: "DELETE" })).status).toBe(403);
    expect((await fetch(`${baseUrl}/invitations/inv-old/resend`, { method: "POST" })).status).toBe(403);
    expect(revokeInvitationCalls).toEqual([]);
    currentUserId = OWNER_USER;
    expect((await fetch(`${baseUrl}/invitations/inv-old`, { method: "DELETE" })).status).toBe(200);
    expect(revokeInvitationCalls).toEqual(["inv-old"]);
    const re = await fetch(`${baseUrl}/invitations/inv-old/resend`, { method: "POST" });
    expect(re.status).toBe(201);
    expect(createInvitationCalls[0]).toMatchObject({ publicMetadata: { householdId: TEST_HOUSEHOLD_ID_OWNER } });
  });
});
