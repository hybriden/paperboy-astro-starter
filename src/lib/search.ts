import type { Delivered } from "@paperboycms/client";
import { cms, config, fetchPageInventory, type Env } from "./cms";
import { excerpt, highlight, passages, searchWords, wordsFound, type Segment } from "./search-text";
import { SEARCH_FILTERS, type SearchFilter } from "./search-filters";
import { firstStr, type Data } from "./values";

/**
 * The site's search, as one question with one kind of answer.
 *
 *   in   a query, a filter and a page number, each of them optional
 *   out  one page of results, how many there are, and the filters with counts
 *
 * No query means every page, latest updated first. No filter means All. So the
 * search page opens on `{ query: "", filter: null, page: 1 }`, and nothing in it
 * is a special case.
 */
export interface SearchInput {
  query: string;
  /** Null is All. */
  filter: SearchFilter | null;
  page: number;
}

export interface SearchResult {
  hits: SearchHit[];
  total: number;
  /** The CMS stopped counting at SEARCH_LIMIT, so there may be more than `total`. */
  atLeast: boolean;
  page: number;
  pages: number;
  /** All first. Empty when there is nothing to choose between. */
  filters: FilterOption[];
  /** The CMS did not answer. Not the same as "nothing found", so the page says which. */
  failed: boolean;
}

export interface SearchHit {
  href: string;
  title: string;
  text: Segment[];
}

export interface FilterOption {
  /** "" is All. */
  key: string;
  label: string;
  active: boolean;
  /** Null when the CMS stopped counting: no number beats a wrong one. */
  count: number | null;
}

/** Results per page. The same as a list page's default. */
export const PAGE_SIZE = 12;
/** The most the CMS gives for one search. */
export const SEARCH_LIMIT = 100;
const MAX_QUERY = 200;

/** `/search?q=…&in=…&page=…`, read. An unknown filter (an old link) means All. */
export function searchInput(url: URL): SearchInput {
  const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  return {
    query: (url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY),
    filter: SEARCH_FILTERS.find((f) => f.key === url.searchParams.get("in")) ?? null,
    page: page > 0 ? page : 1,
  };
}

/** The other way: the address of a search. What is default is left out. */
export function searchHref({ query, filter, page }: { query: string; filter: string; page?: number }): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (filter) params.set("in", filter);
  if (page && page > 1) params.set("page", String(page));
  return params.size ? `/search?${params}` : "/search";
}

export async function search(env: Env, { query, filter, page }: SearchInput, preview = false): Promise<SearchResult> {
  try {
    const found = query ? await matching(env, query, filter, preview) : await everyPage(env);
    const chosen = found.chosen ?? { pages: filter ? found.all.filter((p) => filter.types.includes(p.type)) : found.all, cut: found.cut };
    const pages = Math.max(1, Math.ceil(chosen.pages.length / PAGE_SIZE));
    const current = Math.min(page, pages);
    return {
      hits: chosen.pages.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((p) => p.hit()),
      total: chosen.pages.length,
      atLeast: chosen.cut,
      page: current,
      pages,
      filters: filterOptions(found.all, found.cut, filter),
      failed: false,
    };
  } catch {
    return { hits: [], total: 0, atLeast: false, page: 1, pages: 1, filters: [], failed: true };
  }
}

/** A page that answers the query. Its hit is only worked out when it is shown. */
interface Found {
  type: string;
  hit: () => SearchHit;
}

interface Answer {
  /** Under All, in order. */
  all: Found[];
  /** `all` stops at the CMS's limit. */
  cut: boolean;
  /** The chosen filter's own pages, when they could not be picked from `all`. */
  chosen?: { pages: Found[]; cut: boolean };
}

/** No query: every page in the site's language, latest updated first, from the inventory sitemap.xml uses too. */
async function everyPage(env: Env): Promise<Answer> {
  const [inventory, start] = await Promise.all([fetchPageInventory(env), startPage(env)]);
  const locale = (config(env).locale || start?.locale || "").toLowerCase();
  const all = inventory
    .filter((p) => !p.noIndex && p.urlPath && (!locale || p.locale.toLowerCase() === locale))
    .sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""))
    .map((p) => ({
      type: p.type,
      hit: () => ({
        href: p.documentId === start?.documentId ? "/" : p.urlPath,
        title: p.name,
        text: highlight(excerpt(p.description ?? "", [], []), []),
      }),
    }));
  return { all, cut: false };
}

/**
 * A query: answered by the CMS (`/delivery/search`). Published pages only, words
 * stemmed in the page's language, and the last word matched as a prefix, so
 * "conten" already finds "content".
 */
async function matching(env: Env, query: string, filter: SearchFilter | null, preview: boolean): Promise<Answer> {
  const ask = async (type?: string) =>
    (await cms(env, preview).search(query, { type, limit: SEARCH_LIMIT, locale: config(env).locale || undefined })).items;
  const [items, start] = await Promise.all([ask(), startPage(env)]);
  const words = searchWords(query);

  const toFound = (some: Delivered[]): Found[] => {
    // The CMS ranks by how often the words occur, wherever they are. A page NAMED
    // for them is what most people want, so those go first, in the CMS's order.
    const inTitle = (item: Delivered) => wordsFound(titleOf(item), words);
    return some
      .filter(isFindable)
      .sort((a, b) => inTitle(b) - inTitle(a))
      .map((item) => ({ type: item.type, hit: () => toHit(item, start?.documentId, words) }));
  };

  const cut = items.length >= SEARCH_LIMIT;
  if (!cut || !filter) return { all: toFound(items), cut };
  // The CMS stopped at its limit, so the rest of the chosen types has to be asked for.
  const perType = await Promise.all(filter.types.map(ask));
  return { all: toFound(items), cut, chosen: { pages: toFound(perType.flat()), cut: perType.some((t) => t.length >= SEARCH_LIMIT) } };
}

const startPage = (env: Env) => cms(env).startPage({ populate: 0, locale: config(env).locale || undefined });

/** Only the filters that lead somewhere, plus the chosen one, which must not vanish while typing. */
function filterOptions(all: Found[], cut: boolean, chosen: SearchFilter | null): FilterOption[] {
  const options = SEARCH_FILTERS.map((f) => ({
    key: f.key,
    label: f.label,
    active: f === chosen,
    count: cut ? null : all.filter((p) => f.types.includes(p.type)).length,
  })).filter((o) => o.active || o.count !== 0);
  // One kind only: nothing to choose between.
  if (!chosen && options.length < 2) return [];
  return [{ key: "", label: "All", active: !chosen, count: cut ? null : all.length }, ...options];
}

/**
 * No URL: the page or one above it is unpublished. noIndex: the editor asked for
 * it not to be found, the same rule sitemap.xml follows.
 */
const isFindable = (item: Delivered): boolean => !!item.urlPath && (item.data as Data | null)?.noIndex !== true;

const titleOf = (item: Delivered): string =>
  firstStr((item.data ?? {}) as Data, ["teaserTitle", "heading", "title"]) || item.name;

function toHit(item: Delivered, startId: string | undefined, words: string[]): SearchHit {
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
