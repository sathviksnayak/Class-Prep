import path from "node:path";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { stripSourceCitations, type LessonPlanData } from "./lesson-plan";

function safeName(value: string) { return value.replace(/[^a-z0-9-_ ]/gi, "").trim() || "lesson-plan"; }
function xml(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;"); }
function paragraph(text: string, bold = false) { return `<w:p><w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`; }

function zip(files: Record<string, string>) {
  const local: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuffer = Buffer.from(name); const data = Buffer.from(text); const compressed = deflateRawSync(data);
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
    let crc = 0xffffffff; for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
    const localHeader = Buffer.alloc(30); localHeader.writeUInt32LE(0x04034b50); localHeader.writeUInt16LE(20, 4); localHeader.writeUInt16LE(8, 8); localHeader.writeUInt32LE(crc, 14); localHeader.writeUInt32LE(compressed.length, 18); localHeader.writeUInt32LE(data.length, 22); localHeader.writeUInt16LE(nameBuffer.length, 26);
    local.push(localHeader, nameBuffer, compressed);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 8); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(compressed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(nameBuffer.length, 28); dir.writeUInt32LE(offset, 42); central.push(dir, nameBuffer); offset += localHeader.length + nameBuffer.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBuffer, end]);
}

export function createLessonPlanDocx(plan: LessonPlanData) {
  const content = [paragraph(plan.title, true), paragraph(`${plan.topic} · ${plan.className} · ${plan.periodMinutes} minutes`, true), paragraph("Objectives", true), ...plan.objectives.map((item) => paragraph(`• ${stripSourceCitations(item)}`)), paragraph("Timed sections", true), ...plan.timedSections.map((item) => paragraph(`${item.minutes} min — ${item.title}: ${stripSourceCitations(item.activity)}`)), paragraph("Teaching points", true), ...plan.teachingPoints.map((item) => paragraph(`• ${stripSourceCitations(item)}`)), paragraph("Examples", true), ...plan.examples.map((item) => paragraph(`• ${stripSourceCitations(item)}`)), paragraph("Questions to ask", true), ...plan.questionsToAsk.map((item) => paragraph(`• ${stripSourceCitations(item)}`)), paragraph("Homework", true), ...plan.homework.map((item) => paragraph(`• ${stripSourceCitations(item)}`)), paragraph("Source coverage", true), paragraph(plan.sourceCoverage.message)];
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${content.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  const files = {
    "[Content_Types].xml": "<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>",
    "_rels/.rels": "<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>",
    "word/document.xml": documentXml,
  };
  return { fileName: `${safeName(plan.title)}.docx`, buffer: zip(files) };
}

export async function createLessonPlanPdf(plan: LessonPlanData) {
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(await readFile(path.join(process.cwd(), "assets", "fonts", "NotoSans_400Regular.ttf")));
  const bold = await pdf.embedFont(await readFile(path.join(process.cwd(), "assets", "fonts", "NotoSans_700Bold.ttf")));
  const page = pdf.addPage([595.28, 841.89]); let y = 787;
  const draw = (text: string, font = regular, size = 11) => { page.drawText(text, { x: 54, y, size, font, color: rgb(0, 0, 0) }); y -= size * 1.5; };
  draw(plan.title, bold, 16); draw(`${plan.topic} · ${plan.className} · ${plan.periodMinutes} minutes`, bold, 13);
  const sections: [string, string[]][] = [["Objectives", plan.objectives.map(stripSourceCitations)], ["Timed sections", plan.timedSections.map((item) => `${item.minutes} min — ${item.title}: ${stripSourceCitations(item.activity)}`)], ["Teaching points", plan.teachingPoints.map(stripSourceCitations)], ["Examples", plan.examples.map(stripSourceCitations)], ["Questions to ask", plan.questionsToAsk.map(stripSourceCitations)], ["Homework", plan.homework.map(stripSourceCitations)]];
  for (const [heading, items] of sections) { draw(heading, bold, 12); items.forEach((item) => draw(`• ${item}`)); }
  draw("Source coverage", bold, 12); draw(plan.sourceCoverage.message);
  const pages = pdf.getPages(); pages.forEach((item, index) => item.drawText(`Page ${index + 1} of ${pages.length}`, { x: 470, y: 24, size: 9, font: regular }));
  return { fileName: `${safeName(plan.title)}.pdf`, buffer: Buffer.from(await pdf.save()) };
}
