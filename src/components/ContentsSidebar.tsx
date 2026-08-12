import React, { useState } from "react";
import { Bookmark, FileText, Trash2, X } from "lucide-react";
import type { OutlineItem, StoredPdfMeta } from "../types";
import { formatBytes } from "../lib/pdfEngine";

interface ContentsSidebarProps {
  open: boolean;
  onClose: () => void;
  outline: OutlineItem[];
  currentPage: number;
  pinnedPages: number[];
  recentFiles: StoredPdfMeta[];
  activeFileId: string | null;
  onJumpToPage: (page: number) => void;
  onTogglePin: (page: number) => void;
  onOpenRecent: (id: string) => void;
  onDeleteRecent: (id: string) => void;
}

export const ContentsSidebar: React.FC<ContentsSidebarProps> = ({
  open,
  onClose,
  outline,
  currentPage,
  pinnedPages,
  recentFiles,
  activeFileId,
  onJumpToPage,
  onTogglePin,
  onOpenRecent,
  onDeleteRecent,
}) => {
  const [tab, setTab] = useState<"outline" | "pinned" | "recent">(
    outline.length > 0 ? "outline" : "recent"
  );

  if (!open) return null;

  return (
    <aside
      aria-label="Document contents and files"
      className="flex w-[276px] shrink-0 flex-col border-r border-[#e5e5e5] bg-[#ffffff] dark:border-[#262626] dark:bg-[#161616]"
    >
      <div className="flex items-center justify-between border-b border-[#e5e5e5] px-3 py-2 dark:border-[#262626]">
        <div className="flex items-center gap-1 text-xs font-medium">
          {(
            [
              { id: "outline", label: "Contents" },
              { id: "pinned", label: `Pinned (${pinnedPages.length})` },
              { id: "recent", label: "Files" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-md px-2 py-1 whitespace-nowrap shrink-0 transition-colors ${
                tab === item.id
                  ? "bg-[#f0f0f0] text-[#171717] dark:bg-[#262626] dark:text-[#f5f5f5]"
                  : "text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#f5f5f5]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sidebar"
          className="rounded p-1 text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#f5f5f5]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5">
        {tab === "outline" && (
          outline.length === 0 ? (
            <p className="px-2 py-6 text-xs leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
              This PDF has no embedded table of contents. Use the top search bar to describe
              any chapter or topic and jump straight to it.
            </p>
          ) : (
            <nav className="space-y-0.5">
              {outline.map((item, idx) => {
                const isHere = item.page === currentPage;
                return (
                  <button
                    key={`${item.page}-${idx}`}
                    type="button"
                    onClick={() => onJumpToPage(item.page)}
                    style={{ paddingLeft: `${8 + item.level * 12}px` }}
                    className={`flex w-full items-baseline justify-between gap-2 rounded-md py-1.5 pr-2 text-left text-xs transition-colors ${
                      isHere
                        ? "bg-[#eff6ff] font-medium text-[#1d4ed8] dark:bg-[#1e3a5f]/50 dark:text-[#93c5fd]"
                        : "text-[#262626] hover:bg-[#f5f5f5] dark:text-[#e5e5e5] dark:hover:bg-[#222222]"
                    }`}
                  >
                    <span className="truncate">{item.title}</span>
                    <span className="font-code shrink-0 text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                      {item.page}
                    </span>
                  </button>
                );
              })}
            </nav>
          )
        )}

        {tab === "pinned" && (
          <div className="space-y-1">
            {pinnedPages.length === 0 ? (
              <p className="px-2 py-6 text-xs leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
                Pin pages you keep returning to (like the start of Chapter 6) so they stay
                one click away whenever you reopen this PDF.
              </p>
            ) : (
              pinnedPages.map((p) => (
                <div
                  key={p}
                  className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs hover:bg-[#f5f5f5] dark:hover:bg-[#222222]"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToPage(p)}
                    className="flex flex-1 items-center gap-2 text-left text-[#171717] dark:text-[#ededed]"
                  >
                    <Bookmark className="h-3.5 w-3.5 fill-current text-[#2563eb] dark:text-[#60a5fa]" />
                    <span className="font-code">Page {p}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onTogglePin(p)}
                    aria-label={`Unpin page ${p}`}
                    className="rounded p-1 text-[#737373] hover:text-[#dc2626] dark:text-[#a3a3a3]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {tab === "recent" && (
          <div className="space-y-1">
            {recentFiles.length === 0 ? (
              <p className="px-2 py-6 text-xs text-[#737373] dark:text-[#a3a3a3]">
                PDFs you open are saved locally in your browser so you resume right where
                you left off.
              </p>
            ) : (
              recentFiles.map((file) => {
                const active = file.id === activeFileId;
                return (
                  <div
                    key={file.id}
                    className={`group flex items-start gap-2 rounded-md p-2 transition-colors ${
                      active
                        ? "bg-[#eff6ff] dark:bg-[#1e3a5f]/40"
                        : "hover:bg-[#f5f5f5] dark:hover:bg-[#222222]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenRecent(file.id)}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737373] dark:text-[#a3a3a3]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#171717] dark:text-[#ededed]">
                          {file.fileName}
                        </p>
                        <p className="mt-0.5 font-code text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                          p.{file.lastPage}/{file.pageCount} · {formatBytes(file.fileSize)}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRecent(file.id)}
                      aria-label={`Remove ${file.fileName}`}
                      className="rounded p-1 text-[#737373] opacity-0 transition-opacity hover:text-[#dc2626] group-hover:opacity-100 dark:text-[#a3a3a3]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
