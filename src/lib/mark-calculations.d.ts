export type AttemptedMarkGroup = { attempt: number; marksEach: number };
export function cleanMark(value: number): number;
export function calculateAttemptedMarks(groups: readonly AttemptedMarkGroup[]): number;
export function formatMark(value: number): string;
export function studentQuestionText(value: string): string;
export function groupInstruction(offered: number, attempt: number, marksEach: number): string;
export function marksEqual(a: number, b: number): boolean;
