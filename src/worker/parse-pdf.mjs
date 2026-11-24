import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { getDocumentProxy } from "unpdf";

async function parse() {
  const { path, maxPages, maxCharacters } = workerData;
  let document;
  try {
    document = await getDocumentProxy(new Uint8Array(await readFile(path)), {
      isEvalSupported: false,
      verbosity: 0,
      stopAtErrors: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      maxImageSize: 4_194_304,
      disableFontFace: true,
    });
    if (document.numPages > maxPages) return { error: "PAGE_LIMIT" };
    const pages = [];
    let length = 0;
    for (let page = 1; page <= document.numPages; page++) {
      const proxy = await document.getPage(page);
      const content = await proxy.getTextContent();
      const fragments = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        length += item.str.length + 1;
        if (length > maxCharacters) return { error: "TEXT_LIMIT" };
        fragments.push(item.str + (item.hasEOL ? "\n" : " "));
      }
      pages.push({ page, text: fragments.join("").trim() });
      proxy.cleanup();
    }
    if (!pages.some(({ text }) => text.trim())) return { error: "NO_EXTRACTABLE_TEXT" };
    return { pages };
  } catch (error) {
    return { error: error?.name === "PasswordException" ? "ENCRYPTED_PDF" : "INVALID_PDF" };
  } finally {
    await document?.cleanup().catch(() => {});
  }
}

parentPort.postMessage(await parse());
