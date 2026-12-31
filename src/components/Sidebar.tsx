"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";

const navItems = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Library", href: "/library" },
  { label: "Create Test", href: "/generate" },
  { label: "Prepare for class", href: "/prepare" },
  { label: "My Papers", href: "/papers" },
];

export function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  return (
    <>
    <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-[#e4eae5] bg-[#f7faf7]/95 px-4 backdrop-blur print:hidden lg:hidden">
      <Link href="/dashboard" className="flex items-center gap-2 font-semibold"><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#2f6f4b] text-white">C</span>ClassPrep</Link>
      <button type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} onClick={() => setOpen((value) => !value)} className="grid h-10 w-10 place-items-center rounded-xl border border-[#d8e0d9] bg-white">☰</button>
    </header>
    {open ? <button aria-label="Close navigation overlay" onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-[#17251d]/30 lg:hidden" /> : null}
    <aside className={`${open ? "translate-x-0" : "-translate-x-full"} fixed inset-y-0 left-0 z-50 flex min-h-screen w-72 flex-col border-r border-[#e4eae5] bg-[#f7faf7] p-6 transition-transform print:hidden lg:static lg:z-auto lg:translate-x-0`}>
      <div className="mb-10 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2f6f4b] text-base font-semibold text-white">
          C
        </div>
        <div>
          <p className="text-lg font-semibold text-[#1f2d27]">ClassPrep</p>
        </div>
      </div>

      <nav className="space-y-2">
        {navItems.map((item) => {
          const isActive = pathname === item.href;

          return (
            <Link
              key={item.label}
              href={item.href}
              onClick={() => setOpen(false)}
              className={`flex items-center rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-[#e7f1ea] text-[#1f5d3d]"
                  : "text-[#485b53] hover:bg-[#edf3ee] hover:text-[#1f2d27]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto rounded-2xl border border-[#dfe7e1] bg-white p-4">
        <p className="text-xs uppercase tracking-[0.12em] text-[#5a6a62]">Workspace</p>
        <p className="mt-2 text-sm text-[#5a6a62]">Create, organize and manage classroom assessments.</p>
        <button
          type="button"
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="mt-4 w-full rounded-xl border border-[#d8e0d9] px-3 py-2 text-sm font-medium text-[#485b53] hover:bg-[#f5f8f6]"
        >
          Sign out
        </button>
      </div>
    </aside>
    </>
  );
}
