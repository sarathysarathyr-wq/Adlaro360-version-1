const BROWSER_HEADERS: Record<string, string> = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Cache-Control": "no-cache",
  "Upgrade-Insecure-Requests": "1",
};

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
];

const RETRYABLE_STATUS = new Set([403, 408, 429, 500, 502, 503, 504]);
const TIMEOUT_MS = 20000;

export interface FetchedPage {
  html: string;
  finalUrl: string;
}

function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export async function fetchProductPage(url: string): Promise<FetchedPage | null> {
  if (!isHttpUrl(url)) return null;

  for (const userAgent of USER_AGENTS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        redirect: "follow",
        headers: { ...BROWSER_HEADERS, "User-Agent": userAgent },
      });
      if (!resp.ok) {
        if (RETRYABLE_STATUS.has(resp.status)) continue;
        return null;
      }
      const contentType = resp.headers.get("content-type") ?? "";
      if (!/text\/html|application\/xhtml/i.test(contentType)) return null;
      return { html: await resp.text(), finalUrl: resp.url || url };
    } catch {
      continue;
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}
