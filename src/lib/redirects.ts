import { matchRedirect, type RedirectManifest } from "@paperboycms/client";
import { cms, config, type Env } from "./cms";

/**
 * Redirect rules, edited in the CMS (Settings → Redirects) and applied here.
 *
 * Paperboy also writes a 301 by itself when a published page is renamed or
 * moved, so without this every rename broke the old URL while the admin said a
 * redirect was in place.
 *
 * Call it only once the CMS has said that NO page answers the path: a rule must
 * never be able to hide a live page.
 */

const MAX_AGE_MS = 60_000;
const EMPTY: RedirectManifest = { version: 1, rules: [] };

interface Entry {
  manifest: RedirectManifest;
  fetchedAt: number;
}

/** Per (url, key), like the clients in cms.ts. */
const manifests = new Map<string, Entry>();

async function manifest(env: Env): Promise<RedirectManifest> {
  const { apiUrl, publicKey } = config(env);
  const key = `${apiUrl}|${publicKey}`;
  const cached = manifests.get(key);
  if (cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached.manifest;
  try {
    const fresh = await cms(env).redirects();
    manifests.set(key, { manifest: fresh, fetchedAt: Date.now() });
    return fresh;
  } catch {
    // A CMS hiccup turns into an ordinary 404 at worst, never a 500.
    return cached?.manifest ?? EMPTY;
  }
}

/**
 * The answer for a path no page has: a redirect, a 410, or null for a plain 404.
 *
 * `report` receives the promise that sends the hit (or the 404) to the CMS, for
 * the counts and the "Not found" list in the admin. It never rejects and must
 * not be awaited.
 */
export async function redirectFor(env: Env, url: URL, report: (sent: Promise<unknown>) => void): Promise<Response | null> {
  const hit = matchRedirect(await manifest(env), url.pathname + url.search);
  report(
    cms(env)
      .reportTraffic(hit ? { redirectHits: [hit.rule.id] } : { notFound: [url.pathname] })
      .catch(() => undefined),
  );
  if (!hit) return null;
  if (!hit.location) return new Response("Gone", { status: 410, headers: { "content-type": "text/plain; charset=utf-8" } });
  // Relative on purpose: behind a TLS-terminating proxy the origin seen here is http://.
  return new Response(null, { status: hit.status, headers: { location: hit.location } });
}
