import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rule = { id: 1, from: "/old", match: "exact", to: "/new", status: 301, keepQuery: true };
const rules = [
  rule,
  { ...rule, id: 2, from: "/gone", to: null, status: 410 },
  { ...rule, id: 3, from: "/blog", match: "prefix", to: "/journal", status: 308 },
];

/** A CMS that serves the rules above and records what is reported to it. */
function stubCms(opts: { failRules?: () => boolean } = {}) {
  const reports: unknown[] = [];
  let manifestReads = 0;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith("/delivery/traffic")) {
      reports.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 204 });
    }
    manifestReads++;
    if (opts.failRules?.()) return new Response("down", { status: 503 });
    return Response.json({ version: 1, rules });
  });
  return { reports, reads: () => manifestReads };
}

async function ask(path: string) {
  const { redirectFor } = await import("./redirects");
  const sent: Promise<unknown>[] = [];
  const res = await redirectFor(undefined, new URL(path, "http://site.test"), (p) => sent.push(p));
  await Promise.all(sent);
  return res;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("PAPERBOY_API_URL", "http://cms.test");
  vi.stubEnv("PAPERBOY_PUBLIC_KEY", "pk_live_test");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("redirectFor", () => {
  it("answers a renamed page's old URL with the rule, query kept, and counts the hit", async () => {
    const { reports } = stubCms();
    const res = await ask("/old?utm=x");
    expect(res?.status).toBe(301);
    expect(res?.headers.get("location")).toBe("/new?utm=x");
    expect(reports).toEqual([{ redirectHits: [1] }]);
  });

  it("carries the rest of the path over for a prefix rule, and never leaves the site", async () => {
    stubCms();
    expect((await ask("/blog/a-post"))?.headers.get("location")).toBe("/journal/a-post");
    expect((await ask("/blog/%5Cevil.example"))?.headers.get("location")).toMatch(/^\/journal\//);
  });

  it("answers 410 for a page that is gone for good", async () => {
    stubCms();
    expect((await ask("/gone"))?.status).toBe(410);
  });

  it("reports the path alone, without its query, when no rule matches", async () => {
    const { reports } = stubCms();
    expect(await ask("/nope?email=a@b.co")).toBeNull();
    expect(reports).toEqual([{ notFound: ["/nope"] }]);
  });

  it("reads the rules once a minute, and keeps the last good ones while the CMS is down", async () => {
    vi.useFakeTimers();
    let down = false;
    const { reads } = stubCms({ failRules: () => down });
    await ask("/old");
    await ask("/old");
    expect(reads()).toBe(1);
    down = true;
    vi.advanceTimersByTime(61_000);
    expect((await ask("/old"))?.status).toBe(301);
    expect(reads()).toBe(2);
  });

  it("is a plain 404 when the rules cannot be read at all", async () => {
    stubCms({ failRules: () => true });
    expect(await ask("/old")).toBeNull();
  });
});
