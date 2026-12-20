import { describe, it, expect } from "vitest";
import type { Request } from "express";
import { INTERNAL_HEADER, INTERNAL_USER_HEADER, internalCaller, internalHeaders } from "./internalCaller";

const req = (headers: Record<string, string | undefined>, remoteAddress: string | undefined): Request =>
  ({ headers, socket: { remoteAddress } }) as unknown as Request;
const good = internalHeaders("user_a");

describe("(PERF) internalCaller: only the server's own warm, from this machine, with this boot's secret", () => {
  it("accepts the right secret and user from a loopback socket (all three spellings)", () => {
    for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(internalCaller(req(good, a))).toBe("user_a");
  });
  it("refuses a non-loopback socket", () => {
    expect(internalCaller(req(good, "10.1.2.3"))).toBeNull();
    expect(internalCaller(req(good, undefined))).toBeNull();
  });
  it("refuses X-Forwarded-For: 127.0.0.1 from an outside socket", () => {
    expect(internalCaller(req({ ...good, "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1" }, "10.1.2.3"))).toBeNull();
  });
  it("refuses a wrong secret and a wrong-length secret", () => {
    expect(internalCaller(req({ ...good, [INTERNAL_HEADER]: "x".repeat(64) }, "127.0.0.1"))).toBeNull();
    expect(internalCaller(req({ ...good, [INTERNAL_HEADER]: "short" }, "127.0.0.1"))).toBeNull();
    expect(internalCaller(req({ ...good, [INTERNAL_HEADER]: "" }, "127.0.0.1"))).toBeNull();
  });
  it("refuses a missing or empty user header, and a missing secret", () => {
    expect(internalCaller(req({ [INTERNAL_HEADER]: good[INTERNAL_HEADER] }, "127.0.0.1"))).toBeNull();
    expect(internalCaller(req({ ...good, [INTERNAL_USER_HEADER]: "" }, "127.0.0.1"))).toBeNull();
    expect(internalCaller(req({ [INTERNAL_USER_HEADER]: "user_a" }, "127.0.0.1"))).toBeNull();
  });
  it("a bare request (a test double with no headers or socket) is not internal", () => {
    expect(internalCaller({} as Request)).toBeNull();
  });
});
