import { readEnv, type Env } from "./cms";

/**
 * The origin a request REALLY arrived on — for decisions about where it came
 * from (is this our own form posting, or another site's?).
 *
 * Not `context.url.origin`, which is wrong twice on a deployed Node server:
 *   scheme  a TLS-terminating proxy (Cloudflare, nginx, a load balancer) forwards
 *           plain HTTP, so it says http:// while the browser sends https://
 *   host    Astro trusts no Host header it was not told about at build time
 *           (`security.allowedDomains`), and says localhost:<port> instead
 * Either one made every form post answer 403 "Cross-site POST form submissions
 * are forbidden".
 *
 * So the host is the request's own Host header: a browser sets it from the
 * address it is calling, and a page on another site cannot change it. Never
 * `x-forwarded-host`, which would let anyone able to reach this app directly
 * name it. The scheme comes from `x-forwarded-proto`; the worst a spoofed value
 * achieves is claiming a scheme the site is already reachable on.
 */
export function requestOrigin(context: { url: URL; request: Request }): string {
  // First value only: a chain through two proxies reads "https, http".
  const forwarded = context.request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const scheme = forwarded === "https" || forwarded === "http" ? forwarded : context.url.protocol.replace(":", "");
  const host = context.request.headers.get("host") ?? "";
  // Only a plain host and port: "a@b" or "a/b" would parse as another host.
  return originOf(/^[\w.[\]:-]+$/.test(host) ? `${scheme}://${host}` : "") ?? `${scheme}://${context.url.host}`;
}

/**
 * Is `origin` (a browser's Origin header) this site?
 *
 * PUBLIC_SITE_URL counts too: some proxies replace the Host header with an
 * internal name, and then only the deployer knows what the browser called.
 */
export function isOwnOrigin(origin: string | null, context: { url: URL; request: Request }, env?: Env): boolean {
  if (!origin || origin === "null") return false;
  return origin === requestOrigin(context) || origin === originOf(readEnv(env, "PUBLIC_SITE_URL") ?? "");
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
