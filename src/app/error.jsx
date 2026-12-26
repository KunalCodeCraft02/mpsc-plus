"use client";

import Link from "next/link";

export default function Error({ reset }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#f6f7fb] px-5">
      <section className="w-full max-w-md rounded-3xl bg-white p-7 text-center shadow-soft">
        <h1 className="text-xl font-bold text-ink">Something went wrong</h1>
        <p className="mt-2 text-sm text-muted">
          We could not load this page. Please try again or return to your dashboard.
        </p>
        <div className="mt-5 flex justify-center gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-bold text-white"
          >
            Try again
          </button>
          <Link
            href="/home"
            className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-ink"
          >
            Go home
          </Link>
        </div>
      </section>
    </main>
  );
}
