/**
 * OpenCode Go base URL boundary.
 *
 * Every base URL this route ever sends a request (or a credential) to must be
 * HTTPS on exactly `opencode.ai` under a Go gateway endpoint family — the
 * original `/zen/go` or the migrated `/inference/go` — with no userinfo, query
 * or hash. Anything else — http, lookalike hosts, localhost, IPs,
 * protocol-relative URLs, foreign paths — fails closed so a malicious
 * metadata record can never become a request target.
 */
import { isString } from "./guards.ts";

const ALLOWED_HOST = "opencode.ai" as const;

/**
 * The Go inference gateway roots opencode serves. `/zen/go` is the original
 * spelling; models.dev now advertises the migrated `/inference/go`, so both are
 * accepted (rejecting the new one fails every record with MODELS_DEV_PARSE).
 */
const GATEWAY_ROOTS = ["/zen/go", "/inference/go"] as const;

/** Whether `pathname` sits exactly on one of the gateway roots. */
function isGatewayPath(pathname: string): boolean {
  return GATEWAY_ROOTS.some(
    (root) => pathname === root || pathname.startsWith(`${root}/`),
  );
}

/**
 * Validate a base URL against the OpenCode Go endpoint boundary and return
 * its canonical href; `undefined` means the value is not acceptable.
 */
export function parseBaseUrl(value: unknown): string | undefined {
  if (!isString(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  if (url.search !== "" || url.hash !== "") return undefined;
  if (url.hostname !== ALLOWED_HOST) return undefined;
  if (!isGatewayPath(url.pathname)) return undefined;
  return url.href;
}

/**
 * Build the live `/models` endpoint from a validated base URL via the URL API
 * (never string concatenation). `undefined` means the base URL is invalid.
 *
 * models.dev carries the Chat Completions spelling of the gateway (e.g.
 * `/inference/go/openai/v1`) while the Go listing is served from the gateway
 * root (`/inference/go/v1/models`), so the protocol segment is dropped and the
 * endpoint is rebuilt as `<gateway root>/v1/models` — the same shape
 * `deriveLiveEndpoint` accepts from a catalog base URL.
 */
export function buildLiveModelsEndpoint(value: unknown): string | undefined {
  const base = parseBaseUrl(value);
  if (base === undefined) return undefined;
  const url = new URL(base);
  const root = GATEWAY_ROOTS.find(
    (candidate) =>
      url.pathname === candidate || url.pathname.startsWith(`${candidate}/`),
  );
  if (root === undefined) return undefined;
  url.pathname = `${root}/v1/models`;
  return url.href;
}
