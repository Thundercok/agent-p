import { useRef, useState } from "react";
import { t, useLang } from "../lib/i18n";
import { useFocusTrap } from "../lib/useFocusTrap";

interface PasswordPromptProps {
  fileName: string;
  wrongBefore: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

/** Asks for the password of a locked PDF. The password only goes to pdf.js and is never stored. */
export function PasswordPrompt({ fileName, wrongBefore, onSubmit, onCancel }: PasswordPromptProps) {
  useLang();
  const dialogRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState("");
  useFocusTrap(dialogRef, true);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Password for {name}", { name: fileName })}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onSubmit(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onCancel();
          }
        }}
        className="w-full max-w-sm space-y-3 rounded-xl border border-[#e5e5e5] bg-[#ffffff] p-4 shadow-2xl dark:border-[#2e2e2e] dark:bg-[#161616]"
      >
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#171717] dark:text-[#ededed]">{t("This PDF is locked")}</h2>
          <p className="truncate text-xs text-[#737373] dark:text-[#a3a3a3]">{fileName}</p>
        </div>
        <input
          type="password"
          autoComplete="off"
          enterKeyHint="go"
          aria-label={t("PDF password")}
          aria-invalid={wrongBefore}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t("Password")}
          className="h-9 w-full rounded-lg border border-[#e5e5e5] bg-[#f8f8f8] px-3 text-sm text-[#171717] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
        />
        {wrongBefore && (
          <p role="alert" className="text-xs text-[#dc2626] dark:text-[#f87171]">
            {t("That password didn't open it. Try again.")}
          </p>
        )}
        <p className="text-[11px] text-[#737373] dark:text-[#a3a3a3]">
          {t("The password stays on this device and isn't saved.")}
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-8 items-center rounded-md border border-[#e5e5e5] px-3 text-xs font-medium text-[#404040] dark:border-[#333333] dark:text-[#d4d4d4]"
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={!value}
            className="inline-flex h-8 items-center rounded-md bg-[#171717] px-3 text-xs font-medium text-white disabled:opacity-40 dark:bg-[#ededed] dark:text-[#111111]"
          >
            {t("Open")}
          </button>
        </div>
      </form>
    </div>
  );
}
