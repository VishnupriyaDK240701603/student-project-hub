import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";

const secretBytes = Buffer.from("before-user-created-test-secret");
const secret = `v1,whsec_${secretBytes.toString("base64")}`;

function makeRequest(payload: unknown, options: { validSignature?: boolean; timestamp?: number } = {}) {
  const rawBody = JSON.stringify(payload);
  const id = "hook-test-id";
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secretBytes)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest("base64");
  return new Request("https://app.test/api/auth/hook", {
    method: "POST",
    body: rawBody,
    headers: {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${options.validSignature === false ? "invalid" : signature}`,
    },
  });
}

describe("before-user-created hook", () => {
  beforeEach(() => {
    process.env.BEFORE_USER_CREATED_HOOK_SECRET = secret;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.APP_ENV = "staging";
    delete process.env.DEMO_ALLOWED_EMAILS;
  });

  afterEach(() => {
    delete process.env.BEFORE_USER_CREATED_HOOK_SECRET;
    delete process.env.DEMO_ALLOWED_EMAILS;
    delete process.env.APP_ENV;
  });

  it("accepts a signed Supabase payload for the official college domain", async () => {
    const response = await POST(makeRequest({ user: { email: "student.a.24.cse@rajalakshmi.edu.in" } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
  });

  it("rejects requests with an invalid webhook signature", async () => {
    const response = await POST(makeRequest({ user: { email: "student.a.24.cse@rajalakshmi.edu.in" } }, { validSignature: false }));
    expect(response.status).toBe(401);
  });

  it("rejects non-college addresses that are not on the exact demo allowlist", async () => {
    const response = await POST(makeRequest({ user: { email: "intruder@gmail.com" } }));
    expect(response.status).toBe(403);
  });

  it("allows an exact demo address only outside production", async () => {
    process.env.DEMO_ALLOWED_EMAILS = "demo.user@gmail.com";
    const request = makeRequest({ user: { email: "demo.user@gmail.com" } });
    expect((await POST(request)).status).toBe(200);

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    expect((await POST(makeRequest({ user: { email: "demo.user@gmail.com" } }))).status).toBe(403);
  });

  it("rejects a stale signed request to limit replay", async () => {
    const response = await POST(makeRequest(
      { user: { email: "student.a.24.cse@rajalakshmi.edu.in" } },
      { timestamp: Math.floor(Date.now() / 1000) - 600 },
    ));
    expect(response.status).toBe(401);
  });
});
