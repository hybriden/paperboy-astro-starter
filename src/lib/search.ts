import type { Delivered } from "@paperboycms/client";
import { cms, config, fetchStartPageId, type Env } from "./cms";
import { excerpt, highlight, passages, searchWords, wordsFound, type Segment } from "./search-text";
import { firstStr, type Data } from "./values";

/**
 * Site search, answered by the CMS (`/delivery/search`): published pages only,
 * words stemmed in the page's language, and the last word matched as a prefix so
 * "conten" already finds "content".
 */
export interface SearchHit {
  href: string;
  title: string;
  text: Segment[];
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
    const words = searchWords(query);
    // The CMS ranks by how often the words occur, wherever they are. A page NAMED
    // for them is what most people want, so those go first, in the CMS's order.
    const inTitle = (item: Delivered) => wordsFound(titleOf(item), words);
    const ranked = [...items].sort((a, b) => inTitle(b) - inTitle(a));
    return { hits: ranked.flatMap((item) => toHit(item, startId, words)), failed: false };
  } catch {
    return { hits: [], failed: true };
  }
}

const titleOf = (item: Delivered): string =>
  firstStr((item.data ?? {}) as Data, ["teaserTitle", "heading", "title"]) || item.name;

function toHit(item: Delivered, startId: string | null, words: string[]): SearchHit[] {
  const data = (item.data ?? {}) as Data;
  // No URL: the page or one above it is unpublished. noIndex: the editor asked
  // for it not to be found, the same rule sitemap.xml follows.
  if (!item.urlPath || data.noIndex === true) return [];
  const summary = firstStr(data, ["teaserText", "intro", "summary"]) || item.seo?.description || "";
  const title = titleOf(item);
  const body = passages(data, item.fieldTypes).filter((text) => text !== title);
  return [
    {
      // The start page is canonically "/", not its own slug.
      href: item.documentId === startId ? "/" : item.urlPath,
      title,
      text: highlight(excerpt(summary, body, words), words),
    },
  ];
}
