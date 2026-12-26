import * as fs from "node:fs";
import { sanitizeLine } from "./terminal-text.ts";

export interface SearxngResult {
  title?: string;
  url?: string;
  content?: string;
  publishedDate?: string | null;
  engine?: string;
  score?: number;
}

export interface SearxngResponse {
  query?: string;
  number_of_results?: number;
  results?: SearxngResult[];
  answers?: string[];
  corrections?: string[];
  infoboxes?: { title?: string; content?: string }[];
}

export interface SearsearchArgs {
  query: string;
  categories?: string;
  language?: string;
  time_range?: string;
  pages?: number;
  max_results?: number;
}

export const DEFAULT_SEARXNG_URL = "https://searxng.danslab.home.net";

export function resolveSearxngBaseUrl(env: Record<string, string | undefined> = process.env): string {
  return env.SEARXNG_URL?.trim() || DEFAULT_SEARXNG_URL;
}

export function buildSearchUrl(baseUrl: string, args: SearsearchArgs, page: number): string {
  const url = new URL("/search", baseUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported SearXNG URL scheme: ${url.protocol}`);
  }
  url.searchParams.set("q", args.query);
  url.searchParams.set("format", "json");
  url.searchParams.set("pageno", String(Math.max(1, Math.trunc(page))));
  if (args.categories) url.searchParams.set("categories", args.categories);
  if (args.language) url.searchParams.set("language", args.language);
  if (args.time_range) url.searchParams.set("time_range", args.time_range);
  return url.toString();
}

export function formatSearxngResults(
  query: string,
  pages: SearxngResponse[],
  maxResults: number,
): string {
  const header: string[] = [];
  const results: SearxngResult[] = [];
  for (let i = 0; i < pages.length; i++) {
    const data = pages[i];
    if (i === 0) {
      if (data.answers?.length) header.push(`Answers: ${data.answers.map(sanitizeLine).join(" | ")}`);
      if (data.corrections?.length) header.push(`Corrections: ${data.corrections.map(sanitizeLine).join(" | ")}`);
      for (const box of data.infoboxes ?? []) {
        if (box.title && box.content) header.push(`Info [${sanitizeLine(box.title)}]: ${sanitizeLine(box.content)}`);
      }
    }
    if (data.results?.length) results.push(...data.results);
  }

  if (results.length === 0) {
    return header.length > 0 ? header.join("\n") : "No results found.";
  }

  const seen = new Set<string>();
  const lines: string[] = [`SearXNG results for: ${sanitizeLine(query)}`, ...header, ""];
  let count = 0;
  for (const r of results) {
    if (count >= maxResults) break;
    if (!r.url || seen.has(r.url)) continue;
    seen.add(r.url);
    count++;
    lines.push(`${count}. ${sanitizeLine(r.title ?? "(untitled)")}`);
    lines.push(`   URL: ${sanitizeLine(r.url)}`);
    if (r.content) lines.push(`   ${sanitizeLine(r.content.replace(/\s+/g, " ").trim())}`);
    const meta = [r.engine, r.publishedDate].filter(Boolean).map(sanitizeLine).join(", ");
    if (meta) lines.push(`   (${meta})`);
    lines.push("");
  }

  return lines.join("\n").trim() || "No results found.";
}

export function resolveCaPath(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = process.env.USERPROFILE || process.env.HOME || "",
): string | undefined {
  const candidates = [
    env.NODE_EXTRA_CA_CERTS,
    env.CURL_CA_BUNDLE,
    env.SSL_CERT_FILE,
    homeDir ? `${homeDir}/bin/mkcert-rootCA.pem` : undefined,
    homeDir ? `${homeDir}/.pi/agent/certs/mkcert-rootCA.pem` : undefined,
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  // Prefer the first candidate that actually exists; fall back to the first
  // configured path when none exist yet.
  const existing = candidates.find((candidate) => fs.existsSync(candidate));
  return existing ?? candidates[0];
}

/** Read a CA file only if it looks like a PEM certificate. */
export function readCaCert(caPath: string | undefined): string | undefined {
  if (!caPath) return undefined;
  try {
    if (!fs.existsSync(caPath)) return undefined;
    const pem = fs.readFileSync(caPath, "utf8");
    return pem.includes("-----BEGIN CERTIFICATE-----") ? pem : undefined;
  } catch {
    return undefined;
  }
}
