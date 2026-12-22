import { parseSignInEmail, type ParsedCollegeEmail } from "./parse-email";

/** NODE_ENV production always disables the demo allowlist, even if APP_ENV is mis-set. */
export function parseConfiguredSignInEmail(email: string): ParsedCollegeEmail | null {
  const appEnv = process.env.NODE_ENV === "production"
    ? "production"
    : (process.env.APP_ENV || process.env.NODE_ENV || "local").trim().toLowerCase();
  const demoEmails = (process.env.DEMO_ALLOWED_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const demoStaffEmails = (process.env.DEMO_STAFF_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return parseSignInEmail(email, appEnv, demoEmails, demoStaffEmails);
}
