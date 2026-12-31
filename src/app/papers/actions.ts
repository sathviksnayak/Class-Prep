"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { generatedPaperDeleteWhere } from "@/lib/paper-ownership";

export async function deleteGeneratedPaper(paperId: string) {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Please sign in.");
  const result = await prisma.generatedPaper.deleteMany({ where: generatedPaperDeleteWhere(paperId, session.user.id) });
  if (result.count !== 1) throw new Error("Paper not found or you do not have permission to delete it.");
  revalidatePath("/papers");
  revalidatePath("/dashboard");
  revalidatePath("/generate");
  return { ok: true };
}
