import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Search from "../pages/search.astro";
import Results from "../pages/search/results.astro";
import { liveQuery } from "./live-search";
import { PAGE_SIZE, SEARCH_LIMIT, searchFilter, searchQuery, searchSite } from "./search";

const page = (documentId: string, data: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  documentId,
  type: "ArticlePage",
  kind: "page",
  name: `Name of ${documentId}`,
  urlPath: `/${documentId}`,
  data,
  seo: null,
  ...over,
});

const plain = (segments: { text: string }[]) => segments.map((s) => s.text).join("");

let host = 0;
let lists: URL[] = [];
/** A CMS answering every search with `items`; returns the search URLs it was asked for. */
function stubCms(items: unknown[], status = 200) {
  // `cms()` memoizes clients per URL and each captures fetch, so every test gets its own host.
  vi.stubEnv("PAPERBOY_API_URL", `http://cms${++host}.test`);
  const asked: URL[] = [];
  lists = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/delivery/search")) {
      asked.push(url);
      const type = url.searchParams.get("type");
      const found = type ? items.filter((i) => (i as { type: string }).type === type) : items;
      return Response.json(status === 200 ? { items: found.slice(0, Number(url.searchParams.get("limit"))), total: 0 } : { message: "down" }, { status });
    }
    if (url.pathname.endsWith("/delivery/pages")) {
      return Response.json({ pages: (items as ReturnType<typeof page>[]).map((i) => ({ locale: "en", ...i, noIndex: i.data.noIndex === true })) });
    }
    const listed = /\/delivery\/content$/.test(url.pathname) ? url.searchParams.get("type") : null;
    if (listed) {
      lists.push(url);
      return Response.json({ items: items.filter((i) => (i as { type: string }).type === listed), total: 0, cv: 1 });
    }
    if (url.pathname.includes("start")) return Response.json(page("home", {}, { locale: "en" }));
    return Response.json({ message: "none" }, { status: 404 });
  });
  return asked;
}

const render = async (path: string, component: unknown = Search) =>
  (await AstroContainer.create()).renderToResponse(component as never, { request: new Request(`http://site.test${path}`), partial: false });

beforeEach(() => {
  vi.stubEnv("PAPERBOY_PUBLIC_KEY", "pk_live_test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("searchSite", () => {
  it("turns pages into hits: the teaser wins, and the start page links to /", async () => {
    stubCms([page("home", { heading: "Welcome" }), page("a", { heading: "Long heading", teaserTitle: "Short", teaserText: "Why" })]);
    const { hits } = await searchSite(undefined, "x");
    expect(hits.map((h) => [h.href, h.title, plain(h.text)])).toEqual([
      ["/", "Welcome", ""],
      ["/a", "Short", "Why"],
    ]);
  });

  it("leaves out pages without a URL and pages marked noIndex", async () => {
    stubCms([page("a", {}, { urlPath: null }), page("b", { noIndex: true }), page("c", {})]);
    expect((await searchSite(undefined, "x")).hits.map((h) => h.title)).toEqual(["Name of c"]);
  });

  it("puts pages named for the words first, else keeps the CMS's order", async () => {
    stubCms([page("a", { heading: "About us" }), page("b", { heading: "Services" }), page("c", { heading: "Content operations" })]);
    expect((await searchSite(undefined, "conten")).hits.map((h) => h.href)).toEqual(["/c", "/a", "/b"]);
  });

  it("asks the CMS nothing for an empty query", async () => {
    const asked = stubCms([]);
    expect(searchQuery(new URL("http://site.test/search?q=%20%20"))).toBe("");
    expect(await searchSite(undefined, "")).toMatchObject({ hits: [], failed: false, filters: [] });
    expect(asked).toEqual([]);
  });

  it("searches in the configured language", async () => {
    vi.stubEnv("PAPERBOY_LOCALE", "nb");
    const asked = stubCms([]);
    await searchSite(undefined, "to ord");
    expect(asked[0]!.searchParams.get("locale")).toBe("nb");
    expect(asked[0]!.searchParams.get("q")).toBe("to ord");
  });
});

describe("filters", () => {
  const person = (id: string) => page(id, {}, { type: "PersonPage" });
  const at = (qs: string) => searchFilter(new URL(`http://site.test/search?q=x${qs}`));

  it("offers the kinds that were found, with counts, and leaves out the rest", async () => {
    stubCms([page("a", {}), page("b", {}), person("p"), page("z", {}, { type: "HomeMadePage" }), page("n", { noIndex: true })]);
    const { filters } = await searchSite(undefined, "x");
    expect(filters.map((f) => [f.key, f.count, f.active])).toEqual([["", 4, true], ["articles", 2, false], ["people", 1, false]]);
  });

  it("offers nothing when there is only one kind to choose", async () => {
    stubCms([page("a", {}), page("b", {})]);
    expect((await searchSite(undefined, "x")).filters).toEqual([]);
  });

  it("filters without asking the CMS again, and treats an unknown filter as All", async () => {
    const asked = stubCms([page("a", {}), person("p")]);
    const { hits, filters } = await searchSite(undefined, "x", { filter: at("&in=people") });
    expect(hits.map((h) => h.href)).toEqual(["/p"]);
    expect(filters.find((f) => f.active)?.key).toBe("people");
    expect(asked).toHaveLength(1);
    expect(at("&in=nonsense")).toBeNull();
  });

  it("past the CMS's limit: asks for the chosen type itself, and gives no counts", async () => {
    stubCms([...Array.from({ length: SEARCH_LIMIT }, (_, i) => page(`a${i}`, {})), person("p")]);
    const all = await searchSite(undefined, "x");
    expect(all.more).toBe(true);
    expect(all.filters.every((f) => f.count === null)).toBe(true);
    const people = await searchSite(undefined, "x", { filter: at("&in=people") });
    expect(people.hits.map((h) => h.href)).toEqual(["/p"]);
    expect(people.more).toBe(false);
  });

  it("can be chosen before a search: only kinds the site has, without counts", async () => {
    const asked = stubCms([page("a", {}), person("p"), page("f", { noIndex: true }, { type: "FaqPage" })]);
    const start = await searchSite(undefined, "");
    expect(start.filters.map((f) => [f.key, f.count, f.active])).toEqual([["", null, true], ["articles", null, false], ["people", null, false]]);
    expect(start.hits.map((h) => h.href)).toEqual(["/a", "/p"]);
    const html = await (await render("/search?in=articles")).text();
    expect(html).toContain('href="/a"');
    expect(html).not.toContain('href="/p"');
    expect(html).toMatch(/1 result\s*in Articles/);
    expect(html).toMatch(/<a href="\/search\?in=people"/);
    expect(lists.map((u) => u.searchParams.get("sort"))).toEqual(["-publishedAt"]);
    expect(asked).toEqual([]);
  });

  it("lists the first page of every page under All, latest updated first, in one language", async () => {
    const many = Array.from({ length: PAGE_SIZE + 3 }, (_, i) =>
      page(`a${i}`, {}, { lastmod: `2026-01-${String(i + 10)}`, description: `About ${i}` }));
    stubCms([...many, page("home", {}, { lastmod: "2026-02-01" }), page("nb", {}, { locale: "nb" }), page("n", { noIndex: true })]);
    const { hits, total } = await searchSite(undefined, "");
    expect(total).toBe(PAGE_SIZE + 4);
    expect(hits).toHaveLength(PAGE_SIZE);
    expect([hits[0]!.href, hits[1]!.href, plain(hits[1]!.text)]).toEqual(["/", "/a14", "About 14"]);
    expect(await (await render("/search")).text()).toContain(`Showing ${PAGE_SIZE} of ${PAGE_SIZE + 4} pages, latest updated first`);
  });

  it("keeps the chosen filter, and a way out, when it has no match", async () => {
    stubCms([page("a", {})]);
    const html = await (await render("/search?q=x&in=people")).text();
    expect(html).toContain("Nothing under People matches");
    expect(html).toMatch(/<a href="\/search\?q=x"[^>]*data-search-filter\b/);
    expect(html).toMatch(/aria-current="true"[^>]*>\s*People/);
    expect(html).toMatch(/<input type="hidden" name="in" value="people"/);
  });
});

describe("/search", () => {
  it("shows the hits, keeps the query in the box, and stays out of search engines", async () => {
    stubCms([page("a", { heading: "Design systems" })]);
    const html = await (await render("/search?q=design")).text();
    expect(html).toContain('href="/a"');
    expect(html).toContain("1 result for");
    expect(html).toMatch(/<input[^>]*name="q"[^>]*value="design"/);
    expect(html).toContain('content="noindex, follow"');
  });

  it("shows and marks the words that matched, without trusting them as HTML", async () => {
    stubCms([page("a", { heading: "T", intro: "I", quote: "<b>design</b> wins" }, { fieldTypes: { heading: "text", intro: "text", quote: "text" } })]);
    const html = await (await render("/search?q=design")).text();
    expect(html).toMatch(/&lt;b&gt;<mark[^>]*>design<\/mark>&lt;\/b&gt; wins/);
  });

  it("escapes what the visitor typed", async () => {
    stubCms([]);
    const html = await (await render(`/search?q=${encodeURIComponent('"><img src=x onerror=alert(1)>')}`)).text();
    expect(html).toContain("Nothing matches");
    expect(html).not.toContain('"><img src=x');
  });

  it("says search is down, with a 503, rather than claiming nothing was found", async () => {
    stubCms([], 500);
    const res = await render("/search?q=design");
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain("not available right now");
    expect(html).not.toContain("Nothing matches");
  });
});

describe("live search", () => {
  it("starts at three characters, not counting stray spaces", () => {
    expect(["", "de", " de ", "d  e"].map(liveQuery)).toEqual(["", "", "", "d e"]);
    expect(liveQuery(" design  systems ")).toBe("design systems");
  });

  it("gets the same results as the page, without the page around them", async () => {
    stubCms([page("a", { heading: "Design systems" })]);
    const res = await render("/search/results?q=des", Results);
    const html = await res.text();
    expect(res.headers.get("x-search-results")).toBe("1");
    expect(html).toContain('href="/a"');
    expect(html).toContain("1 result for");
    expect(html).not.toMatch(/<(header|form|main)\b/);
  });

  it("passes on that the CMS is down, marked as our own message", async () => {
    stubCms([], 500);
    const res = await render("/search/results?q=des", Results);
    expect(res.status).toBe(503);
    expect(res.headers.get("x-search-results")).toBe("1");
    expect(await res.text()).toContain("not available right now");
  });
});
