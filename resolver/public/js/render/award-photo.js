const checkInterval = 2000;
const checkTimeout = 3000;

function checkUrl(src) {
  const location = globalThis.location;
  try {
    const url = new URL(src, globalThis.document?.baseURI || location?.href);
    if (url.origin !== location?.origin || !['http:', 'https:'].includes(url.protocol)) return null;
    url.searchParams.set('check', '1');
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

export class AwardPhoto {
  constructor(invalidate) {
    this.invalidate = invalidate;
  }

  get(src) {
    if (src !== this.current?.src) {
      this.clear();
      if (!src || !globalThis.Image) return null;
      const image = new Image();
      const entry = { src, image };
      this.current = entry;
      image.crossOrigin = 'anonymous';
      image.onload = image.onerror = () => {
        if (this.current === entry) this.invalidate();
      };
      image.src = src;
    }
    const image = this.current?.image;
    return image?.complete && image.naturalWidth && image.naturalHeight ? image : null;
  }

  shown() {
    const entry = this.current;
    if (!entry?.image || entry.polling || !globalThis.fetch) return;
    entry.polling = true;
    const url = checkUrl(entry.image.src);
    if (url) void this.check(entry, url);
  }

  async check(entry, url) {
    if (this.current !== entry) return;
    const request = new AbortController();
    entry.request = request;
    entry.timer = setTimeout(() => request.abort(), checkTimeout);
    try {
      const { status } = await fetch(url, { cache: 'no-store', redirect: 'error', signal: request.signal });
      if (this.current === entry && !request.signal.aborted && status === 404) {
        entry.image.onload = entry.image.onerror = null;
        entry.image = null;
        this.invalidate();
      }
    } catch {
      // Keep the displayed photo through a temporary network failure.
    } finally {
      clearTimeout(entry.timer);
      entry.request = null;
      if (this.current === entry && entry.image) entry.timer = setTimeout(() => this.check(entry, url), checkInterval);
    }
  }

  clear() {
    const entry = this.current;
    this.current = null;
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.request?.abort();
    if (entry.image) entry.image.onload = entry.image.onerror = null;
  }
}
