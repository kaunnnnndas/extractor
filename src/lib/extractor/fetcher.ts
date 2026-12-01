import type { ExtractionOptions } from "./types";

export interface FetchAssetResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  status: number | null;
  mimeType: string;
  buffer: Buffer | null;
  text: string | null;
  sizeBytes: number;
  error: string | null;
  diagnosticDetail: string | null;
}

const USER_AGENTS: Record<ExtractionOptions["userAgentProfile"], string> = {
  chrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  mobile:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  bot: "SiteForgeExtractor/2.0 (+https://siteforge.local/inspector)",
};

export async function fetchWithDiagnostics(
  url: string,
  options: {
    userAgentProfile: ExtractionOptions["userAgentProfile"];
    referer?: string;
    accept?: string;
    timeoutMs?: number;
    maxBytes?: number;
    signal?: AbortSignal;
    onRetry?: (attempt: number, reason: string) => void;
  }
): Promise<FetchAssetResult> {
  const timeoutMs = options.timeoutMs ?? 20000;
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.signal?.aborted) {
      return {
        ok: false,
        url,
        finalUrl: url,
        status: null,
        mimeType: "",
        buffer: null,
        text: null,
        sizeBytes: 0,
        error: "Cancelled by user",
        diagnosticDetail: null,
      };
    }

    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutController.signal])
      : timeoutController.signal;

    try {
      const headers: Record<string, string> = {
        "User-Agent": USER_AGENTS[options.userAgentProfile],
        Accept:
          options.accept ??
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Cache-Control": "no-cache",
      };
      if (options.referer) {
        headers["Referer"] = options.referer;
      }

      const res = await fetch(url, {
        method: "GET",
        headers,
        redirect: "follow",
        signal: combinedSignal,
      });

      const mimeType = (res.headers.get("content-type") ?? "application/octet-stream")
        .split(";")[0]
        .trim()
        .toLowerCase();

      const contentLengthHeader = res.headers.get("content-length");
      if (contentLengthHeader) {
        const declaredSize = Number(contentLengthHeader);
        if (!Number.isNaN(declaredSize) && declaredSize > maxBytes) {
          clearTimeout(timer);
          return {
            ok: false,
            url,
            finalUrl: res.url || url,
            status: res.status,
            mimeType,
            buffer: null,
            text: null,
            sizeBytes: declaredSize,
            error: `Skipped: file size ${(declaredSize / 1024 / 1024).toFixed(2)} MB exceeds per-file cap (${(maxBytes / 1024 / 1024).toFixed(1)} MB)`,
            diagnosticDetail: `Content-Length=${declaredSize}`,
          };
        }
      }

      if (!res.ok) {
        const serverHeader = res.headers.get("server") ?? "";
        const cfRay = res.headers.get("cf-ray") ?? "";
        let snippet = "";
        try {
          snippet = (await res.text()).slice(0, 280).replace(/\s+/g, " ");
        } catch {
          snippet = "";
        }

        const isRetryable =
          attempt < maxAttempts &&
          (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 429);

        clearTimeout(timer);

        if (isRetryable && !cfRay) {
          options.onRetry?.(attempt + 1, `HTTP ${res.status}`);
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }

        let errorMsg = `HTTP ${res.status} ${res.statusText}`;
        if (res.status === 403 && (serverHeader.includes("cloudflare") || snippet.includes("Just a moment"))) {
          errorMsg = `HTTP 403 Blocked by Cloudflare/WAF protection. Tip: Download/Copy the page HTML in your browser and use "Upload / Paste Initial HTML" mode!`;
        } else if (res.status === 404) {
          errorMsg = `HTTP 404 Not Found`;
        }

        return {
          ok: false,
          url,
          finalUrl: res.url || url,
          status: res.status,
          mimeType,
          buffer: null,
          text: null,
          sizeBytes: 0,
          error: errorMsg,
          diagnosticDetail: [
            serverHeader ? `server=${serverHeader}` : "",
            cfRay ? `cf-ray=${cfRay}` : "",
            snippet ? `body="${snippet.slice(0, 140)}"` : "",
          ]
            .filter(Boolean)
            .join(" | "),
        };
      }

      // Stream chunks with explicit size cap enforcement
      const reader = res.body?.getReader();
      let buffer: Buffer;
      if (reader) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              try {
                await reader.cancel();
              } catch {
                // ignore
              }
              clearTimeout(timer);
              return {
                ok: false,
                url,
                finalUrl: res.url || url,
                status: res.status,
                mimeType,
                buffer: null,
                text: null,
                sizeBytes: total,
                error: `Aborted stream: exceeded ${(maxBytes / 1024 / 1024).toFixed(1)} MB file limit`,
                diagnosticDetail: `Streamed ${total} bytes before cap`,
              };
            }
            chunks.push(value);
          }
        }
        buffer = Buffer.concat(chunks);
      } else {
        const arrBuf = await res.arrayBuffer();
        buffer = Buffer.from(arrBuf);
      }

      clearTimeout(timer);

      return {
        ok: true,
        url,
        finalUrl: res.url || url,
        status: res.status,
        mimeType,
        buffer,
        text: null,
        sizeBytes: buffer.byteLength,
        error: null,
        diagnosticDetail: null,
      };
    } catch (err) {
      clearTimeout(timer);

      if (options.signal?.aborted) {
        return {
          ok: false,
          url,
          finalUrl: url,
          status: null,
          mimeType: "",
          buffer: null,
          text: null,
          sizeBytes: 0,
          error: "Cancelled by user",
          diagnosticDetail: null,
        };
      }

      const reason =
        err instanceof Error ? err.message : "Unknown network failure";
      if (attempt < maxAttempts) {
        options.onRetry?.(attempt + 1, reason);
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }

      return {
        ok: false,
        url,
        finalUrl: url,
        status: null,
        mimeType: "",
        buffer: null,
        text: null,
        sizeBytes: 0,
        error: `Network error: ${reason}`,
        diagnosticDetail: reason,
      };
    }
  }

  return {
    ok: false,
    url,
    finalUrl: url,
    status: null,
    mimeType: "",
    buffer: null,
    text: null,
    sizeBytes: 0,
    error: "Exceeded retry attempts",
    diagnosticDetail: null,
  };
}
