import React, { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { t, useLang } from "../lib/i18n";

export interface MoreMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Tailwind classes that hide the item where the header already shows the same button. */
  hideClass: string;
}

/**
 * On narrow screens the header hides some buttons; this menu holds them so every action stays
 * one tap away on a phone.
 */
export const HeaderMoreMenu: React.FC<{ items: MoreMenuItem[]; className?: string }> = ({ items, className = "" }) => {
  useLang();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape closes only the menu; it must not also clear the reader's search.
      e.stopPropagation();
      setOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keyboard users land on the first item, and the arrow keys move between the visible ones.
  const menuRef = useRef<HTMLDivElement | null>(null);
  const visibleItems = () =>
    [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])].filter(
      (b) => b.offsetParent !== null
    );
  useEffect(() => {
    if (open) visibleItems()[0]?.focus();
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={t("More actions")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
            const list = visibleItems();
            if (list.length === 0) return;
            e.preventDefault();
            e.stopPropagation();
            const at = list.indexOf(document.activeElement as HTMLButtonElement);
            const next =
              e.key === "Home" ? 0
              : e.key === "End" ? list.length - 1
              : e.key === "ArrowDown" ? (at + 1) % list.length
              : (at - 1 + list.length) % list.length;
            list[next].focus();
          }}
          className="absolute right-0 top-9 z-50 min-w-48 rounded-lg border border-[#e5e5e5] bg-[#ffffff] py-1 shadow-xl dark:border-[#2e2e2e] dark:bg-[#1c1c1c]"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`${item.hideClass} block w-full px-3 py-2.5 text-left text-sm text-[#262626] hover:bg-[#f4f4f4] disabled:opacity-40 dark:text-[#e5e5e5] dark:hover:bg-[#262626]`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
