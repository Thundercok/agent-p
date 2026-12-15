import React, { useRef } from "react";
import { X } from "lucide-react";
import { isApplePlatform, shortcutLabel } from "../lib/readerKeys";
import { useFocusTrap } from "../lib/useFocusTrap";
import { t, tk, useLang } from "../lib/i18n";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: tk("Navigation"),
    items: [
      { keys: ["Mod+K", "/"], label: tk("Describe or search for a page") },
      { keys: ["G"], label: tk("Jump to page number or book label") },
      { keys: ["←", "→"], label: tk("Previous / next page (or [ / ])") },
      { keys: ["Alt+←", "Alt+→"], label: tk("Back / forward in reading history") },
      { keys: ["Home", "End"], label: tk("First / last page") },
    ],
  },
  {
    title: tk("Reading & View"),
    items: [
      { keys: ["S"], label: tk("Toggle contents & study sidebar") },
      { keys: ["0"], label: tk("Fit page to width") },
      { keys: ["2"], label: tk("Toggle single page / two-page spread") },
      { keys: ["Mod++", "Mod+-"], label: tk("Zoom the PDF in / out (or Ctrl + scroll)") },
      { keys: ["E"], label: tk("Explain current page locally") },
    ],
  },
  {
    title: tk("Study & Notes"),
    items: [
      { keys: ["B"], label: tk("Pin / unpin current page") },
      { keys: ["N"], label: tk("Add a note for current page") },
      { keys: ["H"], label: tk("Highlight selected text in yellow") },
      { keys: ["Esc"], label: tk("Close modal, lens, or clear search") },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, open);
  useLang();
  if (!open) return null;
  const apple = isApplePlatform(typeof navigator === "undefined" ? undefined : navigator);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Keyboard shortcuts")}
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
            {t("Keyboard shortcuts")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close shortcuts")}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-4 py-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#737373] dark:text-[#8a8a8a]">
                {t(group.title)}
              </p>
              <div className="space-y-1">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3 py-1 text-xs"
                  >
                    <span className="text-[#404040] dark:text-[#d4d4d4]">{t(item.label)}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="font-code rounded border border-[#e0e0e0] bg-[#f7f7f7] px-1.5 py-0.5 text-[11px] font-medium text-[#171717] dark:border-[#333333] dark:bg-[#222222] dark:text-[#ededed]"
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
          {t("Tip: click any highlighted passage on the page to change its color, add a note, or remove it.")}
        </div>
      </div>
    </div>
  );
};
