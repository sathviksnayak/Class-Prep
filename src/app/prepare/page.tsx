import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { PrepareClient } from "./PrepareClient";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export default async function PreparePage({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const { plan: selectedId } = await searchParams;
  const [documents, plans] = await Promise.all([
    prisma.document.findMany({ where: { userId: session.user.id }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.lessonPlan.findMany({ where: { userId: session.user.id }, orderBy: { updatedAt: "desc" } }),
  ]);
  const mapped = plans.map((plan) => ({ id: plan.id, title: plan.title, topic: plan.topic, className: plan.className, periodMinutes: plan.periodMinutes, sourceCoverage: plan.sourceCoverage as never, objectives: plan.objectives as string[], timedSections: plan.timedSections as never, teachingPoints: plan.teachingPoints as string[], examples: plan.examples as string[], questionsToAsk: plan.questionsToAsk as string[], homework: plan.homework as string[] }));
  return <PrepareClient documents={documents} initialPlans={selectedId ? [...mapped.filter((item) => item.id === selectedId), ...mapped.filter((item) => item.id !== selectedId)] : mapped} />;
}
