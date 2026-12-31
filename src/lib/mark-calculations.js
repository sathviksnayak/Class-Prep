const SCALE = 1_000_000;

export function cleanMark(value) {
  const rounded = Math.round(value * SCALE) / SCALE;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function calculateAttemptedMarks(groups) {
  return cleanMark(groups.reduce((sum, group) => sum + group.attempt * group.marksEach, 0));
}

export function formatMark(value) {
  return cleanMark(value).toLocaleString("en-US", { maximumFractionDigits: 6, useGrouping: false });
}

export function studentQuestionText(value) {
  return value
    .replace(/\s*Provide\s+at\s+least\s+three\s+specific\s+points\.?\s*/gi, " ")
    .replace(/\s*\(?\s*(?:supported|based)\s+by\s+the\s+source\s+material\s*\)?\s*/gi, " ")
    .replace(/\s*\(?\s*source\s+(?:support|grounding|citation)\s*:?[^\n]*\)?\s*/gi, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,!?;])/g, "$1")
    .replace(/\.{2,}$/g, ".")
    .trim();
}

export function groupInstruction(offered, attempt, marksEach) {
  const choice = offered === attempt
    ? "Answer all questions."
    : `Answer any ${attempt} of the following ${offered} questions.`;
  const mark = formatMark(marksEach);
  return `${choice} Each question carries ${mark} ${mark === "1" ? "mark" : "marks"}.`;
}

export function marksEqual(a, b) {
  return Math.abs(cleanMark(a - b)) < 1 / SCALE;
}
