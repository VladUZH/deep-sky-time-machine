// Fetches and decodes one deep-time chapter off the main thread.
import { decodeChapter, transferables } from "./deepDecode";

self.onmessage = async (e: MessageEvent<string>) => {
  try {
    const buf = await fetch(e.data).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${e.data}`);
      return r.arrayBuffer();
    });
    const d = decodeChapter(buf);
    (self as unknown as Worker).postMessage(d, transferables(d));
  } catch (err) {
    (self as unknown as Worker).postMessage({ error: String(err) });
  }
};
