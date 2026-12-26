import * as fs from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import * as tls from "node:tls";
import { StringEnum } from "@earendil-works/pi-ai";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  buildSearchUrl,
  formatSearxngResults,
  readCaCert,
  resolveCaPath,
  resolveSearxngBaseUrl,
  type SearxngResponse,
  type SearsearchArgs,
} from "./searsearch-core.ts";

function requestJsonViaNode(url: string, signal: AbortSignal | undefined, caPath: string | undefined): Promise<SearxngResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : http;
    const ca = readCaCert(caPath);
    const req = transport.request(
      parsed,
      {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "pi-harness-searsearch/1.0" },
        // Append our CA to the default roots instead of replacing them.
        ...(ca ? { ca: [...tls.rootCertificates, ca] } : {}),
        timeout: 30_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = 4 * 1024 * 1024;
        res.on("data", (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            req.destroy(new Error("SearXNG response too large"));
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`SearXNG request failed: HTTP ${res.statusCode} ${body.slice(0, 200)}`));
            return;
          }
          try {
            resolve(JSON.parse(body) as SearxngResponse);
          } catch {
            reject(new Error(`SearXNG returned invalid JSON: ${body.slice(0, 200)}`));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("SearXNG request timed out")));
    req.on("error", reject);
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error("SearXNG request aborted"));
        return;
      }
      signal.addEventListener("abort", () => req.destroy(new Error("SearXNG request aborted")), { once: true });
    }
    req.end();
  });
}

async function requestJson(
  pi: ExtensionAPI,
  url: string,
  signal: AbortSignal | undefined,
  caPath: string | undefined,
): Promise<SearxngResponse> {
  const baseArgs = [
    ...(process.platform === "win32" ? ["--ssl-no-revoke"] : []),
    "-sS",
    "--fail-with-body",
    "--max-time",
    "30",
  ];
  const tryCurl = async (extra: string[]): Promise<{ data?: SearxngResponse; error?: string }> => {
    try {
      const result = await pi.exec(process.platform === "win32" ? "curl.exe" : "curl", [...baseArgs, ...extra, url], {
        signal,
        timeout: 35_000,
      });
      if (result.code === 0 && result.stdout.trim()) {
        return { data: JSON.parse(result.stdout) as SearxngResponse };
      }
      return { error: `curl exit ${result.code}: ${(result.stderr ?? "").trim().slice(0, 200)}` };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  };

  // Try the default CA bundle first so public-CA endpoints work even when a
  // private CA is configured. Then retry with the private CA explicitly.
  let attempt = await tryCurl([]);
  if (attempt.data) return attempt.data;
  if (readCaCert(caPath)) {
    attempt = await tryCurl(["--cacert", caPath!]);
    if (attempt.data) return attempt.data;
  }
  try {
    return await requestJsonViaNode(url, signal, caPath);
  } catch (nodeError) {
    const nodeMessage = nodeError instanceof Error ? nodeError.message : String(nodeError);
    throw new Error(`SearXNG request failed. curl: ${attempt.error ?? "unknown"}; node: ${nodeMessage}`);
  }
}

export function registerSearsearch(pi: ExtensionAPI) {
  pi.registerTool({
    name: "searsearch",
    label: "SearXNG Search",
    description:
      "Search the web using our self-hosted SearXNG metasearch instance. Returns ranked results with title, URL and snippet. Use this for all web searches.",
    promptSnippet: "Search the web with the self-hosted SearXNG instance",
    promptGuidelines: [
      "Use searsearch for all web searches; it is the only web search tool available.",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "The search query" }),
      categories: Type.Optional(
        Type.String({ description: "Comma-separated categories, e.g. 'general', 'news', 'it', 'science'" }),
      ),
      language: Type.Optional(Type.String({ description: "Language code, e.g. 'en'" })),
      time_range: Type.Optional(
        StringEnum(["day", "month", "year"] as const, {
          description: "Restrict results to a time range",
        }),
      ),
      pages: Type.Optional(Type.Integer({ minimum: 1, maximum: 10, description: "Number of result pages to fetch (default 1)" })),
      max_results: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 50, description: "Maximum number of results to return (default 10)" }),
      ),
    }),
    async execute(_toolCallId, params, signal) {
      const args = params as SearsearchArgs;
      const baseUrl = resolveSearxngBaseUrl();
      const caPath = resolveCaPath();
      const pages = Math.max(1, Math.min(10, args.pages ?? 1));
      const maxResults = Math.max(1, Math.min(50, args.max_results ?? 10));
      const timeout = AbortSignal.timeout(30_000);
      const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

      const responses: SearxngResponse[] = [];
      let totalResults = 0;
      let lastError: Error | undefined;
      for (let page = 1; page <= pages && totalResults < maxResults; page++) {
        const url = buildSearchUrl(baseUrl, args, page);
        try {
          const data = await requestJson(pi, url, combinedSignal, caPath);
          responses.push(data);
          totalResults += data.results?.length ?? 0;
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
          break;
        }
      }
      if (responses.length === 0 && lastError) throw lastError;

      const text = formatSearxngResults(args.query, responses, maxResults);
      const truncated = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
      const content = truncated.truncated
        ? `${truncated.content}\n\n[Output truncated: ${truncated.outputLines} of ${truncated.totalLines} lines]`
        : truncated.content;

      return {
        content: [{ type: "text", text: content }],
        details: {
          query: args.query,
          endpoint: baseUrl,
          pages: responses.length,
          results: Math.min(totalResults, maxResults),
        },
      };
    },
  });
}
