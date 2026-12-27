import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, describe, expect, it, vi } from "vitest";
import Base from "./Base.astro";

const seo = {
  title: "Contact",
  description: null,
  canonicalPath: "/contact",
  robots: "index, follow",
  og: { title: "Contact", description: null, type: "website", siteName: "Nordlys", image: null },
  twitter: { card: "summary" },
  breadcrumb: [],
  jsonLd: { "@context": "https://schema.org", "@type": "WebPage", name: "</script><script>alert(1)</script>" },
  jsonLdParts: [{ "@context": "https://schema.org", "@type": "FAQPage" }],
};

const render = async (props: Record<string, unknown> = {}) =>
  (await AstroContainer.create()).renderToString(Base as never, { props: { seo, ...props } });

const nodes = (html: string) =>
  [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]!));

/** A CMS whose SiteSettings is typed as an Organization. */
const stubCms = () => {
  vi.stubEnv("PAPERBOY_API_URL", "http://cms.test");
  vi.stubEnv("PAPERBOY_PUBLIC_KEY", "pk_live_test");
  vi.stubEnv("PAPERBOY_PREVIEW_KEY", "prv_test");
  vi.stubGlobal("fetch", async (input: string | URL | Request) =>
    String(input).includes("SiteSettings")
      ? Response.json({ data: {}, jsonLd: { "@context": "https://schema.org", "@type": "Organization", name: "Nordlys" } })
      : new Response("{}", { status: 404 }),
  );
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Base: structured data", () => {
  it("renders the site's identity, the page's node and its blocks' nodes", async () => {
    stubCms();
    expect(nodes(await render()).map((n) => n["@type"])).toEqual(["Organization", "WebPage", "FAQPage"]);
  });

  it("does not let a page title close the script element", async () => {
    stubCms();
    const html = await render();
    expect(html).not.toContain("<script>alert(1)");
    expect(nodes(html)[1].name).toBe(seo.jsonLd.name);
  });
});

describe("Base: the preview bridge", () => {
  it("is told which admins to trust, in preview only", async () => {
    stubCms();
    vi.stubEnv("ADMIN_ORIGINS", "https://cms.example.com, https://staging-cms.example.com/");
    expect(await render({ preview: true })).toContain(
      'data-admin-origins="https://cms.example.com,https://staging-cms.example.com"',
    );
    expect(await render()).not.toContain("pb-edit-root");
  });
});
