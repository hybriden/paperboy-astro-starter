import type { Delivered } from "@paperboycms/client";
import { cms, config, fetchPageInventory, fetchStartPageId, type Env, type PageInventoryEntry } from "./cms";
import { excerpt, highlight, passages, searchWords, wordsFound, type Segment } from "./search-text";
import { SEARCH_FILTERS, type SearchFilter } from "./search-filters";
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
  /** There may be more than these: the CMS answers with at most SEARCH_LIMIT and no total. */
  more: boolean;
  /** How many pages the site has, when `hits` is only the first of them all. */
  total?: number;
  /** "All" first. Empty when there is nothing to choose between. */
  filters: FilterOption[];
}

export interface FilterOption {
  key: string;
  label: string;
  active: boolean;
  /** Null before a search, and when only the CMS could count them all: no number beats a wrong one. */
  count: number | null;
}

/** The most the CMS gives for one search. */
export const SEARCH_LIMIT = 100;
const MAX_QUERY = 200;
/** How many pages All shows before a search. The same as a list page's default. */
export const PAGE_SIZE = 12;

/** `?q=` as typed, trimmed to something worth asking about. */
export const searchQuery = (url: URL): string =>
  (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);

/** `?in=`, the chosen filter. An unknown one (an old link) means All. */
export const searchFilter = (url: URL): SearchFilter | null =>
  SEARCH_FILTERS.find((f) => f.key === url.searchParams.get("in")) ?? null;

const NOTHING: SearchResult = { hits: [], failed: false, more: false, filters: [] };

export async function searchSite(
  env: Env,
  query: string,
  { preview = false, filter = null }: { preview?: boolean; filter?: SearchFilter | null } = {},
): Promise<SearchResult> {
  if (!query) return browse(env, preview, filter);
  const ask = async (type?: string) =>
    (await cms(env, preview).search(query, { type, limit: SEARCH_LIMIT, locale: config(env).locale || undefined })).items;
  try {
    const [all, startId] = await Promise.all([ask(), fetchStartPageId(env)]);
    const allCut = all.length >= SEARCH_LIMIT;
    const visible = all.filter(isFindable);

    // Everything is here already, so a filter only picks from it. Unless the CMS
    // stopped at the limit: then the rest of that type has to be asked for.
    const perType = filter && allCut ? await Promise.all(filter.types.map(ask)) : null;
    const items = perType ? perType.flat().filter(isFindable) : filter ? visible.filter((i) => filter.types.includes(i.type)) : visible;

    const words = searchWords(query);
    // The CMS ranks by how often the words occur, wherever they are. A page NAMED
    // for them is what most people want, so those go first, in the CMS's order.
    const inTitle = (item: Delivered) => wordsFound(titleOf(item), words);
    const ranked = [...items].sort((a, b) => inTitle(b) - inTitle(a));
    return {
      hits: ranked.map((item) => toHit(item, startId, words)),
      failed: false,
      more: perType ? perType.some((found) => found.length >= SEARCH_LIMIT) : allCut,
      filters: filterOptions(visible, allCut, filter),
    };
  } catch {
    return { ...NOTHING, failed: true };
  }
}

/** Nothing typed yet: the filters to start from, and what the chosen one holds. All holds every page. */
async function browse(env: Env, preview: boolean, filter: SearchFilter | null): Promise<SearchResult> {
  const listType = async (type: string) =>
    (await cms(env, preview).list(type, {
      limit: SEARCH_LIMIT,
      sort: filter?.newestFirst ? "-publishedAt" : "name",
      locale: config(env).locale || undefined,
      populate: 0,
    })).items;
  try {
    const [inventory, start, ...lists] = await Promise.all([
      fetchPageInventory(env),
      cms(env).startPage({ populate: 0, locale: config(env).locale || undefined }).catch(() => null),
      ...(filter?.types ?? []).map(listType),
    ]);
    const startId = start?.documentId ?? null;
    const pages = sitePages(inventory, config(env).locale || start?.locale || "");
    const onSite = new Set(pages.map((p) => p.type));
    const options = SEARCH_FILTERS.filter((f) => f === filter || f.types.some((t) => onSite.has(t)));
    const filters = withAll(options.map((f) => ({ key: f.key, label: f.label, active: f === filter, count: null })), null);
    if (!filter) {
      const hits = pages.slice(0, PAGE_SIZE).map((p) => ({
        href: p.documentId === startId ? "/" : p.urlPath,
        title: p.name,
        text: highlight(excerpt(p.description ?? "", [], []), []),
      }));
      return { hits, failed: false, more: false, total: pages.length, filters };
    }
    const hits = lists.flat().filter(isFindable).map((item) => toHit(item, startId, []));
    // The CMS sorts each type by itself; names have to be sorted together.
    if (!filter.newestFirst) hits.sort((a, b) => a.title.localeCompare(b.title));
    return {
      hits,
      failed: false,
      more: lists.some((found) => found.length >= SEARCH_LIMIT),
      filters,
    };
  } catch {
    return { ...NOTHING, failed: true };
  }
}

/** The pages of one language, the latest updated first. The inventory has every language. */
const sitePages = (inventory: PageInventoryEntry[], locale: string): PageInventoryEntry[] =>
  inventory
    .filter((p) => !p.noIndex && p.urlPath && (!locale || p.locale.toLowerCase() === locale.toLowerCase()))
    .sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""));

/** Only the filters that lead somewhere, plus the chosen one, which must not vanish while typing. */
function filterOptions(items: Delivered[], cut: boolean, chosen: SearchFilter | null): FilterOption[] {
  const options = SEARCH_FILTERS.map((f) => ({
    key: f.key,
    label: f.label,
    active: f === chosen,
    count: cut ? null : items.filter((i) => f.types.includes(i.type)).length,
  })).filter((o) => o.active || o.count !== 0);
  return withAll(options, cut ? null : items.length);
}

function withAll(options: FilterOption[], count: number | null): FilterOption[] {
  const chosen = options.some((o) => o.active);
  // One kind only: nothing to choose between.
  if (!chosen && options.length < 2) return [];
  return [{ key: "", label: "All", active: !chosen, count }, ...options];
}

/**
 * No URL: the page or one above it is unpublished. noIndex: the editor asked for
 * it not to be found, the same rule sitemap.xml follows.
 */
const isFindable = (item: Delivered): boolean => !!item.urlPath && (item.data as Data | null)?.noIndex !== true;

const titleOf = (item: Delivered): string =>
  firstStr((item.data ?? {}) as Data, ["teaserTitle", "heading", "title"]) || item.name;

function toHit(item: Delivered, startId: string | null, words: string[]): SearchHit {
  const data = (item.data ?? {}) as Data;
  const summary = firstStr(data, ["teaserText", "intro", "summary"]) || item.seo?.description || "";
  const title = titleOf(item);
  const body = passages(data, item.fieldTypes).filter((text) => text !== title);
  return {
    // The start page is canonically "/", not its own slug.
    href: item.documentId === startId ? "/" : (item.urlPath ?? "/"),
    title,
    text: highlight(excerpt(summary, body, words), words),
  };
}
