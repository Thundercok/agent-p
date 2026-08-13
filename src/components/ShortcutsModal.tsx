import React, { useRef } from "react";
import { X } from "lucide-react";
import { isApplePlatform, shortcutLabel } from "../lib/readerKeys";
import { useFocusTrap } from "../lib/useFocusTrap";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: "Navigation",
    items: [
      { keys: ["Mod+K", "/"], label: "Describe or search for a page" },
      { keys: ["G"], label: "Jump to page number or book label" },
      { keys: ["←", "→"], label: "Previous / next page (or [ / ])" },
      { keys: ["Alt+←", "Alt+→"], label: "Back / forward in reading history" },
      { keys: ["Home", "End"], label: "First / last page" },
    ],
  },
  {
    title: "Reading & View",
    items: [
      { keys: ["S"], label: "Toggle contents & study sidebar" },
      { keys: ["0"], label: "Fit page to width" },
      { keys: ["2"], label: "Toggle single page / two-page spread" },
      { keys: ["Mod++", "Mod+-"], label: "Zoom the PDF in / out (or Ctrl + scroll)" },
      { keys: ["E"], label: "Explain current page locally" },
    ],
  },
  {
    title: "Study & Notes",
    items: [
      { keys: ["B"], label: "Pin / unpin current page" },
      { keys: ["N"], label: "Add a note for current page" },
      { keys: ["H"], label: "Highlight selected text in yellow" },
      { keys: ["Esc"], label: "Close modal, lens, or clear search" },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, open);
  if (!open) return null;
  const apple = isApplePlatform(typeof navigator === "undefined" ? undefined : navigator);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[#e5e5e5] bg-[#ffffff] shadow-2xl dark:border-[#2e2e2e] dark:bg-[#161616]"
      >
        <div className="flex items-center justify-between border-b border-[#ececec] px-4 py-3 dark:border-[#262626]">
          <h2 className="text-sm font-semibold text-[#171717] dark:text-[#ededed]">
            Keyboard Shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#737373] dark:text-[#8a8a8a]">
                {group.title}
              </p>
              <div className="space-y-1">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3 py-1 text-xs"
                  >
                    <span className="text-[#404040] dark:text-[#d4d4d4]">{item.label}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="font-code rounded border border-[#e0e0e0] bg-[#f7f7f7] px-1.5 py-0.5 text-[10px] font-medium text-[#171717] dark:border-[#333333] dark:bg-[#222222] dark:text-[#ededed]"
                        >
                          {shortcutLabel(k, apple)}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-[#ececec] px-4 py-2.5 text-[11px] text-[#737373] dark:border-[#262626] dark:text-[#8a8a8a]">
          Tip: Click any highlighted passage on the page to change its color, add a note, or remove it.
        </div>
      </div>
    </div>
  );
};
