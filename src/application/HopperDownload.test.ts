import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadHopperPackage } from "./HopperDownload.js";

const RELEASE_URL =
  "https://www.hopperapp.com:443/downloader/public/Hopper-6.4.2-Linux-demo.deb";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Hopper package download redirects", () => {
  it("refuses an untrusted initial URL before issuing a request", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadHopperPackage("https://127.0.0.1/admin");

    expect(result).toEqual({ ok: false, bytes: new Uint8Array() });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows an official same-origin release redirect", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: "/downloader/public/Hopper-6.4.2-Linux-demo.deb",
          },
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadHopperPackage(RELEASE_URL);

    expect(result.ok).toBe(true);
    expect([...result.bytes]).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      new URL(RELEASE_URL).href,
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      new URL("/downloader/public/Hopper-6.4.2-Linux-demo.deb", RELEASE_URL)
        .href,
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("revalidates every hop and refuses an internal private address", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "/download/current.deb" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://169.254.169.254/latest/meta-data/" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadHopperPackage(RELEASE_URL);

    expect(result).toEqual({ ok: false, bytes: new Uint8Array() });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["loopback", "https://127.0.0.1/admin"],
    ["private", "https://10.0.0.8/admin"],
    ["link-local", "https://169.254.169.254/latest/meta-data/"],
    ["IPv6 loopback", "https://[::1]/admin"],
    ["non-HTTPS", "http://www.hopperapp.com/downloader/public/file.deb"],
    [
      "credentials",
      "https://user:password@www.hopperapp.com/downloader/public/file.deb",
    ],
    ["unapproved host", "https://cdn.example.test/file.deb"],
  ])("does not follow a %s redirect", async (_kind, location) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadHopperPackage(RELEASE_URL);

    expect(result).toEqual({ ok: false, bytes: new Uint8Array() });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops after the redirect hop limit", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { location: "/downloader/public/redirect-again" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await downloadHopperPackage(RELEASE_URL);

    expect(result).toEqual({ ok: false, bytes: new Uint8Array() });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
