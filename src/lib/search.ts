import type { Delivered } from "@paperboycms/client";
import { cms, config, fetchStartPageId, type Env } from "./cms";
import { firstStr, type Data } from "./values";

/**
 * Site search, answered by the CMS (`/delivery/search`): published pages only,
 * words stemmed in the page's language, and the last word matched as a prefix so
 * "conten" already finds "content".
 */
export interface SearchHit {
  href: string;
  title: string;
  text: string;
}

export interface SearchResult {
  hits: SearchHit[];
  /** The CMS did not answer. Not the same as "nothing found", so the page says which. */
  failed: boolean;
}

/** One page of results. The CMS reports no total beyond what it returns. */
export const SEARCH_LIMIT = 50;
const MAX_QUERY = 200;

/** `?q=` as typed, trimmed to something worth asking about. */
export const searchQuery = (url: URL): string =>
  (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);

export async function searchSite(env: Env, query: string, preview = false): Promise<SearchResult> {
  if (!query) return { hits: [], failed: false };
  try {
    const [{ items }, startId] = await Promise.all([
      cms(env, preview).search(query, { limit: SEARCH_LIMIT, locale: config(env).locale || undefined }),
      fetchStartPageId(env),
    ]);
    return { hits: items.flatMap((item) => toHit(item, startId)), failed: false };
  } catch {
    return { hits: [], failed: true };
  }
}

function toHit(item: Delivered, startId: string | null): SearchHit[] {
  const data = (item.data ?? {}) as Data;
  // No URL: the page or one above it is unpublished. noIndex: the editor asked
  // for it not to be found, the same rule sitemap.xml follows.
  if (!item.urlPath || data.noIndex === true) return [];
  return [
    {
      // The start page is canonically "/", not its own slug.
      href: item.documentId === startId ? "/" : item.urlPath,
      title: firstStr(data, ["teaserTitle", "heading", "title"]) || item.name,
      text: firstStr(data, ["teaserText", "intro", "summary"]) || item.seo?.description || "",
    },
  ];
}
