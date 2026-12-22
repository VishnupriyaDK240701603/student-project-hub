/**
 * Text sanitization and HTML escaping helper
 * Ensures user-generated content renders safely without XSS.
 */

export function sanitizeText(input: string): string {
  if (!input) return "";

  // Replace script tags and dangerous HTML elements
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "")
    .replace(/<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi, "")
    .replace(/on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:[^"'\s>]*/gi, "")
    .trim();
}

export function sanitizeDisplayName(input: string): string {
  return Array.from(
    sanitizeText(input.replace(/[\u0000-\u001f\u007f]/g, " ")).replace(/\s+/g, " ").trim(),
  ).slice(0, 100).join("");
}

export function escapeHtml(str: string): string {
  if (!str) return "";
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return str.replace(/[&<>"']/g, (m) => map[m] || m);
}

export function truncateText(text: string, maxLength: number): string {
  if (!text || text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...`;
}
