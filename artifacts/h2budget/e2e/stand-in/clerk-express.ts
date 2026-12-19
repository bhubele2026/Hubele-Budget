/**
 * TEST-ONLY STAND-IN for `@clerk/express` (see identity.ts). Only `build-api.mjs` aliases the real package to this file;
 * the production API build never sees it.
 *
 * It refuses to load unless ALL of these hold, so a copy of this bundle started by mistake cannot run against real data:
 *   - `E2E_AUTH_STAND_IN=1` is set,
 *   - `NODE_ENV` is not "production",
 *   - `DATABASE_URL` is a local host AND a database whose name ends in `_test`.
 * And every request must come from a loopback address (403 otherwise).
 */
import { STAND_IN_HEADER, emailForId, emailFromCookieHeader, idForEmail } from "./identity";
import { isLoopbackAddress, refuseUnlessSafe } from "./guards";

// Refuses to load unless the environment is safe (see guards.ts), and answers 403 to any request that does not come
// from this machine: the stand-in signs in whoever sends the cookie or header, and the API listens on every interface.
refuseUnlessSafe();

type Req = { headers?: Record<string, string | string[] | undefined> };

function emailOf(req: Req): string | null {
  const h = req.headers?.[STAND_IN_HEADER];
  const fromHeader = Array.isArray(h) ? h[0] : h;
  if (fromHeader && fromHeader.trim()) return fromHeader.trim();
  const c = req.headers?.cookie;
  return emailFromCookieHeader(Array.isArray(c) ? c.join("; ") : c);
}

function userFor(id: string) {
  const email = emailForId(id);
  if (!email) return null;
  return {
    id,
    firstName: "E2E",
    lastName: "Tester",
    username: email.split("@")[0],
    imageUrl: "",
    primaryEmailAddressId: "em_1",
    emailAddresses: [{ id: "em_1", emailAddress: email }],
    createdAt: 0,
    lastSignInAt: null,
  };
}

type Res = { status: (n: number) => { json: (b: unknown) => void } };
export const clerkMiddleware = () => (req: { socket?: { remoteAddress?: string } }, res: Res, next: () => void) => {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    res.status(403).json({ error: "Forbidden: the test sign-in stand-in answers this machine only" });
    return;
  }
  next();
};
export const requireAuth = () => (_req: unknown, _res: unknown, next: () => void) => next();

export const getAuth = (req: Req) => {
  const email = emailOf(req);
  return email
    ? { userId: idForEmail(email), sessionId: "sess_e2e", sessionClaims: undefined }
    : { userId: null, sessionId: null, sessionClaims: undefined };
};

export const clerkClient = {
  users: {
    getUser: async (id: string) => {
      const u = userFor(id);
      if (!u) throw Object.assign(new Error("user not found"), { status: 404 });
      return u;
    },
    getUserList: async (opts: { emailAddress?: string[]; userId?: string[] } = {}) => {
      const ids = [
        ...(opts.userId ?? []),
        ...(opts.emailAddress ?? []).map((e) => idForEmail(e)),
      ];
      return { data: ids.map(userFor).filter((u) => u !== null) };
    },
    deleteUser: async () => ({}),
  },
  invitations: {
    getInvitationList: async () => ({ data: [] }),
    createInvitation: async () => ({}),
    revokeInvitation: async () => ({}),
  },
};

export default { clerkMiddleware, requireAuth, getAuth, clerkClient };
