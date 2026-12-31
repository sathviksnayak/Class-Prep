import { randomUUID } from "node:crypto";
import type { GeneratedQuestion, GroupAllocation, SourceChunk } from "@/lib/test-paper-generation";

type QuestionContent = { text: string; answer: string; answerPoints?: string[]; sourceChunkId: string; options: string[]; correctIndex: number | null };
const MAX_RETRIES = 3;
const MAX_WAIT_MS = 60_000;
const REQUEST_TOKEN_BUDGET = 6_000;
const RESPONSE_RESERVE_TOKENS = 2_000;
const MAX_CHUNK_TEXT_CHARS = 16_000;

class DailyLimitError extends Error {}

function estimateTokens(value: string): number {
  return Math.ceil(value.length / 4);
}

function limitChunkText(chunks: SourceChunk[]): SourceChunk[] {
  let remaining = MAX_CHUNK_TEXT_CHARS;
  return chunks.map((chunk) => {
    const text = chunk.text.slice(0, remaining);
    remaining = Math.max(0, remaining - text.length);
    return { ...chunk, text };
  }).filter((chunk) => chunk.text.trim());
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds * 1000), MAX_WAIT_MS);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.min(Math.max(0, date - Date.now()), MAX_WAIT_MS);
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeRateLimit(body: string): { detail: string; daily: boolean } {
  let detail = body.slice(0, 500).replace(/authorization\s*[:=]\s*[^\s,;]+/gi, "[REDACTED]");
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; code?: string; type?: string } };
    detail = [parsed.error?.code, parsed.error?.type, parsed.error?.message].filter(Boolean).join(": ").slice(0, 500);
  } catch {
    // Keep the bounded raw body as a fallback.
  }
  return { detail: detail || "No rate-limit detail returned", daily: /\b(daily|day|24.?hour|requests per day)\b/i.test(detail) };
}

function isNearDuplicateQuestion(candidate: string, existing: readonly string[]): boolean {
  const tokens = (value: string) => new Set(value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []);
  const current = tokens(candidate);
  return existing.some((value) => {
    if (candidate.toLowerCase().replace(/[^a-z0-9]/g, "") === value.toLowerCase().replace(/[^a-z0-9]/g, "")) return true;
    const prior = tokens(value); const union = new Set([...current, ...prior]);
    let intersection = 0; for (const token of current) if (prior.has(token)) intersection += 1;
    return union.size >= 6 && intersection / union.size >= 0.8;
  });
}

function normalizedAnswer(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}
const schema = {
  type: "object", additionalProperties: false, required: ["questions"], properties: {
    questions: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["text", "answer", "sourceChunkId", "options", "correctIndex"], properties: {
        text: { type: "string" }, answer: { type: "string" }, sourceChunkId: { type: "string" },
        options: { type: "array", items: { type: "string" }, maxItems: 8 },
        correctIndex: { anyOf: [{ type: "integer", minimum: 0, maximum: 7 }, { type: "null" }] },
      } } },
  },
};

function parseContent(raw: string, expected: number): QuestionContent[] {
  const result: unknown = JSON.parse(raw);
  if (!result || typeof result !== "object" || !Array.isArray((result as { questions?: unknown }).questions)) throw new Error("The model returned malformed question JSON.");
  const questions = (result as { questions: unknown[] }).questions;
  if (questions.length !== expected) throw new Error(`The model returned ${questions.length} questions; ${expected} were required.`);
  return questions.map((value) => {
    if (!value || typeof value !== "object") throw new Error("A generated question is malformed.");
    const item = value as Record<string, unknown>;
    if (![item.text, item.answer, item.sourceChunkId].every((entry) => typeof entry === "string" && entry.trim())
      || !Array.isArray(item.options) || !item.options.every((entry) => typeof entry === "string")
      || !(item.correctIndex === null || Number.isInteger(item.correctIndex))
      || (item.answerPoints !== undefined && (!Array.isArray(item.answerPoints) || !item.answerPoints.every((entry) => typeof entry === "string" && entry.trim())))) throw new Error("A generated question is missing required fields.");
    return item as QuestionContent;
  });
}

export async function generateGroupQuestions(args: {
  group: GroupAllocation; resourceId: string; chunks: SourceChunk[]; assignments: { slotId: string }[];
  existingTexts: string[]; existingAnswers?: string[]; fetcher?: typeof fetch;
}): Promise<{ questions: GeneratedQuestion[]; validationErrors: string[]; retries: number }> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("AI question generation is not configured on the server. Please contact your administrator to set up GROQ_API_KEY.");
  if (!args.chunks.length) throw new Error("The assigned resource has no readable text chunks.");
  const fetcher = args.fetcher ?? fetch;
  const chunks = limitChunkText(args.chunks);
  if (!chunks.length) throw new Error("The assigned resource has no readable text chunks.");
  const isMcq = /mcq|multiple.choice/i.test(args.group.type);
  const kind = /fill/i.test(args.group.type) ? "fill in the blank, using ____ as the visible blank marker"
    : /true.?false/i.test(args.group.type) ? "true/false, with answer exactly True or False"
    : /short/i.test(args.group.type) ? "short answer"
    : /long/i.test(args.group.type) ? "long answer"
    : /match/i.test(args.group.type) ? "matching question"
    : isMcq ? "multiple choice with four plausible options and one correct answer"
    : `${args.group.label} question`;
  const isLongAnswer = /long/i.test(args.group.type);
  const depthInstruction = isLongAnswer
    ? args.group.marksEach >= 9
      ? "This is a 9-mark or higher question. Ask for several distinct points and list at least three source-supported points in the answer key. If the supplied chunks cannot support that depth, report the limitation in the answer key and do not invent content."
      : "Scale the answer depth to the marks."
    : "";
  let lastError = "Question generation failed.";
  for (let retry = 0; retry <= MAX_RETRIES; retry++) {
    try {
      const pointFormat = isLongAnswer && args.group.marksEach >= 9
        ? ' For 9-mark or higher Long Answers, also provide "answerPoints" as a JSON array containing at least three source-supported point strings. Set "answer" to the same points joined by numbered lines.'
        : "";
      const retryContext = retry && lastError !== "Question generation failed." ? ` Previous validation error: ${lastError.slice(0, 500)}. Correct only that error while preserving source grounding.` : "";
      const systemContent = `Write exactly ${args.assignments.length} original ${kind} questions from the provided source chunks only. Generate content and answer only; never write numbering, marks, sections, totals, or resource assignments. Every question must be directly supported by one supplied chunk and cite that exact chunk id. Avoid duplicates and do not repeat any earlier answer fact. ${depthInstruction}${pointFormat}${retryContext} For Short Answer and Long Answer questions use options=[] and correctIndex=null. For non-MCQ use options=[] and correctIndex=null. For MCQ provide exactly four options, set the unique correctIndex, and make answer exactly match the text of that option. For fill-in questions include ____ in question text. For true/false answers use exactly True or False. Output valid JSON in the format: {"questions": [{"text": "...", "answer": "...", "answerPoints": [...], "sourceChunkId": "...", "options": [...], "correctIndex": 0}]}.`;
      const priorAnswers = (args.existingAnswers ?? []).slice(-150);
      const userContent = JSON.stringify({ group: args.group.label, sourceChunks: chunks.map(({ id, heading, text }) => ({ id, heading, text })), count: args.assignments.length, existingQuestionTexts: args.existingTexts.slice(-150), existingAnswers: priorAnswers });
      const estimatedRequestTokens = estimateTokens(systemContent) + estimateTokens(userContent);
      const estimatedTotalTokens = estimatedRequestTokens + RESPONSE_RESERVE_TOKENS;
      console.info(`[generation] estimated request=${estimatedRequestTokens} tokens, estimated total=${estimatedTotalTokens} tokens, model=${process.env.GROQ_MODEL || process.env.TEST_GENERATION_MODEL || "llama-3.3-70b-versatile"}`);
      if (estimatedRequestTokens > REQUEST_TOKEN_BUDGET) {
        throw new Error(`The request exceeded the ${REQUEST_TOKEN_BUDGET}-token input budget.`);
      }
      const response = await fetcher("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model: process.env.GROQ_MODEL || process.env.TEST_GENERATION_MODEL || "llama-3.3-70b-versatile",
          temperature: retry ? 0.2 : 0.4,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemContent },
            { role: "user", content: userContent },
          ],
        }),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new Error("AI service access was rejected. Check your GROQ_API_KEY configuration.");
        if (response.status === 429) {
          const body = await response.text();
          const rateLimit = describeRateLimit(body);
          console.warn(`[generation] Groq HTTP 429: ${rateLimit.detail}`);
          if (rateLimit.daily) throw new DailyLimitError("AI question service daily limit reached. Please wait until the quota resets.");
          if (retry >= MAX_RETRIES) throw new Error("AI question service rate limit reached after retries.");
          const waitMs = parseRetryAfter(response.headers.get("retry-after")) ?? Math.min(1000 * 2 ** retry, MAX_WAIT_MS);
          const cappedWaitMs = Math.min(waitMs, MAX_WAIT_MS);
          console.warn(`[generation] waiting ${cappedWaitMs}ms before Groq retry ${retry + 1}/${MAX_RETRIES}`);
          await sleep(cappedWaitMs);
          continue;
        }
        if (response.status >= 500) throw new Error(`AI question service is temporarily unavailable (Status ${response.status}). Please try again later.`);
        throw new Error(`AI question service returned status ${response.status}.`);
      }
      const payload = await response.json() as { choices?: { message?: { content?: string | null } }[] };
      const raw = payload.choices?.[0]?.message?.content;
      if (!raw) throw new Error("The AI question service returned an empty response.");
      const content = parseContent(raw, args.assignments.length);
      const chunkIds = new Set(args.chunks.map((chunk) => chunk.id));
      const questions = content.map((item, index): GeneratedQuestion => ({
        id: randomUUID(), slotId: args.assignments[index].slotId, groupId: args.group.groupId,
        sectionId: args.group.sectionId, type: args.group.type, marksEach: args.group.marksEach,
        resourceId: args.resourceId, sourceChunkId: item.sourceChunkId,
        text: item.text.trim().replace(/\s*\(?\s*(?:supported|based)\s+by\s+the\s+source\s+material\s*\)?\s*/gi, " ").replace(/\s{2,}/g, " ").replace(/\s+([.,!?;])/g, "$1").trim(),
        answer: item.answer.trim(), ...(item.answerPoints?.length ? { answerPoints: item.answerPoints } : {}), ...(item.options.length ? { options: item.options } : {}),
        ...(item.correctIndex === null ? {} : { correctIndex: item.correctIndex }),
      }));
      const errors: string[] = [];
      for (const [index, question] of questions.entries()) {
        if (!chunkIds.has(question.sourceChunkId)) errors.push(`Question ${index + 1} cited a chunk outside its assigned resource.`);
        if (isMcq && (!question.options || question.options.length !== 4 || !Number.isInteger(question.correctIndex) || (question.correctIndex ?? 9) >= question.options.length)) errors.push(`MCQ ${index + 1} needs four options and one correct answer.`);
        if (isMcq && question.options && Number.isInteger(question.correctIndex) && question.answer.trim().toLowerCase() !== question.options[question.correctIndex!]?.trim().toLowerCase()) errors.push(`MCQ ${index + 1} answer must match its selected correct option.`);
        if (/short|long/i.test(question.type) && question.options?.length) errors.push(`${question.type} ${index + 1} must not contain options.`);
        if (/fill/i.test(question.type) && !/_{2,}|\[blank\]|<blank>|\(\s*\)/i.test(question.text)) errors.push(`Fill-in question ${index + 1} has no blank marker.`);
        if (/true.?false/i.test(question.type) && !/^(true|false)$/i.test(question.answer)) errors.push(`True/False question ${index + 1} has an invalid answer.`);
        if (/long/i.test(question.type) && question.marksEach >= 9) {
          const answerPoints = (question as GeneratedQuestion & { answerPoints?: string[] }).answerPoints ?? [];
          const pointCount = Math.max(answerPoints.filter((point) => point.trim()).length, (question.answer.match(/(?:^|\n)\s*(?:[-*•]|\d+[.)])\s+/g) ?? []).length);
          const unsupported = /\b(source|text|chunk|provided material|supplied (?:text|chunk|material))\b.{0,40}\b(?:does not|cannot|can't|doesn't)\s+(?:support|provide)\b/i.test(question.answer);
          if (pointCount < 3 && !unsupported) errors.push(`9-mark question ${index + 1} answer key must list at least three source-supported points or explicitly report unsupported source depth.`);
        }
      }
      const dedupe = [...args.existingTexts];
      const answerKeys = new Set((args.existingAnswers ?? []).map(normalizedAnswer).filter(Boolean));
      for (const question of questions) {
        if (isNearDuplicateQuestion(question.text, dedupe)) errors.push("Generated questions contain a duplicate or near-duplicate.");
        dedupe.push(question.text);
        const answerKey = normalizedAnswer(question.answer);
        if (answerKey && answerKeys.has(answerKey)) errors.push("Generated questions repeat an answer already used.");
        answerKeys.add(answerKey);
      }
      if (errors.length) throw new Error(errors.join(" "));
      return { questions, validationErrors: [], retries: retry };
    } catch (error) {
      if (error instanceof DailyLimitError) throw error;
      lastError = error instanceof Error ? error.message : "Question generation failed.";
    }
  }
  throw new Error(`Could not generate a valid ${args.group.label} batch after one retry. ${lastError}`);
}
