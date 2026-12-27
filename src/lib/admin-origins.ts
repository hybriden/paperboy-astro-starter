import { readEnv, type Env } from "./cms";

/**
 * The CMS admins allowed to frame this site's preview (ADMIN_ORIGINS, comma
 * separated). Used twice, and both must agree: as `frame-ancestors` in the
 * middleware, and as the origins the on-page-editing bridge accepts messages
 * from. Empty means neither is restricted, and the bridge says so on the console.
 *
 * Entries that are not plain http(s) origins are dropped, so a typo cannot
 * inject another directive into the CSP header.
 */
export function adminOrigins(env: Env): string[] {
  return (readEnv(env, "ADMIN_ORIGINS") ?? "").split(",").flatMap((entry) => {
    try {
      const url = new URL(entry.trim());
      return url.protocol === "https:" || url.protocol === "http:" ? [url.origin] : [];
    } catch {
      return [];
    }
  });
}
