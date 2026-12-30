import React from "react";
import { FileText, Loader2 } from "lucide-react";
import { t } from "../lib/i18n";

/**
 * Stands in for the reader while its code loads: the same frame (bar on top, a page below),
 * so the screen does not go blank and then rebuild itself when the reader arrives.
 */
export function ReaderShellFallback({ fileName }: { fileName?: string }) {
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f5f5f7] text-[#18181b] dark:bg-[#0e0f12] dark:text-[#f4f4f5]">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[#e4e4e7] bg-[#ffffff]/92 px-3 dark:border-[#27272a] dark:bg-[#16181d]/92">
        <FileText className="h-4 w-4 shrink-0 text-[#71717a]" aria-hidden="true" />
        {fileName && <span className="min-w-0 truncate text-[13px] font-medium">{fileName}</span>}
        <span role="status" className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-[#71717a] dark:text-[#a1a1aa]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {t("Loading reader…")}
        </span>
      </div>
      <div className="flex flex-1 justify-center overflow-hidden px-4 pt-6" aria-hidden="true">
        <div className="aspect-[1/1.414] w-full max-w-[720px] animate-pulse rounded-sm bg-white p-[8%] shadow-sm dark:bg-[#1c1e24]">
          <div className="mb-6 h-4 w-2/3 rounded bg-[#e4e4e7] dark:bg-[#2a2d35]" />
          {[92, 100, 96, 88, 100, 94, 70].map((w, i) => (
            <div key={i} className="mb-3 h-2.5 rounded bg-[#ececef] dark:bg-[#24272e]" style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}
