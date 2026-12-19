// TEST-ONLY e2e stand-in for `@clerk/react` (see identity.ts). Only vite.e2e.config.ts aliases the real package to this
// file; the production web build never sees it. Who is signed in comes from the `h2_e2e_user` cookie the test sets
// (the person's email); with no cookie the page is signed out. No network, no keys.
import type { ReactNode } from "react";
import { STAND_IN_MARKER, emailFromCookieHeader, idForEmail } from "./identity";

const EMAIL = emailFromCookieHeader(typeof document === "undefined" ? "" : document.cookie);
const OUT = EMAIL === null;
const USER = {
  id: EMAIL ? idForEmail(EMAIL) : "",
  firstName: "E2E",
  lastName: "Tester",
  fullName: "E2E Tester",
  username: EMAIL ? EMAIL.split("@")[0] : "",
  imageUrl: "",
  hasImage: false,
  primaryEmailAddress: { emailAddress: EMAIL ?? "" },
  emailAddresses: [{ emailAddress: EMAIL ?? "" }],
};
export const standInMarker = STAND_IN_MARKER;

const AUTH = {
  isLoaded: true,
  isSignedIn: !OUT,
  userId: OUT ? null : USER.id,
  sessionId: "sess_e2e",
  orgId: null,
  getToken: async () => null,
  signOut: async () => {},
};

export function useAuth() {
  return AUTH;
}
export function useUser() {
  return { isLoaded: true, isSignedIn: !OUT, user: OUT ? null : USER };
}
export function useSession() {
  return { isLoaded: true, isSignedIn: !OUT, session: OUT ? null : { id: AUTH.sessionId, user: USER } };
}
export function useClerk() {
  return {
    loaded: true,
    user: OUT ? null : USER,
    session: OUT ? null : { id: AUTH.sessionId },
    addListener: () => () => {},
    signOut: async () => {},
    openUserProfile: () => {},
    openSignIn: () => {},
  };
}
export function useOrganization() {
  return { isLoaded: true, organization: null };
}

export function ClerkProvider({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}
export function Show({ when, children }: { when?: string; children?: ReactNode }) {
  return (when === "signed-out") === OUT ? <>{children}</> : null;
}
export function SignedIn({ children }: { children?: ReactNode }) {
  return OUT ? null : <>{children}</>;
}
export function SignedOut({ children }: { children?: ReactNode }) {
  return OUT ? <>{children}</> : null;
}
/** A stand-in card in the app's own tokens (the classes App.tsx hands Clerk). */
export function SignIn() {
  return (
    <div data-testid="e2e-sign-in" className="bg-card rounded-card w-[440px] max-w-full overflow-hidden shadow-over ring-1 ring-brand-line p-8 space-y-4">
      <div>
        <h1 className="text-foreground text-xl font-semibold">Sign in to H2 Budget</h1>
        <p className="text-muted-foreground text-sm">Welcome back! Please sign in to continue</p>
      </div>
      <label className="block text-foreground text-sm">
        Email address
        <input type="email" placeholder="you@example.com" className="mt-1 block h-9 w-full rounded-md border border-input bg-muted px-3 text-sm text-foreground" />
      </label>
      <button type="button" className="h-9 w-full rounded-md bg-primary text-sm font-medium text-white">Continue</button>
      <p className="text-muted-foreground text-sm">
        No account? <span className="text-primary font-medium">Sign up</span>
      </p>
    </div>
  );
}
export function SignUp() {
  return null;
}
export function RedirectToSignIn() {
  return null;
}

/** The avatar Clerk draws in the header: a plain initial, no menu. */
function UserButtonImpl(_props: { children?: ReactNode }) {
  return (
    <span
      aria-label="Account"
      data-testid="e2e-user-button"
      style={{
        display: "inline-grid",
        placeItems: "center",
        width: 28,
        height: 28,
        borderRadius: 9999,
        // The top bar's own ink and press ground, so the stub sits on the white bar (and on dark's card) like Clerk's avatar.
        background: "var(--color-chrome-press)",
        color: "var(--color-chrome-ink)",
        fontSize: 12,
        fontWeight: 600,
      }}
    >
      E
    </span>
  );
}
const Noop = (_p: Record<string, unknown>) => null;
export const UserButton = Object.assign(UserButtonImpl, {
  MenuItems: Noop,
  Action: Noop,
  Link: Noop,
  UserProfilePage: Noop,
  UserProfileLink: Noop,
});

export default {};
