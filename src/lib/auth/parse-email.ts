import { collegeConfig } from "../../../college.config";

export interface ParsedCollegeEmail {
  kind: "student" | "staff";
  name: string;
  initial: string;
  year: number | null;
  department: string;
  email: string;
}
/**
 * Parses a college email address and extracts structured profile data.
 * 
 * Student format: name.initial.YY.dept@domain (4 segments before @)
 * Staff format:   name.initial.dept@domain    (3 segments before @)
 *
 * Returns null if the email is invalid or does not match college patterns.
 */
export function parseCollegeEmail(email: string): ParsedCollegeEmail | null {
  if (!email || typeof email !== "string") return null;

  const trimmed = email.trim().toLowerCase();

  // Reject plus-addressing (e.g., user+tag@domain)
  if (trimmed.includes("+")) return null;

  // Split local part and domain
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex === -1) return null;

  const localPart = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);

  // Validate domain (matches primary domain or allowed aliases)
  const isAllowedDomain = domain === collegeConfig.domain || (collegeConfig.allowedDomains || []).includes(domain);
  if (!isAllowedDomain) return null;

  // Split local part by dots
  const segments = localPart.split(".");

  // Reject empty segments (consecutive dots, leading/trailing dots)
  if (segments.some((s) => s.length === 0)) return null;

  // Validate each segment contains only alphanumeric characters
  const alphanumericPattern = /^[a-z0-9]+$/;
  if (!segments.every((s) => alphanumericPattern.test(s))) return null;
  const department = (value: string) => {
    const code = value.toLowerCase();
    return Object.prototype.hasOwnProperty.call(collegeConfig.departments, code)
      ? code.toUpperCase()
      : null;
  };
  const validAdmissionYear = (value: string) => {
    if (!/^(?:\d{2}|\d{4})$/.test(value)) return null;
    const year = value.length === 2 ? 2000 + Number(value) : Number(value);
    const currentYear = new Date().getUTCFullYear();
    return year >= 2000 && year <= currentYear + collegeConfig.courseYears ? year : null;
  };

  if (segments.length === 4) {
    // Student: name.initial.YY.dept or name.initial.YYYY.dept
    const [name, initial, yearStr, departmentCode] = segments;
    const year = validAdmissionYear(yearStr);
    const dept = department(departmentCode);
    if (year && dept) {
      return {
        kind: "student",
        name,
        initial,
        year,
        department: dept,
        email: trimmed,
      };
    }
  } else if (segments.length === 3) {
    const [part1, part2, part3] = segments;
    const dept = department(part3);

    // A numeric middle segment is ambiguous between a student admission year
    // and a staff identifier. Reject it instead of silently granting student
    // classification; student addresses must include the initial segment.
    if (/^\d{2,4}$/.test(part2)) return null;

    // Staff: name.initial.dept; the final segment must be a known department.
    if (dept && !/^\d+$/.test(part2)) {
      return {
        kind: "staff",
        name: part1,
        initial: part2,
        year: null,
        department: dept,
        email: trimmed,
      };
    }
  } else if (segments.length === 1) {
    // Explicit staff policy: a single alphanumeric local part is a staff
    // address with no department encoded in the email.
    const [name] = segments;
    return {
      kind: "staff",
      name,
      initial: "",
      year: null,
      department: "FACULTY",
      email: trimmed,
    };
  }

  return null;
}

/** Parse an institutional address or an exact allowlisted non-production demo address. */
export function parseSignInEmail(
  email: string,
  appEnv: string = "local",
  demoAllowedEmails: string[] = [],
  demoStaffEmails: string[] = [],
): ParsedCollegeEmail | null {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  const collegeParsed = parseCollegeEmail(trimmed);
  if (collegeParsed) return collegeParsed;

  if (!["local", "development", "dev", "staging", "test"].includes(appEnv.toLowerCase()) ||
      !demoAllowedEmails.some((allowed) => allowed.trim().toLowerCase() === trimmed)) return null;

  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at !== trimmed.indexOf("@") || at === trimmed.length - 1 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  const localPart = trimmed.slice(0, at);
  const isDemoStaff = demoStaffEmails.some((allowed) => allowed.trim().toLowerCase() === trimmed);
  const parsedLocal = parseCollegeEmail(`${localPart}@${collegeConfig.domain}`);
  if (parsedLocal) return { ...parsedLocal, kind: isDemoStaff ? "staff" : parsedLocal.kind, email: trimmed };

  const name = localPart.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
  if (!name) return null;
  return { kind: isDemoStaff ? "staff" : "student", name, initial: "", year: null, department: "DEMO", email: trimmed };
}

