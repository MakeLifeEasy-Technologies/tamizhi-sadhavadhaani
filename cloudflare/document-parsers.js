import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import * as mammoth from "mammoth/mammoth.browser.js";
import { strFromU8, unzipSync } from "fflate";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_LENGTH = 20_001;
const RTF_DESTINATIONS = new Set([
  "colortbl",
  "datastore",
  "filetbl",
  "fonttbl",
  "generator",
  "header",
  "headerf",
  "headerl",
  "headerr",
  "info",
  "listoverridetable",
  "listtable",
  "object",
  "pict",
  "revtbl",
  "stylesheet",
  "xmlattrname",
  "xmlattrvalue",
  "xmlclose",
  "xmlname",
  "xmlnstbl",
  "xmlopen",
]);

function boundedText(value) {
  return value.replace(/\u0000/g, "").slice(0, MAX_TEXT_LENGTH).trim();
}

function parseXml(source) {
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("The document contains invalid XML.");
  return document;
}

function xmlText(element, localName = "t") {
  return [...element.getElementsByTagNameNS("*", localName)]
    .map((node) => node.textContent || "")
    .join("");
}

function columnIndex(reference) {
  const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase();
  if (!letters) return null;
  return [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function extractSpreadsheet(files) {
  const sharedStrings = files["xl/sharedStrings.xml"]
    ? [...parseXml(strFromU8(files["xl/sharedStrings.xml"])).getElementsByTagNameNS("*", "si")]
        .map((item) => xmlText(item))
    : [];
  const sheetPaths = Object.keys(files)
    .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(path))
    .sort((left, right) => Number(left.match(/sheet(\d+)/i)[1]) - Number(right.match(/sheet(\d+)/i)[1]));
  const output = [];

  for (const [sheetIndex, path] of sheetPaths.entries()) {
    const sheet = parseXml(strFromU8(files[path]));
    const rows = [...sheet.getElementsByTagNameNS("*", "row")].map((row) => {
      const cells = [...row.getElementsByTagNameNS("*", "c")];
      const values = [];
      for (const cell of cells) {
        const index = columnIndex(cell.getAttribute("r") || "");
        if (index === null || index > 16_384) continue;
        const type = cell.getAttribute("t");
        const value = type === "inlineStr"
          ? xmlText(cell)
          : cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
        values[index] = type === "s" ? sharedStrings[Number(value)] || "" : value;
      }
      return values.join("\t");
    });
    output.push(`Sheet ${sheetIndex + 1}\n${rows.join("\n")}`);
    if (output.join("\n").length > MAX_TEXT_LENGTH) break;
  }
  return output.join("\n\n");
}

function extractPresentation(files) {
  const slidePaths = Object.keys(files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((left, right) => Number(left.match(/slide(\d+)/i)[1]) - Number(right.match(/slide(\d+)/i)[1]));
  return slidePaths.map((path, index) => {
    const slide = parseXml(strFromU8(files[path]));
    const paragraphs = [...slide.getElementsByTagNameNS("*", "p")].map((paragraph) => xmlText(paragraph));
    return `Slide ${index + 1}\n${paragraphs.join("\n")}`;
  }).join("\n\n");
}

function extractRtf(source) {
  const output = [];
  const groups = [];
  let skipDepth = 0;
  const byteDecoder = new TextDecoder("windows-1252");

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === "{") {
      const header = source.slice(index + 1, index + 32).match(/^(?:\\\*)?\\([a-zA-Z]+)/)?.[1]?.toLowerCase();
      const skip = skipDepth > 0 || RTF_DESTINATIONS.has(header);
      groups.push(skip);
      if (skip) skipDepth += 1;
      continue;
    }
    if (character === "}") {
      if (groups.pop()) skipDepth -= 1;
      continue;
    }
    if (skipDepth > 0 || character !== "\\") {
      if (skipDepth === 0 && character !== "\r" && character !== "\n") output.push(character);
      continue;
    }

    const next = source[index + 1];
    if (next === "'" && /^[\da-f]{2}$/i.test(source.slice(index + 2, index + 4))) {
      output.push(byteDecoder.decode(Uint8Array.of(Number.parseInt(source.slice(index + 2, index + 4), 16))));
      index += 3;
      continue;
    }
    if ("\\{}~_-".includes(next || "")) {
      output.push(next === "~" ? " " : next === "_" ? "-" : next === "-" ? "" : next);
      index += 1;
      continue;
    }
    if (next === "\n" || next === "\r") {
      index += 1;
      continue;
    }
    if (!/[a-z]/i.test(next || "")) {
      index += 1;
      continue;
    }

    const token = source.slice(index + 1).match(/^([a-z]+)(-?\d+)? ?/i);
    if (!token) continue;
    const [control, word, number] = token;
    index += control.length;
    if (word === "par" || word === "line") output.push("\n");
    else if (word === "tab") output.push("\t");
    else if (word === "u" && number !== undefined) {
      output.push(String.fromCharCode((Number(number) + 65_536) % 65_536));
      if (source[index + 1] === "?") index += 1;
    }
  }
  return output.join("");
}

async function extractPdf(file) {
  GlobalWorkerOptions.workerSrc = window.TAMIZHI_PDF_WORKER_SRC;
  const pdf = await getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  const pages = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    if (pages.join("\n").length > MAX_TEXT_LENGTH) break;
  }
  return pages.join("\n");
}

export async function extract(file) {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("Files must be 10 MB or smaller.");
  }
  const extension = file.name.split(".").pop()?.toLowerCase();
  let text;
  if (["txt", "md", "markdown", "csv"].includes(extension)) {
    text = await file.text();
  } else if (["html", "htm"].includes(extension)) {
    const html = new DOMParser().parseFromString(await file.text(), "text/html");
    html.querySelectorAll("script, style, noscript, template").forEach((node) => node.remove());
    text = html.body.textContent || "";
  } else if (extension === "pdf") {
    text = await extractPdf(file);
  } else if (extension === "docx") {
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    text = result.value;
  } else if (extension === "rtf") {
    text = extractRtf(await file.text());
  } else if (extension === "xlsx" || extension === "pptx") {
    const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
    text = extension === "xlsx" ? extractSpreadsheet(files) : extractPresentation(files);
  } else {
    throw new Error("Use PDF, DOCX, TXT, Markdown, HTML, CSV, RTF, XLSX, or PPTX files.");
  }
  return boundedText(text || "");
}
