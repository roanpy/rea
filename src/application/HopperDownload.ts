/** Maximum admitted vendor response bytes, shared by Hopper setup adapters. */
export const HOPPER_DOWNLOAD_BYTES = 100_000_000;

const HOPPER_DOWNLOAD_ORIGIN = "https://www.hopperapp.com";
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const trustedHopperUrl = (input: string, base?: URL): URL | undefined => {
  try {
    const url = base === undefined ? new URL(input) : new URL(input, base);
    return url.protocol === "https:" &&
      url.origin === HOPPER_DOWNLOAD_ORIGIN &&
      url.username === "" &&
      url.password === ""
      ? url
      : undefined;
  } catch {
    return undefined;
  }
};

const discardResponse = async (response: Response): Promise<void> => {
  try {
    await response.body?.cancel();
  } catch {
    // The body may already be closed; it is never retained across redirects.
  }
};

/** Bound observed response bytes before retaining them, including chunked bodies. */
export const downloadHopperPackage = async (
  url: string,
  options: { readonly signal?: AbortSignal } = {},
): Promise<{ readonly ok: boolean; readonly bytes: Uint8Array }> => {
  const deadline = AbortSignal.timeout(120_000);
  const refused = { ok: false, bytes: new Uint8Array() };
  let currentUrl = trustedHopperUrl(url);
  if (currentUrl === undefined) return refused;

  let redirects = 0;
  while (true) {
    const response = await fetch(currentUrl.href, {
      headers: { accept: "application/json", "user-agent": "rea-installer" },
      redirect: "manual",
      signal:
        options.signal === undefined
          ? deadline
          : AbortSignal.any([options.signal, deadline]),
    });
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      if (
        redirects >= MAX_REDIRECTS ||
        location === null ||
        location.trim() === ""
      ) {
        await discardResponse(response);
        return refused;
      }
      const nextUrl = trustedHopperUrl(location, currentUrl);
      await discardResponse(response);
      if (nextUrl === undefined) return refused;
      currentUrl = nextUrl;
      redirects += 1;
      continue;
    }

    if (
      !response.ok ||
      Number(response.headers.get("content-length")) > HOPPER_DOWNLOAD_BYTES
    ) {
      await discardResponse(response);
      return refused;
    }
    if (response.body === null) return { ok: true, bytes: new Uint8Array() };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done)
          return { ok: true, bytes: Buffer.concat(chunks, bytes) };
        if (chunk.value.byteLength > HOPPER_DOWNLOAD_BYTES - bytes) {
          await reader.cancel();
          return refused;
        }
        chunks.push(chunk.value);
        bytes += chunk.value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
  }
};
