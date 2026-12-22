import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CURRENT_CONSENT_VERSION } from "./consent";

describe("database consent contract", () => {
  it("keeps app and SQL consent gates on the same version", () => {
    const files = ["supabase/schema.sql", "supabase/profile_onboarding_security.sql"];
    for (const file of files) {
      const sql = readFileSync(resolve(process.cwd(), file), "utf8");
      const versions = [...sql.matchAll(/consent_version\s*=\s*'([^']+)'/g)]
        .map((match) => match[1])
        .filter((version) => version !== "pending");
      expect(versions.length, `${file} should define its RLS consent version`).toBeGreaterThan(0);
      expect(versions.every((version) => version === CURRENT_CONSENT_VERSION), file).toBe(true);
    }
  });
});
