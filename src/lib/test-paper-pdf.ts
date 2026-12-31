import path from "node:path";
import { readFile } from "node:fs/promises";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { PaperHeader, PaperSection } from "./test-paper-generation";
import { calculateAttemptedMarks, formatMark, studentQuestionText } from "./mark-calculations.js";

type Paper = { title: string; sections: PaperSection[]; totalMarks: number; header?: PaperHeader };

const A4 = { width: 595.28, height: 841.89 };
const margin = 54;
const contentWidth = A4.width - margin * 2;

function cleanText(value: string) {
  return studentQuestionText(value).replace(/\.{2,}$/, ".");
}

async function loadFonts() {
  const regularPath = path.join(process.cwd(), "assets", "fonts", "NotoSans_400Regular.ttf");
  const boldPath = path.join(process.cwd(), "assets", "fonts", "NotoSans_700Bold.ttf");
  const [regular, bold] = await Promise.all([readFile(regularPath), readFile(boldPath)]);
  return { regular, bold };
}

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width || !line) line = candidate;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}

export async function createGeneratedPaperPdf(paper: Paper, includeAnswers = false) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = await loadFonts();
  const regular = await pdf.embedFont(fonts.regular);
  const bold = await pdf.embedFont(fonts.bold);
  const page = () => pdf.addPage([A4.width, A4.height]);
  let current = page();
  let y = A4.height - margin;

  const text = (value: string, size: number, font = regular, x = margin, width = contentWidth, align: "left" | "center" | "right" = "left", gap = 5) => {
    const lines = wrap(value, font, size, width);
    const lineHeight = size * 1.35;
    for (const line of lines) {
      if (y - lineHeight < margin + 18) {
        current = page();
        y = A4.height - margin;
      }
      const lineWidth = font.widthOfTextAtSize(line, size);
      const drawX = align === "center" ? x + (width - lineWidth) / 2 : align === "right" ? x + width - lineWidth : x;
      current.drawText(line, { x: drawX, y, size, font, color: rgb(0, 0, 0) });
      y -= lineHeight;
    }
    y -= gap;
  };
  const rule = () => {
    current.drawLine({ start: { x: margin, y: y + 2 }, end: { x: A4.width - margin, y: y + 2 }, thickness: 0.7, color: rgb(0.25, 0.25, 0.25) });
    y -= 10;
  };
  const ensureQuestion = (height: number) => {
    if (y - height < margin + 18) { current = page(); y = A4.height - margin; }
  };

  const header = paper.header;
  text(header?.schoolName || paper.title, 16, bold, margin, contentWidth, "center", 1);
  if (header?.examTitle) text(header.examTitle, 13, bold, margin, contentWidth, "center", 4);
  const left = [header?.subject ? `Subject: ${header.subject}` : "", header?.className ? `Class: ${header.className}` : ""].filter(Boolean);
  const right = [header?.date ? `Date: ${header.date}` : "", header?.duration ? `Duration: ${header.duration}` : ""].filter(Boolean);
  const rowCount = Math.max(left.length, right.length);
  for (let index = 0; index < rowCount; index += 1) {
    const leftText = left[index] ?? "";
    const rightText = right[index] ?? "";
    if (leftText) current.drawText(leftText, { x: margin, y, size: 11, font: regular });
    if (rightText) current.drawText(rightText, { x: A4.width - margin - regular.widthOfTextAtSize(rightText, 11), y, size: 11, font: regular });
    y -= 16;
  }
  text(`Maximum marks: ${formatMark(paper.totalMarks)}`, 11, bold, margin, contentWidth, "right", 8);
  rule();
  if (header?.generalInstructions) {
    text("Instructions:", 10, bold, margin, contentWidth, "left", 0);
    text(header.generalInstructions, 10, regular, margin, contentWidth, "left", 8);
  }

  let number = 1;
  for (const section of paper.sections) {
    text(section.implicit ? "Unsectioned" : section.name, 13, bold, margin, contentWidth, "center", 8);
    for (const group of section.groups) {
      const total = calculateAttemptedMarks([{ attempt: group.attempt, marksEach: group.marksEach }]);
      text(`${group.label}  ${formatMark(group.attempt)} x ${formatMark(group.marksEach)} = ${formatMark(total)} marks`, 11, bold, margin, contentWidth, "left", 7);
      for (const question of group.questions) {
        const questionText = cleanText(question.text);
        const optionLines = (question.options ?? []).map((option, index) => `(${String.fromCharCode(65 + index)}) ${option}`);
        const questionHeight = wrap(questionText, regular, 11, contentWidth - 24).length * 14.85 + optionLines.reduce((sum, option) => sum + wrap(option, regular, 10, contentWidth - 36).length * 13.5 + 3, 0) + 18;
        ensureQuestion(questionHeight);
        text(`${number++}. ${questionText}`, 11, regular, margin + 18, contentWidth - 18, "left", 4);
        for (const option of optionLines) text(option, 10, regular, margin + 36, contentWidth - 36, "left", 2);
      }
    }
  }

  if (includeAnswers) {
    current = page();
    y = A4.height - margin;
    text("Answer Key", 15, bold, margin, contentWidth, "center", 12);
    number = 1;
    for (const section of paper.sections) for (const group of section.groups) for (const question of group.questions) {
      text(`${number++}. ${question.answer}${question.correctIndex === undefined ? "" : ` (${String.fromCharCode(65 + question.correctIndex)})`}`, 11, regular, margin, contentWidth, "left", 5);
    }
  }

  const totalPages = pdf.getPageCount();
  pdf.getPages().forEach((pageItem: PDFPage, index) => {
    pageItem.drawText(`Page ${index + 1} of ${totalPages}`, { x: A4.width - margin - 70, y: 24, size: 9, font: regular, color: rgb(0.35, 0.35, 0.35) });
  });
  const safeTitle = paper.title.replace(/[^a-z0-9-_ ]/gi, "").trim() || "test-paper";
  return { fileName: `${safeTitle}${includeAnswers ? "-with-answer-key" : ""}.pdf`, buffer: Buffer.from(await pdf.save()) };
}
