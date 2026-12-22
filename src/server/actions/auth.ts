"use server";

import { parseConfiguredSignInEmail } from "@/lib/auth/environment";

export async function isSignInEmailAllowedAction(email: string): Promise<boolean> {
  return typeof email === "string" && email.length <= 254 && parseConfiguredSignInEmail(email) !== null;
}
