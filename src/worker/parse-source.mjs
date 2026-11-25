import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";
import { parse } from "csv-parse/sync";
import sax from "sax";
import { getDocumentProxy } from "unpdf";
import { openPromise } from "yauzl";

class SourceError extends Error {}

const wordNamespaces = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

async function pdfSections({ path, maxPages, maxCharacters }) {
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
    if (document.numPages > maxPages) throw new SourceError("PAGE_LIMIT");
    const sections = [];
    let length = 0;
    for (let page = 1; page <= document.numPages; page++) {
      const proxy = await document.getPage(page);
      const content = await proxy.getTextContent();
      const fragments = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        length += item.str.length + 1;
        if (length > maxCharacters) throw new SourceError("TEXT_LIMIT");
        fragments.push(item.str + (item.hasEOL ? "\n" : " "));
      }
      sections.push({ page, text: fragments.join("").trim() });
      proxy.cleanup();
    }
    return sections;
  } catch (error) {
    if (error?.name === "PasswordException") throw new SourceError("ENCRYPTED_PDF");
    throw error;
  } finally {
    await document?.cleanup().catch(() => {});
  }
}

async function readWordDocument(path) {
  const zip = await openPromise(path, { autoClose: false, validateEntrySizes: true, strictFileNames: true });
  try {
    if (zip.entryCount > 2_048) throw new SourceError("DOCX_LIMIT");
    let main;
    let manifest = false;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName === "[Content_Types].xml") manifest = true;
      if (entry.fileName !== "word/document.xml") continue;
      if (main) throw new SourceError("INVALID_DOCX");
      main = entry;
    }
    if (!manifest || !main) throw new SourceError("INVALID_DOCX");
    const maxXmlBytes = 8 * 1024 * 1024;
    if (main.uncompressedSize > maxXmlBytes) throw new SourceError("DOCX_LIMIT");
    const stream = await zip.openReadStreamPromise(main);
    const pieces = [];
    let bytes = 0;
    for await (const piece of stream) {
      bytes += piece.length;
      if (bytes > maxXmlBytes) throw new SourceError("DOCX_LIMIT");
      pieces.push(piece);
    }
    return Buffer.concat(pieces, bytes);
  } finally {
    zip.close();
  }
}

async function docxSections({ path, maxCharacters }) {
  const data = await readWordDocument(path);
  const encoding = data[0] === 0xff && data[1] === 0xfe ? "utf-16le"
    : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8";
  const xml = new TextDecoder(encoding, { fatal: true }).decode(data);
  const parser = sax.parser(true, { xmlns: true, strictEntities: true, position: false });
  const fragments = [];
  let length = 0;
  let depth = 0;
  let bodyDepth = 0;
  let textDepth = 0;
  let sawDocument = false;
  let sawBody = false;

  function append(value) {
    length += value.length;
    if (length > maxCharacters) throw new SourceError("TEXT_LIMIT");
    fragments.push(value);
  }

  parser.ondoctype = () => { throw new SourceError("INVALID_DOCX"); };
  parser.onerror = () => { throw new SourceError("INVALID_DOCX"); };
  parser.onopentag = ({ local, uri }) => {
    depth++;
    if (depth > 128) throw new SourceError("DOCX_LIMIT");
    if (!wordNamespaces.has(uri)) return;
    if (depth === 1 && local === "document") sawDocument = true;
    if (sawDocument && depth === 2 && local === "body") {
      sawBody = true;
      bodyDepth = depth;
    }
    if (!bodyDepth || depth <= bodyDepth) return;
    if (local === "t") textDepth = depth;
    if (local === "tab") append("\t");
    if (local === "br" || local === "cr") append("\n");
  };
  parser.ontext = parser.oncdata = (value) => {
    if (textDepth) append(value);
  };
  parser.onclosetag = (name) => {
    if (textDepth === depth) textDepth = 0;
    if (bodyDepth && depth > bodyDepth && /(?:^|:)p$/u.test(name)) append("\n\n");
    if (bodyDepth === depth) bodyDepth = 0;
    depth--;
  };
  parser.write(xml).close();
  if (!sawBody) throw new SourceError("INVALID_DOCX");
  return [{ page: null, text: fragments.join("") }];
}

async function csvSections({ path, maxCharacters }) {
  const input = await readFile(path, "utf8");
  const lines = [];
  let headers;
  let length = 0;
  parse(input, {
    bom: true,
    skip_empty_lines: true,
    max_record_size: 16_384,
    on_record(record, { records }) {
      if (records > 10_000 || record.length > 128) throw new SourceError("CSV_LIMIT");
      const fields = record.map((field) => field.trim().replace(/\s+/gu, " "));
      const values = headers
        ? fields.map((field, index) => headers[index] && field ? `${headers[index]}: ${field}` : field)
        : fields;
      const line = `Row ${records}: ${values.join(" | ")}`;
      length += line.length + 1;
      if (length > maxCharacters) throw new SourceError("TEXT_LIMIT");
      if (fields.some(Boolean)) lines.push(line);
      headers ??= fields;
      return null;
    },
  });
  return [{ page: null, text: lines.join("\n") }];
}

const handlers = { pdf: pdfSections, docx: docxSections, csv: csvSections };
const read = handlers[workerData.sourceType];
try {
  const sections = await read(workerData);
  if (!sections.some(({ text }) => text.trim())) throw new SourceError("NO_EXTRACTABLE_TEXT");
  parentPort.postMessage({ sections });
} catch (error) {
  const fallback = { pdf: "INVALID_PDF", docx: "INVALID_DOCX", csv: "INVALID_CSV" };
  parentPort.postMessage({ error: error instanceof SourceError ? error.message : fallback[workerData.sourceType] });
}
