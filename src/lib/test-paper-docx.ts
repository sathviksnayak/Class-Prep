import { deflateRawSync } from "node:zlib";
import type { PaperSection } from "./test-paper-generation";
import { calculateAttemptedMarks, formatMark, studentQuestionText } from "./mark-calculations.js";
import type { PaperHeader } from "./test-paper-generation";

function xml(value: string) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function paragraph(text: string, options: { bold?: boolean; align?: "center" | "left" | "right"; indent?: number; after?: number; keepNext?: boolean; size?: number } = {}) {
  const properties = [
    options.align ? `<w:jc w:val="${options.align}"/>` : "",
    options.indent ? `<w:ind w:left="${options.indent}"/>` : "",
    options.after ? `<w:spacing w:after="${options.after}"/>` : "",
    options.keepNext ? "<w:keepNext/>" : "",
  ].join("");
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}<w:r>${options.bold || options.size ? `<w:rPr>${options.bold ? "<w:b/>" : ""}${options.size ? `<w:sz w:val="${options.size * 2}"/><w:szCs w:val="${options.size * 2}"/>` : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
}

function groupParagraph(label: string, attempt: number, marksEach: number) {
  const total = calculateAttemptedMarks([{ attempt, marksEach }]);
  return `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xml(label)}</w:t></w:r><w:r><w:t xml:space="preserve">  ${xml(`${formatMark(attempt)} x ${formatMark(marksEach)} = ${formatMark(total)} marks`)}</w:t></w:r></w:p>`;
}

function zip(files: Record<string, string>): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc32 = (buffer: Buffer) => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const locals: Buffer[] = []; const central: Buffer[] = []; let offset = 0; const entries = Object.entries(files);
  for (const [fileName, contents] of entries) {
    const name = Buffer.from(fileName); const raw = Buffer.from(contents, "utf8"); const compressed = deflateRawSync(raw); const crc = crc32(raw);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, compressed);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(compressed.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    central.push(dir, name); offset += local.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

function headerParagraphs(header: PaperHeader | undefined, paperTitle: string, totalMarks: number): string[] {
  if (!header) return [paragraph(paperTitle, { bold: true, align: "center" })];
  const content = [];
  if (header.schoolName) content.push(paragraph(header.schoolName, { bold: true, align: "center", size: 16, after: 20 }));
  if (header.examTitle) content.push(paragraph(header.examTitle, { bold: true, align: "center", size: 13, after: 20 }));
  content.push(`<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">${xml(header.subject ? `Subject: ${header.subject}` : "")}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">${xml(header.date ? `Date: ${header.date}` : "")}</w:t></w:r></w:p>`);
  content.push(`<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs></w:pPr><w:r><w:t xml:space="preserve">${xml(header.className ? `Class: ${header.className}` : "")}</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">${xml(header.duration ? `Duration: ${header.duration}` : "")}</w:t></w:r></w:p>`);
  content.push(paragraph(`Maximum marks: ${formatMark(totalMarks)}`, { bold: true, align: "right" }));
  content.push("<w:p><w:pPr><w:spacing w:before=\"80\" w:after=\"80\"/><w:pBdr><w:bottom w:val=\"single\" w:sz=\"8\" w:space=\"1\" w:color=\"888888\"/></w:pBdr></w:pPr></w:p>");
  if (header.generalInstructions) {
    content.push(`<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Instructions:</w:t></w:r><w:r><w:t xml:space="preserve"> ${xml(header.generalInstructions)}</w:t></w:r></w:p>`);
  }
  return content;
}

function optionTable(options: string[]) {
  const rows: string[] = [];
  for (let index = 0; index < options.length; index += 2) {
    const cells = [options[index], options[index + 1]].map((option, offset) => option === undefined ? "<w:tc/>" : `<w:tc><w:p><w:r><w:t xml:space="preserve">${xml(`(${String.fromCharCode(65 + index + offset)}) ${option}`)}</w:t></w:r></w:p></w:tc>`);
    rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join("")}</w:tr>`);
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${rows.join("")}</w:tbl>`;
}

export function createGeneratedPaperDocx(paper: { title: string; sections: PaperSection[]; totalMarks: number; header?: PaperHeader }, includeAnswers = false) {
  const content = headerParagraphs(paper.header, paper.title, paper.totalMarks);
  let number = 1;
  for (const section of paper.sections) {
    content.push(paragraph(section.implicit ? "Unsectioned" : section.name, { bold: true, align: "center", after: 120 }));
    for (const group of section.groups) {
      content.push(groupParagraph(group.label, group.attempt, group.marksEach));
      for (const question of group.questions) {
        content.push(paragraph(`${number++}. ${studentQuestionText(question.text).replace(/\.{2,}$/, ".")}`, { after: 80, keepNext: Boolean(question.options?.length) }));
        if (question.options?.length) content.push(optionTable(question.options));
      }
    }
  }
  if (includeAnswers) {
    content.push("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>", paragraph("Answer Key", { bold: true, align: "center" }));
    number = 1;
    for (const section of paper.sections) for (const group of section.groups) for (const question of group.questions) {
      content.push(paragraph(`${number++}. ${question.answer}${question.correctIndex === undefined ? "" : ` (${String.fromCharCode(65 + question.correctIndex)})`}`, { after: 80 }));
    }
  }
  const files = {
    "[Content_Types].xml": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>",
    "_rels/.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>",
    "word/document.xml": `<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>${content.join("")}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\"/></w:sectPr></w:body></w:document>`,
  };
  const safeTitle = paper.title.replace(/[^a-z0-9-_ ]/gi, "").trim() || "test-paper";
  return { fileName: `${safeTitle}${includeAnswers ? "-with-answer-key" : ""}.docx`, buffer: zip(files) };
}
