import type { SourceChunk } from "./test-paper-generation";

export type TimedSection = { title: string; minutes: number; activity: string };
export type LessonPlanData = {
  title: string;
  topic: string;
  className: string;
  periodMinutes: number;
  objectives: string[];
  timedSections: TimedSection[];
  teachingPoints: string[];
  examples: string[];
  questionsToAsk: string[];
  homework: string[];
  sourceCoverage: { supported: boolean; message: string; chunkIds: string[] };
};

const MAX_RETRIES = 3;
const REQUEST_TOKEN_BUDGET = 6_000;
const REQUEST_TOKEN_LIMIT = 5_800;
const RESPONSE_RESERVE_TOKENS = 2_000;
const MAX_CHUNK_TEXT_CHARS = 16_000;
const RESPONSE_SCHEMA = `{"title":"string","topic":"string","className":"string","periodMinutes":0,"objectives":["string"],"timedSections":[{"title":"string","minutes":0,"activity":"string"}],"teachingPoints":["string"],"examples":["string"],"questionsToAsk":["string"],"homework":["string"],"sourceCoverage":{"supported":true,"message":"string","chunkIds":["string"]}}`;

function estimateTokens(value: string) { return Math.ceil(value.length / 4); }

function developmentLog(message: string, details: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") console.info(`[lesson-generation] ${message}`, details);
}

function requestBody(topic: string, className: string, periodMinutes: number, chunks: Pick<SourceChunk, "id" | "heading" | "text">[], temperature: number) {
  const system = `Create an editable lesson plan using only the supplied source chunks. If the topic is not covered, return supported=false and do not invent content. Timed sections must add exactly to periodMinutes. Every teaching item must cite its source chunk ID in text as [chunk-id]. Return JSON matching this schema: ${RESPONSE_SCHEMA}`;
  const user = JSON.stringify({ topic, className, periodMinutes, sourceChunks: chunks });
  return JSON.stringify({ model: process.env.GROQ_MODEL || process.env.TEST_GENERATION_MODEL || "llama-3.3-70b-versatile", temperature, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
}

function tokenScore(text: string, topic: string) {
  const terms = topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const normalized = text.toLowerCase();
  let score = 0;
  for (const term of terms) if (normalized.includes(term)) score += term.length;
  return score;
}

export function selectLessonPlanChunks(chunks: SourceChunk[], topic: string, className = "", periodMinutes = 40, budgetTokens = Math.min(REQUEST_TOKEN_LIMIT, REQUEST_TOKEN_BUDGET)) {
  const splitChunks: SourceChunk[] = [];
  const maxChars = Math.max(400, Math.floor(MAX_CHUNK_TEXT_CHARS * 0.75));
  for (const chunk of chunks) {
    if (chunk.text.length <= maxChars) splitChunks.push(chunk);
    else {
      let offset = 0;
      let part = 1;
      while (offset < chunk.text.length) {
        const end = Math.min(chunk.text.length, offset + maxChars);
        const cut = end < chunk.text.length ? chunk.text.lastIndexOf(". ", end) : end;
        const takeEnd = cut > offset + maxChars * 0.55 ? cut + 1 : end;
        splitChunks.push({ ...chunk, id: `${chunk.id}:part:${part++}`, text: chunk.text.slice(offset, takeEnd).trim() });
        offset = takeEnd;
      }
    }
  }
  const ranked = splitChunks.sort((a, b) => tokenScore(b.text, topic) - tokenScore(a.text, topic));
  let usedTokens = estimateTokens(requestBody(topic, className, periodMinutes, [], 0.4));
  const selected: SourceChunk[] = [];
  for (const chunk of ranked) {
    const candidate = requestBody(topic, className, periodMinutes, [...selected, chunk].map(({ id, heading, text }) => ({ id, heading, text })), 0.4);
    const candidateTokens = estimateTokens(candidate);
    if (candidateTokens > budgetTokens) continue;
    selected.push(chunk);
    usedTokens = candidateTokens;
  }
  return { chunks: selected, usedTokens, partial: selected.length < splitChunks.length };
}

export async function generateLessonPlan(args: { topic: string; className: string; periodMinutes: number; chunks: SourceChunk[]; fetcher?: typeof fetch }) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("AI lesson generation is not configured.");
  const chunks = args.chunks.filter((chunk) => chunk.text.trim());
  if (!chunks.length) throw new Error("The selected materials contain no readable text.");
  const fetcher = args.fetcher ?? fetch;
  let lastError = "";
  for (let retry = 0; retry <= MAX_RETRIES; retry += 1) {
    try {
      const selection = selectLessonPlanChunks(chunks, args.topic, args.className, args.periodMinutes);
      const body = requestBody(args.topic, args.className, args.periodMinutes, selection.chunks.map(({ id, heading, text }) => ({ id, heading, text })), retry ? 0.2 : 0.4);
      const requestTokens = estimateTokens(body);
      developmentLog("request prepared", {
        retry,
        estimatedRequestTokens: requestTokens,
        estimatedResponseReserveTokens: RESPONSE_RESERVE_TOKENS,
        estimatedTotalTokens: requestTokens + RESPONSE_RESERVE_TOKENS,
        chunksSent: selection.chunks.length,
        chunksAvailable: chunks.length,
        partial: selection.partial,
        requestCharacters: body.length,
        temperature: retry ? 0.2 : 0.4,
      });
      const response = await fetcher("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45000),
        body,
      });
      const responseBody = await response.json() as {
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        error?: unknown;
      };
      developmentLog("Groq response", {
        retry,
        status: response.status,
        ok: response.ok,
        finishReason: responseBody.choices?.[0]?.finish_reason,
        usage: responseBody.usage,
        errorBody: response.ok ? undefined : responseBody,
      });
      if (!response.ok) throw new Error(`Lesson generation failed (${response.status}).`);
      const raw = responseBody.choices?.[0]?.message?.content;
      if (!raw) {
        developmentLog("response parsing failed", { retry, rule: "missing message content" });
        throw new Error("The model returned no lesson plan.");
      }
      if (responseBody.choices?.[0]?.finish_reason === "length") {
        developmentLog("response parsing failed", { retry, rule: "response cut off at max completion length" });
        throw new Error("The model response was cut off.");
      }
      let plan: LessonPlanData;
      try {
        plan = JSON.parse(raw) as LessonPlanData;
      } catch {
        developmentLog("response parsing failed", { retry, rule: "invalid JSON" });
        throw new Error("The model returned invalid JSON.");
      }
      const validationFailure = !plan.title ? "title" :
        !plan.topic ? "topic" :
          !plan.className ? "className" :
            !Array.isArray(plan.objectives) ? "objectives" :
              !Array.isArray(plan.timedSections) ? "timedSections" :
                plan.timedSections.reduce((sum, section) => sum + Number(section.minutes), 0) !== args.periodMinutes ? "timedSections total" : "";
      if (validationFailure) {
        developmentLog("response validation failed", { retry, rule: validationFailure });
        throw new Error(`The model returned an invalid lesson plan (${validationFailure}).`);
      }
      const validChunks = new Set(selection.chunks.map((chunk) => chunk.id));
      const chunkIds = (plan.sourceCoverage?.chunkIds ?? []).filter((id) => validChunks.has(id));
      plan.sourceCoverage = { supported: Boolean(plan.sourceCoverage?.supported), message: `${plan.sourceCoverage?.message || ""}${selection.partial ? " The chapter was only partly covered because the selected material exceeded the input budget." : ""}`.trim(), chunkIds };
      return plan;
    } catch (reason) {
      lastError = reason instanceof Error ? reason.message : "Lesson generation failed.";
      if (retry === MAX_RETRIES) throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}
