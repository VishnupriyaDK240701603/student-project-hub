import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { parseConfiguredSignInEmail } from "@/lib/auth/environment";

export const runtime = "nodejs";

function verifyHookSignature(rawBody: string, headers: Headers): boolean {
  const secret = process.env.BEFORE_USER_CREATED_HOOK_SECRET;
  const id = headers.get("webhook-id");
  const timestampText = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!secret || !id || !timestampText || !signatures) return false;
  const timestamp = Number(timestampText);
  if (!Number.isInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;

  const encodedSecret = secret.startsWith("v1,whsec_") ? secret.slice("v1,whsec_".length) : "";
  if (!encodedSecret) return false;
  let key: Buffer;
  try {
    key = Buffer.from(encodedSecret, "base64");
  } catch {
    return false;
  }
  if (key.length === 0) return false;

  const expected = createHmac("sha256", key).update(`${id}.${timestampText}.${rawBody}`).digest();
  return signatures.split(/\s+/).some((entry) => {
    const [version, value] = entry.split(",", 2);
    if (version !== "v1" || !value) return false;
    try {
      const candidate = Buffer.from(value, "base64");
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    } catch {
      return false;
    }
  });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (rawBody.length > 32_768) {
    return NextResponse.json({ error: { http_code: 400, message: "Invalid hook payload." } }, { status: 400 });
  }
  if (!verifyHookSignature(rawBody, request.headers)) {
    return NextResponse.json({ error: { http_code: 401, message: "Unauthorized auth hook request." } }, { status: 401 });
  }

  let payload: { user?: { email?: string }; record?: { email?: string } };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: { http_code: 400, message: "Invalid hook payload." } }, { status: 400 });
  }

  const email = payload?.user?.email ?? payload?.record?.email ?? "";
  if (!email || !parseConfiguredSignInEmail(email)) {
    return NextResponse.json({
      error: { http_code: 403, message: "Only authorized college or named demo accounts may sign in." },
    }, { status: 403 });
  }
  return NextResponse.json({});
}
