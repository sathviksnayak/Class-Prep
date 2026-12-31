import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/auth";
import { Button } from "@/components/Button";
import { Header } from "@/components/Header";
import { prisma } from "@/lib/prisma";
import { PaperDeleteActions } from "@/app/papers/PaperDeleteActions";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const firstName = session.user.name?.split(" ")[0] ?? "Teacher";
  const [documentCount, templateCount, paperCount, recentPapers, recentUploads] = await Promise.all([
    prisma.document.count({ where: { userId: session.user.id } }),
    prisma.testTemplate.count({ where: { userId: session.user.id } }),
    prisma.generatedPaper.count({ where: { userId: session.user.id } }),
    prisma.generatedPaper.findMany({ where: { userId: session.user.id }, orderBy: { updatedAt: "desc" }, take: 5, select: { id: true, status: true, updatedAt: true, paper: true } }),
    prisma.document.findMany({ where: { userId: session.user.id }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, name: true, type: true, createdAt: true } }),
  ]);
  const isNewUser = documentCount === 0 && templateCount === 0 && paperCount === 0;
  const formatDate = (date: Date) => date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  const paperLabel = (paper: unknown) => {
    const value = paper as { title?: string; totalMarks?: number };
    return { title: value.title || "Generated test paper", marks: typeof value.totalMarks === "number" ? `${value.totalMarks} marks` : "Marks unavailable" };
  };

  return (
    <main className="cp-page">
        <div className="cp-container">
          <Header
            title={`Good to see you, ${firstName}`}
            subtitle="Create assessments, organize materials and keep your paper history in one place."
            action={<Button href="/generate">Create test paper</Button>}
          />

          {isNewUser ? <section className="cp-card cp-card-pad mt-8">
            <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between"><div><p className="text-sm font-semibold text-[#2f6f4b]">Start here</p><h2 className="mt-1 text-xl font-semibold">Create your first test paper in 3 steps</h2></div><p className="text-sm text-[#5a6a62]">A few minutes to a ready-to-review paper.</p></div>
            <ol className="mt-6 grid gap-3 md:grid-cols-3">
              {[["1", "Upload material", "Add PDFs or DOCX files to your Library.", "/library"], ["2", "Choose a template", "Start with a reusable test structure.", "/generate"], ["3", "Generate", "Select resources and review the paper.", "/generate"]].map(([number, title, copy, href]) => <li key={number} className="rounded-2xl bg-[#f5f8f6] p-4"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#dfeee5] text-sm font-bold text-[#2f6f4b]">{number}</span><h3 className="mt-3 font-semibold">{title}</h3><p className="mt-1 text-sm text-[#5a6a62]">{copy}</p><Link href={href} className="mt-3 inline-block text-sm font-semibold text-[#2f6f4b] hover:underline">Continue →</Link></li>)}
            </ol>
          </section> : null}

          <section className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[["Documents", documentCount, "/library"], ["Templates", templateCount, "/papers"], ["Papers", paperCount, "/papers"]].map(([label, count, href]) => <Link key={String(label)} href={String(href)} className="cp-card cp-card-pad transition hover:-translate-y-0.5 hover:border-[#bcd4c2]"><p className="text-sm font-medium text-[#5a6a62]">{String(label)}</p><p className="mt-3 text-3xl font-semibold">{String(count)}</p><p className="mt-2 text-xs font-semibold text-[#2f6f4b]">View {String(label).toLowerCase()} →</p></Link>)}
            <div className="cp-card cp-card-pad">
              <p className="text-sm font-medium text-[#5a6a62]">Quick actions</p>
              <div className="mt-3 grid gap-2">
                <Button href="/library" variant="secondary" className="justify-start">Upload material</Button>
                <Button href="/generate?mode=new" variant="secondary" className="justify-start">New template</Button>
                <Button href="/prepare" variant="secondary" className="justify-start">Prepare for class</Button>
              </div>
            </div>
          </section>

          <section className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]">
            <div className="cp-card cp-card-pad">
              <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Recent papers</h2><p className="mt-1 text-sm text-[#5a6a62]">Your latest generated assessments</p></div><Link href="/papers" className="text-sm font-semibold text-[#2f6f4b]">View all</Link></div>
              {recentPapers.length ? <ul className="mt-5 divide-y divide-[#edf1ee]">{recentPapers.map((record) => { const paper = paperLabel(record.paper); return               <li key={record.id} className="grid gap-2 py-4 first:pt-0 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"><div className="min-w-0"><p className="truncate font-medium">{paper.title}</p><p className="mt-1 text-xs text-[#718078]">{paper.marks} · {formatDate(record.updatedAt)}</p></div><span className={`w-fit rounded-full px-2.5 py-1 text-xs font-medium ${record.status === "ready" ? "bg-[#e7f1ea] text-[#285d40]" : record.status === "failed" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{record.status}</span><div className="flex items-center gap-3"><Link href={`/generate?paper=${record.id}`} className="text-sm font-semibold text-[#2f6f4b]">Open →</Link><PaperDeleteActions paperId={record.id} paperTitle={paper.title} /></div></li>; })}</ul> : <div className="cp-empty mt-5"><p className="font-medium">No papers yet</p><p className="mt-1 text-sm">Create your first test paper to see it here.</p><Button href="/generate" className="mt-4">Create test paper</Button></div>}
            </div>
            <div className="cp-card cp-card-pad">
              <div><h2 className="text-lg font-semibold">Recent uploads</h2><p className="mt-1 text-sm text-[#5a6a62]">Latest materials in your Library</p></div>
              {recentUploads.length ? <ul className="mt-5 divide-y divide-[#edf1ee]">{recentUploads.map((document) => <li key={document.id} className="py-4 first:pt-0"><p className="truncate font-medium">{document.name}</p><p className="mt-1 text-xs uppercase text-[#718078]">{document.type} · {formatDate(document.createdAt)}</p></li>)}</ul> : <div className="cp-empty mt-5"><p className="font-medium">No uploads yet</p><p className="mt-1 text-sm">Upload a PDF or DOCX to use as source material.</p><Button href="/library" variant="secondary" className="mt-4">Upload material</Button></div>}
            </div>
          </section>
        </div>
    </main>
  );
}
