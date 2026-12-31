"use client";

import { useState, useTransition } from "react";
import { deleteGeneratedPaper } from "./actions";

export function PaperDeleteActions({ paperId, paperTitle }: { paperId: string; paperTitle: string }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function remove() {
    setError("");
    startTransition(async () => {
      try {
        await deleteGeneratedPaper(paperId);
        setConfirming(false);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not delete this paper.");
      }
    });
  }

  return (
    <div className="mt-3">
      {confirming ? <div role="dialog" aria-label={`Delete ${paperTitle}`} className="rounded-xl border border-red-200 bg-red-50 p-3">
        <p className="text-sm text-red-900">Delete “{paperTitle}”? This cannot be undone.</p>
        {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
        <div className="mt-3 flex gap-2"><button type="button" disabled={pending} onClick={remove} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? "Deleting…" : "Delete paper"}</button><button type="button" disabled={pending} onClick={() => { setConfirming(false); setError(""); }} className="rounded-lg border border-red-200 px-3 py-2 text-sm">Cancel</button></div>
      </div> : <button type="button" onClick={() => setConfirming(true)} className="text-sm font-medium text-red-700">Delete</button>}
    </div>
  );
}
