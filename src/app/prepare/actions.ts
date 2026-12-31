"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { buildChunks, type SourceChunk } from "@/lib/test-paper-generation";
import { supabaseAdmin, STORAGE_BUCKET, assertPrivateStorageBucket } from "@/lib/supabase";
import { generateLessonPlan, type LessonPlanData } from "@/lib/lesson-plan";
import { createLessonPlanDocx, createLessonPlanPdf } from "@/lib/lesson-plan-export";

async function ownerId() {
  const id = (await auth())?.user?.id;
  if (!id) throw new Error("Please sign in.");
  return id;
}

async function selectedChunks(documentIds: string[], userId: string): Promise<SourceChunk[]> {
  const documents = await prisma.document.findMany({ where: { id: { in: documentIds }, userId }, select: { id: true, name: true, storagePath: true, extractedText: true } });
  const resources = await Promise.all(documents.map(async (document) => {
    let text = document.extractedText ?? "";
    if (!text.trim()) {
      await assertPrivateStorageBucket();
      const { data, error } = await supabaseAdmin.storage.from(STORAGE_BUCKET).download(document.storagePath);
      if (error || !data) throw new Error(`Could not read ${document.name}.`);
      text = await data.text();
    }
    return { id: document.id, name: document.name, text };
  }));
  return buildChunks(resources);
}

export async function createLessonPlan(input: { documentIds: string[]; topic: string; className: string; periodMinutes: number }) {
  const userId = await ownerId();
  if (!input.documentIds.length || !input.topic.trim() || !input.className.trim() || !Number.isInteger(input.periodMinutes) || input.periodMinutes < 5) throw new Error("Choose material, topic, class and a valid period length.");
  const chunks = await selectedChunks(input.documentIds, userId);
  const plan = await generateLessonPlan({ topic: input.topic.trim(), className: input.className.trim(), periodMinutes: input.periodMinutes, chunks });
  const record = await prisma.lessonPlan.create({ data: {
    userId, title: plan.title, topic: plan.topic, className: plan.className, periodMinutes: plan.periodMinutes,
    selectedDocumentIds: input.documentIds as unknown as Prisma.InputJsonValue,
    sourceChunkIds: plan.sourceCoverage.chunkIds as unknown as Prisma.InputJsonValue,
    objectives: plan.objectives as unknown as Prisma.InputJsonValue,
    timedSections: plan.timedSections as unknown as Prisma.InputJsonValue,
    teachingPoints: plan.teachingPoints as unknown as Prisma.InputJsonValue,
    examples: plan.examples as unknown as Prisma.InputJsonValue,
    questionsToAsk: plan.questionsToAsk as unknown as Prisma.InputJsonValue,
    homework: plan.homework as unknown as Prisma.InputJsonValue,
    sourceCoverage: plan.sourceCoverage as unknown as Prisma.InputJsonValue,
  } });
  revalidatePath("/prepare");
  return { id: record.id };
}

export async function updateLessonPlan(id: string, plan: LessonPlanData) {
  const userId = await ownerId();
  const result = await prisma.lessonPlan.updateMany({ where: { id, userId }, data: {
    title: plan.title, topic: plan.topic, className: plan.className, periodMinutes: plan.periodMinutes,
    objectives: plan.objectives as unknown as Prisma.InputJsonValue,
    timedSections: plan.timedSections as unknown as Prisma.InputJsonValue,
    teachingPoints: plan.teachingPoints as unknown as Prisma.InputJsonValue,
    examples: plan.examples as unknown as Prisma.InputJsonValue,
    questionsToAsk: plan.questionsToAsk as unknown as Prisma.InputJsonValue,
    homework: plan.homework as unknown as Prisma.InputJsonValue,
  } });
  if (!result.count) throw new Error("Lesson plan not found.");
  revalidatePath("/prepare");
  return { ok: true };
}

export async function deleteLessonPlan(id: string) {
  const userId = await ownerId();
  const result = await prisma.lessonPlan.deleteMany({ where: { id, userId } });
  if (!result.count) throw new Error("Lesson plan not found.");
  revalidatePath("/prepare");
  return { ok: true };
}

export async function exportLessonPlan(id: string, format: "docx" | "pdf") {
  const userId = await ownerId();
  const record = await prisma.lessonPlan.findFirst({ where: { id, userId } });
  if (!record) throw new Error("Lesson plan not found.");
  const plan = { title: record.title, topic: record.topic, className: record.className, periodMinutes: record.periodMinutes, objectives: record.objectives as string[], timedSections: record.timedSections as LessonPlanData["timedSections"], teachingPoints: record.teachingPoints as string[], examples: record.examples as string[], questionsToAsk: record.questionsToAsk as string[], homework: record.homework as string[], sourceCoverage: record.sourceCoverage as LessonPlanData["sourceCoverage"] };
  const file = format === "docx" ? createLessonPlanDocx(plan) : await createLessonPlanPdf(plan);
  return { fileName: file.fileName, base64: file.buffer.toString("base64") };
}
