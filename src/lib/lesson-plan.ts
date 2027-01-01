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

export function stripSourceCitations(value: string) {
  return value.replace(/\[[^\[\]\r\n]+\]/g, "").replace(/[ \t]{2,}/g, " ").trim();
}

const MAX_RETRIES = 3;
const MAX_REQUEST_CHARACTERS = 9_000;
const MAX_SOURCE_CHARACTERS = 6_000;
const RESPONSE_RESERVE_TOKENS = 2_000;
const RESPONSE_SCHEMA = `{"title":"string","topic":"string","className":"string","periodMinutes":0,"objectives":["string"],"timedSections":[{"title":"string","minutes":0,"activity":"string"}],"teachingPoints":["string"],"examples":["string"],"questionsToAsk":["string"],"homework":["string"],"sourceCoverage":{"supported":true,"message":"string","chunkIds":["string"]}}`;

function estimateTokens(value: string) { return Math.ceil(value.length / 4); }

function developmentLog(message: string, details: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") console.info(`[lesson-generation] ${message}`, details);
}

function requestBody(topic: string, className: string, periodMinutes: number, chunks: Pick<SourceChunk, "id" | "heading" | "text">[], temperature: number) {
  const system = `Create an editable lesson plan using only the supplied source chunks. If the topic is not covered, return supported=false and do not invent content. Timed sections must add exactly to periodMinutes. Every teaching item must cite its source chunk ID in text as [chunk-id]. Return JSON matching this schema: ${RESPONSE_SCHEMA}`;
  const user = JSON.stringify({ topic, className, periodMinutes, sourceChunks: chunks });
  return JSON.stringify({ model: process.env.GROQ_MODEL || process.env.TEST_GENERATION_MODEL || "llama-3.3-70b-versatile", temperature, max_completion_tokens: RESPONSE_RESERVE_TOKENS, reasoning_effort: "low", response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
}

function cleanText(value: string) {
  return value
    .replace(/\u0000/g, "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/-\n(?=[a-z])/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function mergeChunks(first: SourceChunk, second: SourceChunk): SourceChunk {
  const separator = first.text.endsWith("\n") || second.text.startsWith("\n") ? "" : "\n";
  return {
    id: `${first.id}+${second.id}`,
    resourceId: first.resourceId,
    resourceName: first.resourceName,
    heading: first.heading,
    text: `${first.text}${separator}${second.text}`,
  };
}

function bm25Rank(chunks: SourceChunk[], topic: string) {
  const stop = new Set(["the", "and", "for", "with", "from", "that", "this", "lesson", "class", "chapter", "section"]);
  const terms = [...new Set(topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].filter((term) => !stop.has(term));
  const documents = chunks.map((chunk) => ({ chunk, terms: `${chunk.heading ?? ""} ${chunk.text}`.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [] }));
  const averageLength = documents.reduce((sum, item) => sum + item.terms.length, 0) / Math.max(1, documents.length);
  const documentFrequency = new Map<string, number>();
  for (const document of documents) for (const term of new Set(document.terms)) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
  return documents.map(({ chunk, terms: documentTerms }, index) => {
    const frequencies = new Map<string, number>();
    for (const term of documentTerms) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const frequency = frequencies.get(term) ?? 0;
      if (!frequency) continue;
      const idf = Math.log(1 + (documents.length - (documentFrequency.get(term) ?? 0) + 0.5) / ((documentFrequency.get(term) ?? 0) + 0.5));
      score += idf * (frequency * 2.2) / (frequency + 1.2 * (0.25 + 0.75 * documentTerms.length / Math.max(1, averageLength)));
    }

    return { chunk, index, score };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
}

function topicHasMatch(chunks: SourceChunk[], topic: string) {
  const terms = [...new Set(topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
  if (!terms.length) return true;
  const normalized = chunks.map((chunk) => `${chunk.heading ?? ""} ${chunk.text}`.toLowerCase()).join("\n");
  return terms.some((term) => normalized.includes(term));
}

function prepareLessonChunks(chunks: SourceChunk[]) {
  const cleaned: SourceChunk[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const text = cleanText(chunk.text);
    const duplicateKey = text.toLowerCase().replace(/\s+/g, " ");
    if (!text || seen.has(duplicateKey)) continue;
    seen.add(duplicateKey);
    cleaned.push({ ...chunk, text });
  }

  const paragraphs: SourceChunk[] = [];
  let buffer: SourceChunk | null = null;
  const flush = () => {
    if (buffer) paragraphs.push(buffer);
    buffer = null;
  };
  for (const chunk of cleaned) {
    if (chunk.text.length > 1_500) {
      flush();
      let offset = 0;
      let part = 1;
      while (offset < chunk.text.length) {
        const end = Math.min(chunk.text.length, offset + 1_250);
        const cut = end < chunk.text.length ? Math.max(chunk.text.lastIndexOf(". ", end), chunk.text.lastIndexOf(" ", end)) : end;
        const takeEnd = cut > offset + 700 ? cut + 1 : end;
        paragraphs.push({ ...chunk, id: `${chunk.id}:part:${part++}`, text: chunk.text.slice(offset, takeEnd).trim() });
        offset = takeEnd;
      }
      continue;
    }
    if (!buffer) buffer = { ...chunk };
    else {
      buffer = mergeChunks(buffer, chunk);
    }
    if (buffer.text.length >= 1_000) flush();
  }
  flush();
  return paragraphs;
}

export function selectLessonPlanChunks(chunks: SourceChunk[], topic: string, className = "", periodMinutes = 40) {
  const prepared = prepareLessonChunks(chunks);
  const ranked = bm25Rank(prepared, topic);
  const selected: SourceChunk[] = [];
  let sourceCharacters = 0;
  for (const { chunk } of ranked) {
    if (sourceCharacters + chunk.text.length > MAX_SOURCE_CHARACTERS) continue;
    selected.push(chunk);
    sourceCharacters += chunk.text.length;
  }
  let requestCharacters = requestBody(topic, className, periodMinutes, selected.map(({ id, heading, text }) => ({ id, heading, text })), 0.4).length;
  while (selected.length && requestCharacters > MAX_REQUEST_CHARACTERS) {
    selected.pop();
    requestCharacters = requestBody(topic, className, periodMinutes, selected.map(({ id, heading, text }) => ({ id, heading, text })), 0.4).length;
  }
  return { chunks: selected, usedTokens: estimateTokens(requestBody(topic, className, periodMinutes, selected.map(({ id, heading, text }) => ({ id, heading, text })), 0.4)), requestCharacters, partial: selected.length < prepared.length };
}

export async function generateLessonPlan(args: { topic: string; className: string; periodMinutes: number; chunks: SourceChunk[]; fetcher?: typeof fetch }) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("AI lesson generation is not configured.");
  const chunks = args.chunks.filter((chunk) => chunk.text.trim());
  if (!chunks.length) throw new Error("The selected materials contain no readable text.");
  const fetcher = args.fetcher ?? fetch;
  let lastError = "";
  let chunkTextScale = 1;
  for (let retry = 0; retry <= MAX_RETRIES; retry += 1) {
    let responseStatus = 0;
    try {
      const selection = selectLessonPlanChunks(chunks, args.topic, args.className, args.periodMinutes);
      const retryChunks = chunkTextScale < 1 ? selection.chunks.map((chunk) => ({ ...chunk, text: chunk.text.slice(0, Math.ceil(chunk.text.length * chunkTextScale)) })) : selection.chunks;
      const body = requestBody(args.topic, args.className, args.periodMinutes, retryChunks.map(({ id, heading, text }) => ({ id, heading, text })), retry ? 0.2 : 0.4);
      const requestTokens = estimateTokens(body);
      developmentLog("request prepared", {
        retry,
        estimatedRequestTokens: requestTokens,
        estimatedResponseReserveTokens: RESPONSE_RESERVE_TOKENS,
        estimatedTotalTokens: requestTokens + RESPONSE_RESERVE_TOKENS,
        chunksSent: retryChunks.length,
        chunksAvailable: chunks.length,
        partial: selection.partial,
        requestCharacters: body.length,
        chunkLengths: retryChunks.map((chunk) => ({ id: chunk.id, characters: chunk.text.length })),
        temperature: retry ? 0.2 : 0.4,
      });
      if (body.length > MAX_REQUEST_CHARACTERS) throw new Error(`Lesson generation request exceeded ${MAX_REQUEST_CHARACTERS} characters.`);
      const response = await fetcher("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(45000),
        body,
      });
      responseStatus = response.status;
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
      const citationText = [
        ...plan.objectives,
        ...plan.timedSections.map((section) => section.activity),
        ...plan.teachingPoints,
        ...plan.examples,
        ...plan.questionsToAsk,
        ...plan.homework,
      ].join("\n");
      const citedIds = [...citationText.matchAll(/\[([^\[\]\r\n]+)\]/g)].map((match) => match[1]).filter((id) => validChunks.has(id));
      const chunkIds = [...new Set(citedIds)];
      const selectedCharacters = selection.chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);
      const supported = selectedCharacters >= 200 && topicHasMatch(selection.chunks, args.topic);
      const warning = supported ? "" : "There isn't enough readable material matching this topic. The selected PDF may be an image or scan.";
      plan.objectives = plan.objectives.map(stripSourceCitations);
      plan.teachingPoints = plan.teachingPoints.map(stripSourceCitations);
      plan.examples = plan.examples.map(stripSourceCitations);
      plan.questionsToAsk = plan.questionsToAsk.map(stripSourceCitations);
      plan.homework = plan.homework.map(stripSourceCitations);
      plan.timedSections = plan.timedSections.map((section) => ({ ...section, activity: stripSourceCitations(section.activity) }));
      plan.sourceCoverage = { supported, message: [warning, selection.partial ? "The chapter was only partly covered because the selected material exceeded the input budget." : ""].filter(Boolean).join(" "), chunkIds };
      return plan;
    } catch (reason) {
      if (responseStatus === 413) chunkTextScale *= 0.5;
      lastError = reason instanceof Error ? reason.message : "Lesson generation failed.";
      if (retry === MAX_RETRIES) throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}
