// Read the text out of a resume file, on this computer. Supports PDF, Word (.docx),
// old Word (.doc) and plain text. Files are untrusted, so sizes are capped and the
// type is decided by the file's first bytes, not by its name.
import { AiError } from "../errors.js";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_PDF_PAGES = 20;

// What kind of file is this? Every format starts with a fixed "signature".
export function detectFormat(bytes) {
  const b = bytes;
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";        // %PDF
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return "docx";       // PK.. (zip)
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "doc";        // OLE (Word 97-2003)
  if (b[0] === 0x7b && b[1] === 0x5c && b[2] === 0x72 && b[3] === 0x74) return "rtf";        // {\rt
  // Plain text: decodes as UTF-8 with no control characters other than tabs and newlines.
  const sample = new TextDecoder("utf-8", { fatal: false }).decode(b.subarray(0, 4096));
  if (!sample.includes("\uFFFD") && !/[\u0000-\u0008\u000E-\u001F]/.test(sample)) return "txt";
  return "unknown";
}

// Tidy extracted text: consistent newlines, no runs of spaces or blank lines.
export function tidyText(s) {
  return String(s || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\u00A0 ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function readPdf(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false, // closes CVE-2024-4367 (code run through a crafted PDF font)
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
  });
  const doc = await task.promise;
  try {
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    const out = [];
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      // Each item is a run of text; hasEOL marks the end of a line.
      out.push(content.items.map((i) => (i.str || "") + (i.hasEOL ? "\n" : "")).join(""));
    }
    return { text: out.join("\n\n"), pages: doc.numPages };
  } finally {
    await task.destroy(); // frees pdf.js's memory and its helper worker
  }
}

async function readDocx(bytes) {
  const mammoth = (await import("mammoth")).default;
  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  return { text: value };
}

async function readDoc(bytes) {
  const WordExtractor = (await import("word-extractor")).default;
  const doc = await new WordExtractor().extract(Buffer.from(bytes));
  return { text: doc.getBody() };
}

// Minimal RTF to text: drop control words and groups, keep the words.
function readRtf(bytes) {
  const raw = new TextDecoder("latin1").decode(bytes);
  const text = raw
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'[0-9a-f]{2}/gi, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "");
  return { text };
}

// bytes: Uint8Array of the file. name: only used in messages.
export async function extractResumeText({ name = "file", bytes }) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new AiError("bad_input", "That file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new AiError("bad_input", "That file is over 10 MB. Try a smaller PDF or Word file.");

  const format = detectFormat(bytes);
  let result;
  try {
    if (format === "pdf") result = await readPdf(bytes);
    else if (format === "docx") result = await readDocx(bytes);
    else if (format === "doc") result = await readDoc(bytes);
    else if (format === "rtf") result = readRtf(bytes);
    else if (format === "txt") result = { text: new TextDecoder("utf-8").decode(bytes) };
    else throw new AiError("bad_input", `Prepd can't read “${name}”. Use a PDF, Word (.docx or .doc) or text file.`);
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw new AiError("bad_input", `Prepd couldn't read “${name}”. The file may be damaged or password-protected.`, String(err && err.message));
  }

  const text = tidyText(result.text);
  if (text.length < 40) {
    throw new AiError("bad_input", format === "pdf"
      ? "This PDF has no text in it. It's probably a scanned image. Paste your resume instead, or export it again as a text PDF."
      : "There's almost no text in that file. Paste your resume instead.");
  }
  const limit = 12_000;
  return { text: text.slice(0, limit), truncated: text.length > limit, format, pages: result.pages || null, characters: Math.min(text.length, limit) };
}
