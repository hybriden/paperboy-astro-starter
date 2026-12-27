import { createServer, request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { APIContext } from "astro";
import { createRequest } from "astro/app/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../middleware";
import { publicOrigin } from "./public-origin";

/**
 * The site under a real hostname, through Astro's own Node request handling.
 *
 * Astro trusts no Host header it has not been told about and builds the URL as
 * `http://localhost:<port>` instead. On localhost that happens to be right, which
 * is how every form post on a real domain could answer 403, and every sitemap
 * entry say localhost, with all tests green. So nothing here fakes the URL.
 */
async function arrive(headers: Record<string, string>, method = "POST"): Promise<APIContext> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const incoming = new Promise<IncomingMessage>((got) => server.once("request", (req, res) => { res.end(); got(req); }));
  request({ port, host: "127.0.0.1", path: "/api/submit", method, headers }).on("error", () => undefined).end();
  const req = createRequest(await incoming, { skipBody: true, port: 4321 } as Parameters<typeof createRequest>[1]);
  server.close();
  const cookies = { get: () => undefined, set: () => undefined, delete: () => undefined };
  return { request: req, url: new URL(req.url), locals: {}, cookies, isPrerendered: false } as unknown as APIContext;
}

const post = async (headers: Record<string, string>) => {
  const context = await arrive({ "content-type": "application/x-www-form-urlencoded", ...headers });
  return ((await onRequest(context, async () => new Response("ok"))) as Response).status;
};

afterEach(() => vi.unstubAllEnvs());

describe("behind a proxy on a real domain", () => {
  const proxied = { host: "www.example.com", "x-forwarded-proto": "https" };

  it("accepts the site's own form posts", async () => {
    expect(await post({ ...proxied, origin: "https://www.example.com" })).toBe(200);
  });

  it("refuses other sites, a forged forwarded host, localhost and no origin", async () => {
    expect(await post({ ...proxied, origin: "https://evil.example" })).toBe(403);
    expect(await post({ ...proxied, origin: "https://evil.example", "x-forwarded-host": "evil.example" })).toBe(403);
    expect(await post({ ...proxied, origin: "https://localhost:4321" })).toBe(403);
    expect(await post({ ...proxied, origin: "null" })).toBe(403);
    expect(await post(proxied)).toBe(403);
  });

  it("calls itself by that domain", async () => {
    expect(publicOrigin(await arrive(proxied, "GET"))).toBe("https://www.example.com");
  });
});

describe("other ways to reach it", () => {
  it("works directly, with a port and without a proxy", async () => {
    expect(await post({ host: "192.168.1.10:8194", origin: "http://192.168.1.10:8194" })).toBe(200);
  });

  it("accepts PUBLIC_SITE_URL when the proxy replaces the Host header", async () => {
    const replaced = { host: "site:4321", origin: "https://www.example.com" };
    expect(await post(replaced)).toBe(403);
    vi.stubEnv("PUBLIC_SITE_URL", "https://www.example.com/");
    expect(await post(replaced)).toBe(200);
    expect(await post({ ...replaced, origin: "https://evil.example" })).toBe(403);
  });

  it("does not choke on a malformed Host", async () => {
    expect(await post({ host: "a b/c@d", origin: "https://evil.example" })).toBe(403);
  });
});
