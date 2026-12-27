import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Search from "../pages/search.astro";
import Results from "../pages/search/results.astro";
import { liveQuery } from "./live-search";
import { PAGE_SIZE, SEARCH_LIMIT, search, searchHref, searchInput } from "./search";

const page = (documentId: string, data: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  documentId,
  type: "ArticlePage",
  kind: "page",
  locale: "en",
  name: `Name of ${documentId}`,
  urlPath: `/${documentId}` as string | null,
  data,
  seo: null,
  ...over,
});
type Page = ReturnType<typeof page>;
const person = (id: string) => page(id, {}, { type: "PersonPage" });
const articles = (n: number) => Array.from({ length: n }, (_, i) => page(`a${i}`, {}, { lastmod: String(1000 + i) }));

const plain = (segments: { text: string }[]) => segments.map((s) => s.text).join("");

let host = 0;
/** A CMS holding `items`, all of which match every search; returns the search URLs it was asked for. */
function stubCms(items: Page[], status = 200) {
  // `cms()` memoizes clients per URL and each captures fetch, so every test gets its own host.
  vi.stubEnv("PAPERBOY_API_URL", `http://cms${++host}.test`);
  const asked: URL[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (status !== 200) return Response.json({ message: "down" }, { status });
    if (url.pathname.endsWith("/delivery/search")) {
      asked.push(url);
      const type = url.searchParams.get("type");
      const found = type ? items.filter((i) => i.type === type) : items;
      return Response.json({ items: found.slice(0, Number(url.searchParams.get("limit"))), total: 0 });
    }
    if (url.pathname.endsWith("/delivery/pages")) {
      return Response.json({ pages: items.map((i) => ({ ...i, noIndex: i.data.noIndex === true })) });
    }
    if (url.pathname.includes("start")) return Response.json(page("home"));
    return Response.json({ message: "none" }, { status: 404 });
  });
  return asked;
}

/** The service, asked the way the address asks it. */
const ask = (qs = "") => search(undefined, searchInput(new URL(`http://site.test/search${qs}`)));
const hrefs = async (qs = "") => (await ask(qs)).hits.map((h) => h.href);
const filters = async (qs = "") => (await ask(qs)).filters.map((f) => [f.key, f.count, f.active]);

const respond = async (path: string, component: unknown = Search) =>
  (await AstroContainer.create()).renderToResponse(component as never, { request: new Request(`http://site.test${path}`), partial: false });
const html = async (path: string, component?: unknown) => (await respond(path, component)).text();

beforeEach(() => {
  vi.stubEnv("PAPERBOY_PUBLIC_KEY", "pk_live_test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the address", () => {
  it("defaults to no query, All, page one, and survives nonsense", () => {
    const nothing = { query: "", filter: null, page: 1 };
    expect(searchInput(new URL("http://site.test/search"))).toEqual(nothing);
    expect(searchInput(new URL("http://site.test/search?q=%20&in=nonsense&page=-3"))).toEqual(nothing);
  });

  it("leaves out what is default", () => {
    expect(searchHref({ query: "", filter: "" })).toBe("/search");
    expect(searchHref({ query: "a b", filter: "people", page: 2 })).toBe("/search?q=a+b&in=people&page=2");
  });
});

describe.each([["without a query", ""], ["with a query", "&q=x"]])("the same answer %s", (_, q) => {
  it("gives a page at a time, with the total", async () => {
    stubCms(articles(PAGE_SIZE + 3));
    const first = await ask(`?${q}`);
    expect([first.hits.length, first.total, first.page, first.pages]).toEqual([PAGE_SIZE, PAGE_SIZE + 3, 1, 2]);
    const second = await ask(`?page=2${q}`);
    expect([second.hits.length, second.page]).toEqual([3, 2]);
    expect((await ask(`?page=99${q}`)).page).toBe(2);
  });

  it("offers the kinds there are, with counts", async () => {
    stubCms([page("a"), page("b"), person("p"), page("z", {}, { type: "HomeMadePage" })]);
    expect(await filters(`?${q}`)).toEqual([["", 4, true], ["articles", 2, false], ["people", 1, false]]);
  });

  it("filters", async () => {
    stubCms([page("a"), person("p")]);
    expect(await hrefs(`?in=people${q}`)).toEqual(["/p"]);
    expect(await filters(`?in=people${q}`)).toEqual([["", 2, false], ["articles", 1, false], ["people", 1, true]]);
  });

  it("offers nothing when there is only one kind", async () => {
    stubCms([page("a"), page("b")]);
    expect(await filters(`?${q}`)).toEqual([]);
  });

  it("leaves out pages without a URL and pages marked noIndex, and links the start page to /", async () => {
    stubCms([page("home"), page("a", {}, { urlPath: null }), page("b", { noIndex: true })]);
    expect(await hrefs(`?${q}`)).toEqual(["/"]);
  });

  it("says when the CMS is down", async () => {
    stubCms([], 500);
    expect((await ask(`?${q}`)).failed).toBe(true);
  });
});

describe("without a query", () => {
  it("lists every page, latest updated first, in one language, and searches for nothing", async () => {
    const asked = stubCms([page("old", {}, { lastmod: "2026-01-01" }), page("new", {}, { lastmod: "2026-02-01" }), page("nb", {}, { locale: "nb" })]);
    expect(await hrefs()).toEqual(["/new", "/old"]);
    expect(asked).toEqual([]);
  });
});

describe("with a query", () => {
  it("shows the teaser when a page has one", async () => {
    stubCms([page("a", { heading: "Long heading", teaserTitle: "Short", teaserText: "Why" })]);
    const [hit] = (await ask("?q=x")).hits;
    expect([hit!.title, plain(hit!.text)]).toEqual(["Short", "Why"]);
  });

  it("puts pages named for the words first, else keeps the CMS's order", async () => {
    stubCms([page("a", { heading: "About us" }), page("b", { heading: "Services" }), page("c", { heading: "Content operations" })]);
    expect(await hrefs("?q=conten")).toEqual(["/c", "/a", "/b"]);
  });

  it("searches once, in the configured language", async () => {
    vi.stubEnv("PAPERBOY_LOCALE", "nb");
    const asked = stubCms([page("a"), person("p")]);
    await ask("?q=to%20%20ord&in=people");
    expect(asked.map((u) => [u.searchParams.get("q"), u.searchParams.get("locale")])).toEqual([["to ord", "nb"]]);
  });

  it("past the CMS's limit: asks for the chosen type itself, and gives no counts", async () => {
    stubCms([...articles(SEARCH_LIMIT), person("p")]);
    const all = await ask("?q=x");
    expect([all.total, all.atLeast]).toEqual([SEARCH_LIMIT, true]);
    expect(all.filters.every((f) => f.count === null)).toBe(true);
    const people = await ask("?q=x&in=people");
    expect([people.hits.map((h) => h.href), people.atLeast]).toEqual([["/p"], false]);
  });
});

describe("/search", () => {
  it("opens on every page, under All, ready to type", async () => {
    stubCms([...articles(PAGE_SIZE), person("p")]);
    const out = await html("/search");
    expect(out).toContain(`${PAGE_SIZE + 1} pages, latest updated first`);
    expect(out).toMatch(/aria-current="true"[^>]*>\s*All/);
    expect(out).toMatch(/<input[^>]*name="q"[^>]*autofocus/);
    expect(out).toMatch(/<a[^>]*href="\/search\?page=2"[^>]*>Next/);
  });

  it("shows the hits, keeps the query in the box, and stays out of search engines", async () => {
    stubCms([page("a", { heading: "Design systems" })]);
    const out = await html("/search?q=design");
    expect(out).toContain('href="/a"');
    expect(out).toContain("1 result for “design”");
    expect(out).toMatch(/<input[^>]*name="q"[^>]*value="design"/);
    expect(out).toContain('content="noindex, follow"');
  });

  it("keeps the chosen filter, and a way out, when it has no match", async () => {
    stubCms([page("a")]);
    const out = await html("/search?q=x&in=people");
    expect(out).toContain("Nothing in People matches “x”.");
    expect(out).toMatch(/<a href="\/search\?q=x"[^>]*data-search-filter\b/);
    expect(out).toMatch(/aria-current="true"[^>]*>\s*People/);
    expect(out).toMatch(/<input type="hidden" name="in" value="people"/);
  });

  it("shows and marks the words that matched, without trusting them as HTML", async () => {
    stubCms([page("a", { heading: "T", intro: "I", quote: "<b>design</b> wins" }, { fieldTypes: { heading: "text", intro: "text", quote: "text" } })]);
    expect(await html("/search?q=design")).toMatch(/&lt;b&gt;<mark[^>]*>design<\/mark>&lt;\/b&gt; wins/);
  });

  it("escapes what the visitor typed", async () => {
    stubCms([]);
    const out = await html(`/search?q=${encodeURIComponent('"><img src=x onerror=alert(1)>')}`);
    expect(out).toContain("Nothing matches");
    expect(out).not.toContain('"><img src=x');
  });

  it("says search is down, with a 503, rather than claiming nothing was found", async () => {
    stubCms([], 500);
    const res = await respond("/search?q=design");
    expect(res.status).toBe(503);
    const out = await res.text();
    expect(out).toContain("not available right now");
    expect(out).not.toContain("Nothing matches");
  });
});

describe("live search", () => {
  it("starts at three characters, not counting stray spaces", () => {
    expect(["", "de", " de ", "d  e"].map(liveQuery)).toEqual(["", "", "", "d e"]);
    expect(liveQuery(" design  systems ")).toBe("design systems");
  });

  it("gets the same results as the page, without the page around them", async () => {
    stubCms([page("a", { heading: "Design systems" })]);
    const res = await respond("/search/results?q=des", Results);
    const out = await res.text();
    expect(res.headers.get("x-search-results")).toBe("1");
    expect(out).toContain('href="/a"');
    expect(out).toContain("1 result for");
    expect(out).not.toMatch(/<(header|form|main)\b/);
  });

  it("passes on that the CMS is down, marked as our own message", async () => {
    stubCms([], 500);
    const res = await respond("/search/results?q=des", Results);
    expect(res.status).toBe(503);
    expect(res.headers.get("x-search-results")).toBe("1");
    expect(await res.text()).toContain("not available right now");
  });
});
