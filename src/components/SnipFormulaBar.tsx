import React, { lazy, Suspense, useEffect, useState } from "react";
import { Pencil, Sigma } from "lucide-react";
import type { FormulaProgress } from "../lib/formulaReader";
import { FORMULA_MODEL_BYTES, formatModelSize } from "../lib/modelConsent";
import { t, useLang } from "../lib/i18n";

// Without the preview (say, offline before its first load) the LaTeX itself still shows.
const FormulaPreview = lazy(() =>
  import("./FormulaPreview").catch(() => ({ default: (_: { latex: string }) => null }))
);

/** The one formula being read (or asked about), and which snip it belongs to. */
export type FormulaJob = { snipId: string } & (
  | { phase: "ask" }
  | FormulaProgress
  | { phase: "error"; error: string }
);

export interface SnipFormulaBarProps {
  latex?: string;
  /** This snip's job, or null when it has none. */
  job: FormulaJob | null;
  /** True while another snip is being read. */
  disabled: boolean;
  onStart: () => void;
  onAccept: () => void;
  onCancel: () => void;
  onEditLatex?: (latex: string) => void;
}

const MAX_LATEX_CHARS = 20_000;

const QUIET_BUTTON =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[#e4e4e7] px-2.5 text-[11.5px] font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-45 dark:border-[#2a2e38] dark:text-[#f4f4f5] dark:hover:bg-[#252830]";
const MAIN_BUTTON =
  "inline-flex h-7 shrink-0 items-center rounded-md bg-[#18181b] px-2.5 text-[11.5px] font-medium text-white transition-colors hover:bg-[#27272a] disabled:opacity-45 dark:bg-[#f4f4f5] dark:text-[#18181b] dark:hover:bg-[#e4e4e7]";
const NOTE = "text-[11.5px] leading-relaxed text-[#71717a] dark:text-[#9ca3af]";

const LatexText: React.FC<{ text: string }> = ({ text }) => (
  <pre className="font-code max-h-32 overflow-y-auto rounded-md bg-[#f4f4f5] px-2 py-1.5 text-[11px] leading-relaxed break-words whitespace-pre-wrap text-[#18181b] select-text dark:bg-[#252830] dark:text-[#f4f4f5]">
    {text}
  </pre>
);

export const SnipFormulaBar: React.FC<SnipFormulaBarProps> = ({
  latex,
  job,
  disabled,
  onStart,
  onAccept,
  onCancel,
  onEditLatex,
}) => {
  useLang();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(latex ?? "");

  useEffect(() => {
    if (!editing) setDraft(latex ?? "");
  }, [latex, editing]);

  const size = formatModelSize(FORMULA_MODEL_BYTES);
  const commitEdit = () => {
    const cleaned = draft.trim().slice(0, MAX_LATEX_CHARS);
    if (!cleaned || !onEditLatex) return;
    onEditLatex(cleaned);
    setEditing(false);
  };

  let body: React.ReactNode;

  if (job?.phase === "ask") {
    body = (
      <>
        <p className={NOTE}>
          {t("Reading formulas needs an AI model that runs on this device. It downloads once ({size}).", { size })}
        </p>
        <div className="flex gap-1.5">
          <button type="button" onClick={onAccept} className={MAIN_BUTTON}>
            {t("Download ({size})", { size })}
          </button>
          <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
            {t("Not now")}
          </button>
        </div>
      </>
    );
  } else if (job?.phase === "error") {
    body = (
      <div className="flex items-center justify-between gap-2">
        <p role="alert" className="text-[11.5px] leading-relaxed text-[#dc2626] dark:text-[#f87171]">
          {job.error}
        </p>
        <button type="button" onClick={onStart} className={QUIET_BUTTON}>
          {t("Retry")}
        </button>
      </div>
    );
  } else if (job) {
    body = (
      <>
        <div className="flex items-center justify-between gap-2">
          <p role="status" className={NOTE}>
            {job.phase === "download"
              ? t("Downloading the formula model… {pct}%", { pct: job.pct })
              : job.phase === "load"
                ? t("Starting the formula model…")
                : t("Reading the formula…")}
          </p>
          <button type="button" onClick={onCancel} className={QUIET_BUTTON}>
            {t("Cancel")}
          </button>
        </div>
        {job.phase === "read" && job.text && <LatexText text={job.text} />}
      </>
    );
  } else if (editing && onEditLatex) {
    body = (
      <>
        {draft.trim() && (
          <Suspense fallback={null}>
            <FormulaPreview latex={draft.trim()} />
          </Suspense>
        )}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(latex ?? "");
              setEditing(false);
            } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              commitEdit();
            }
          }}
          rows={3}
          maxLength={MAX_LATEX_CHARS}
          aria-label={t("Edit LaTeX")}
          className="font-code w-full resize-y rounded-md border border-[#2563eb] bg-[#ffffff] px-2 py-1.5 text-[11px] leading-relaxed text-[#18181b] focus:outline-none dark:border-[#60a5fa] dark:bg-[#111317] dark:text-[#f4f4f5]"
        />
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={commitEdit} disabled={!draft.trim()} className={MAIN_BUTTON}>
            {t("Save")}
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft(latex ?? "");
              setEditing(false);
            }}
            className={QUIET_BUTTON}
          >
            {t("Cancel")}
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        {latex && (
          <Suspense fallback={null}>
            <FormulaPreview latex={latex} />
          </Suspense>
        )}
        {latex && <LatexText text={latex} />}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onStart} disabled={disabled} className={QUIET_BUTTON}>
              <Sigma className="h-3.5 w-3.5" />
              <span>{t("Copy LaTeX")}</span>
            </button>
            {latex && onEditLatex && (
              <button
                type="button"
                onClick={() => {
                  setDraft(latex);
                  setEditing(true);
                }}
                aria-label={t("Edit LaTeX")}
                className={QUIET_BUTTON}
              >
                <Pencil className="h-3 w-3" />
                <span>{t("Edit")}</span>
              </button>
            )}
          </div>
          {latex && <p className={NOTE}>{t("Read by AI. Check it against the image.")}</p>}
        </div>
      </>
    );
  }

  return <div className="space-y-1.5 border-t border-[#f0f0f2] px-2.5 py-2 dark:border-[#242832]">{body}</div>;
};
