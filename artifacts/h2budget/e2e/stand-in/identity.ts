/**
 * TEST-ONLY STAND-IN FOR THE SIGN-IN SERVICE (e2e). Shared identity rules for the API stand-in and the web stand-in.
 *
 * Nothing under `e2e/stand-in/` is imported by the app, the API server, or either production build. Only the e2e
 * build (`build-api.mjs`, `vite.e2e.config.ts`) aliases the real sign-in packages to these files. The two strings below
 * appear in no production bundle; `src/e2eStandInKeptOut.test.ts` fails if one ever does.
 *
 * Who is signed in comes from one cookie the test sets: `h2_e2e_user` = the person's email. The API also accepts the
 * same value in an `x-h2-e2e-user` header. The user id is derived from the email, so the same email is always the same
 * person and a different email is a different person (a different household).
 */
export const STAND_IN_MARKER = "H2_E2E_AUTH_STAND_IN";
export const STAND_IN_COOKIE = "h2_e2e_user";
export const STAND_IN_HEADER = "x-h2-e2e-user";
const ID_PREFIX = "user_e2e_";

function b64urlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(text: string): string {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const bin = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function idForEmail(email: string): string {
  return ID_PREFIX + b64urlEncode(email.toLowerCase().trim());
}

export function emailForId(id: string): string | null {
  if (!id.startsWith(ID_PREFIX)) return null;
  try {
    return b64urlDecode(id.slice(ID_PREFIX.length));
  } catch {
    return null;
  }
}

/** The email in a `Cookie` header string (or null). */
export function emailFromCookieHeader(cookieHeader: string | undefined | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== STAND_IN_COOKIE) continue;
    try {
      const v = decodeURIComponent(part.slice(i + 1).trim());
      return v ? v : null;
    } catch {
      return null;
    }
  }
  return null;
}
