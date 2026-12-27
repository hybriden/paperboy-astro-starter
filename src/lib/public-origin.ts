import { readEnv, type Env } from "./cms";
import { requestOrigin } from "./request-origin";

/**
 * The origin this site is PUBLISHED on — for URLs the site says about itself.
 *
 * Not `Astro.url.origin`: on a deployed Node server that has the wrong scheme and
 * the wrong host (see `requestOrigin`), and this site has advertised both
 * `http://…` and `https://localhost:4321/…` in its canonical tag, `og:url` and
 * every `sitemap.xml` entry because of it.
 *
 * Order, most explicit first:
 *   1. PUBLIC_SITE_URL — set it and nothing is guessed. Read at RUNTIME, so one
 *      image serves any environment; that is this app's whole configuration
 *      story and a build-time `site` in astro.config.mjs would break it.
 *   2. Astro's own `site`, if the deployer set it at build time.
 *   3. The request: its Host header, and the scheme from `x-forwarded-proto`.
 *
 * A different question from `requestOrigin`, and not interchangeable with it:
 * this one answers "what do we call ourselves", so a deployer's configured value
 * wins. The same-origin checks ask `isOwnOrigin` instead.
 */
export function publicOrigin(
  context: { site?: URL | undefined; url: URL; request: Request },
  env?: Env,
): string {
  const configured = readEnv(env, "PUBLIC_SITE_URL");
  if (configured) return trim(configured);

  if (context.site) return trim(context.site.origin);

  return trim(requestOrigin(context));
}

function trim(origin: string): string {
  return origin.replace(/\/+$/, "");
}
