"use client";

import { useState, useTransition } from "react";
import { createLessonPlan, deleteLessonPlan, exportLessonPlan, updateLessonPlan } from "./actions";
import { stripSourceCitations, type LessonPlanData } from "@/lib/lesson-plan";

type DocumentRow = { id: string; name: string };
type PlanRow = { id: string; title: string; topic: string; className: string; periodMinutes: number; sourceCoverage: LessonPlanData["sourceCoverage"]; objectives: string[]; timedSections: LessonPlanData["timedSections"]; teachingPoints: string[]; examples: string[]; questionsToAsk: string[]; homework: string[] };

function cleanPlan(plan: PlanRow): PlanRow {
  return {
    ...plan,
    objectives: plan.objectives.map(stripSourceCitations),
    teachingPoints: plan.teachingPoints.map(stripSourceCitations),
    examples: plan.examples.map(stripSourceCitations),
    questionsToAsk: plan.questionsToAsk.map(stripSourceCitations),
    homework: plan.homework.map(stripSourceCitations),
    timedSections: plan.timedSections.map((section) => ({ ...section, activity: stripSourceCitations(section.activity) })),
  };
}

function download(file: { fileName: string; base64: string }, type: string) {
  const binary = atob(file.base64); const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = file.fileName; anchor.click(); URL.revokeObjectURL(url);
}

export function PrepareClient({ documents, initialPlans }: { documents: DocumentRow[]; initialPlans: PlanRow[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [className, setClassName] = useState("");
  const [period, setPeriod] = useState("40");
  const [plans, setPlans] = useState(initialPlans);
  const [active, setActive] = useState<PlanRow | null>(initialPlans[0] ? cleanPlan(initialPlans[0]) : null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function generate() {
    setError(""); startTransition(async () => {
      try {
        const result = await createLessonPlan({ documentIds: selected, topic, className, periodMinutes: Number(period) });
        window.location.href = `/prepare?plan=${encodeURIComponent(result.id)}`;
      } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not prepare the lesson."); }
    });
  }
  function save() {
    if (!active) return;
    setError(""); startTransition(async () => {
      try { await updateLessonPlan(active.id, active); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save."); }
    });
  }
  function remove() {
    if (!active || !window.confirm(`Delete “${active.title}”?`)) return;
    setError(""); startTransition(async () => {
      try { await deleteLessonPlan(active.id); setPlans((current) => current.filter((item) => item.id !== active.id)); setActive(null); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete."); }
    });
  }
  function exportPlan(format: "docx" | "pdf") {
    if (!active) return;
    setError(""); startTransition(async () => {
      try {
        const file = await exportLessonPlan(active.id, format);
        download(file, format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not export."); }
    });
  }
  function setList(key: "objectives" | "teachingPoints" | "examples" | "questionsToAsk" | "homework", value: string) {
    if (!active) return;
    setActive({ ...active, [key]: value.split("\n").filter(Boolean) });
  }

  return <div className="cp-page"><div className="cp-container">
    <header className="flex flex-col gap-4 border-b border-[#e4eae5] pb-6 md:flex-row md:items-end md:justify-between"><div><p className="text-sm font-medium uppercase tracking-[0.14em] text-[#5a6a62]">Lesson preparation</p><h1 className="cp-heading mt-2">Prepare for class</h1><p className="mt-2 text-sm text-[#5a6a62]">Build a timed lesson plan from selected Library material.</p></div></header>
    {error ? <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
    <section className="cp-card cp-card-pad mt-8"><h2 className="text-lg font-semibold">Create a lesson plan</h2><div className="mt-5 grid gap-4 md:grid-cols-2"><label className="text-sm font-medium">Topic<input value={topic} onChange={(event) => setTopic(event.target.value)} className="cp-input mt-2" /></label><label className="text-sm font-medium">Class<input value={className} onChange={(event) => setClassName(event.target.value)} className="cp-input mt-2" /></label><label className="text-sm font-medium">Period length (minutes)<input type="number" min={5} value={period} onChange={(event) => setPeriod(event.target.value)} onBlur={(event) => setPeriod(String(Number(event.target.value) || 40))} className="cp-input mt-2" /></label><div><p className="text-sm font-medium">Library documents</p><div className="mt-2 max-h-48 space-y-2 overflow-auto rounded-xl border border-[#d8e0d9] p-3">{documents.length ? documents.map((document) => <label key={document.id} className="flex gap-2 text-sm"><input type="checkbox" checked={selected.includes(document.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, document.id] : current.filter((id) => id !== document.id))} />{document.name}</label>) : <p className="text-sm text-[#5a6a62]">No Library documents available.</p>}</div></div></div><button type="button" disabled={pending || !selected.length || !topic.trim() || !className.trim()} onClick={generate} className="mt-5 rounded-xl bg-[#2f6f4b] px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">{pending ? "Preparing…" : "Generate lesson plan"}</button></section>
    {active ? <section className="cp-card cp-card-pad mt-6"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-xl font-semibold">{active.title}</h2><p className="mt-1 text-sm text-[#5a6a62]">{active.topic} · {active.className} · {active.periodMinutes} minutes</p></div><div className="flex gap-2"><button type="button" onClick={save} disabled={pending} className="rounded-xl border px-3 py-2 text-sm">Save edits</button><button type="button" onClick={() => exportPlan("docx")} className="rounded-xl border px-3 py-2 text-sm">DOCX</button><button type="button" onClick={() => exportPlan("pdf")} className="rounded-xl border px-3 py-2 text-sm">PDF</button><button type="button" onClick={remove} className="rounded-xl border border-red-200 px-3 py-2 text-sm text-red-700">Delete</button></div></div><p className="mt-4 rounded-xl bg-[#f5f8f6] p-3 text-sm">{active.sourceCoverage.supported ? "Supported by selected material." : "Topic not found in selected material."} {active.sourceCoverage.message}</p><p className="mt-2 text-xs text-[#5a6a62]">Used parts: {active.sourceCoverage.chunkIds.join(", ") || "None"}</p><div className="mt-5 grid gap-5 md:grid-cols-2">{(["objectives", "teachingPoints", "examples", "questionsToAsk", "homework"] as const).map((key) => <label key={key} className="text-sm font-medium">{key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase())}<textarea rows={5} value={active[key].join("\n")} onChange={(event) => setList(key, event.target.value)} className="cp-input mt-2" /></label>)}</div><div className="mt-5"><h3 className="font-semibold">Timed sections</h3><p className="text-sm text-[#5a6a62]">Total: {active.timedSections.reduce((sum, item) => sum + item.minutes, 0)} / {active.periodMinutes} minutes</p>{active.timedSections.map((section, index) => <div key={index} className="mt-3 grid gap-2 md:grid-cols-[6rem_1fr]"><input type="number" value={section.minutes} onChange={(event) => setActive({ ...active, timedSections: active.timedSections.map((item, itemIndex) => itemIndex === index ? { ...item, minutes: Number(event.target.value) } : item) })} className="cp-input" /><input value={`${section.title}: ${section.activity}`} onChange={(event) => { const [title, ...rest] = event.target.value.split(":"); setActive({ ...active, timedSections: active.timedSections.map((item, itemIndex) => itemIndex === index ? { ...item, title: title.trim(), activity: rest.join(":").trim() } : item) }) }} className="cp-input" /></div>)}</div></section> : plans.length ? <section className="cp-card cp-card-pad mt-6"><h2 className="font-semibold">Saved lesson plans</h2><ul className="mt-3 divide-y">{plans.map((plan) => <li key={plan.id}><button type="button" onClick={() => setActive(cleanPlan(plan))} className="w-full py-3 text-left"><span className="font-medium">{plan.title}</span><span className="block text-xs text-[#5a6a62]">{plan.topic} · {plan.className}</span></button></li>)}</ul></section> : null}
  </div></div>;
}
