import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerDownRight,
  Loader2,
  RotateCcw,
  SendHorizontal,
  Square,
  X,
} from "lucide-react";
import type { PageMatch } from "../types";
import { t, useLang } from "../lib/i18n";

export interface ReaderLensProps {
  visible: boolean;
  mode: "flip" | "explain" | "definition";
  promptLabel: string;
  targetPage: number | null;
  jumpBackPage: number | null;
  matches: PageMatch[];
  activeMatchIdx: number;
  streamText: string;
  isStreaming: boolean;
  genDownloadPct: number | null;
  genError: string | null;
  error: string | null;
  onSelectMatch: (idx: number) => void;
  onJumpBack: () => void;
  onStop: () => void;
  onRetryGen: () => void;
  onAskFollowUp: (question: string) => void;
  onSaveToNotes?: (page: number, content: string) => void;
  onExplainPage: (page: number) => void;
  onClose: () => void;
  /** Set while the reader is asked whether to download the AI model (size label, e.g. "147 MB"). */
  modelAsk?: string | null;
  onAcceptModel?: () => void;
  onDeclineModel?: () => void;
  /** Size label shown on AI buttons until the model is on this device; null once it is. */
  aiSizeHint?: string | null;
  /** The page text is Vietnamese, which the small AI model reads poorly. */
  pageIsVietnamese?: boolean;
  /** One-time offer of the small search model, with its size label (e.g. "2.2 MB"). */
  searchOffer?: string | null;
  onAcceptSearchModel?: () => void;
  onDeclineSearchModel?: () => void;
}

export const ReaderLens: React.FC<ReaderLensProps> = ({
  visible,
  mode,
  promptLabel,
  targetPage,
  jumpBackPage,
  matches,
  activeMatchIdx,
  streamText,
  isStreaming,
  genDownloadPct,
  genError,
  error,
  onSelectMatch,
  onJumpBack,
  onStop,
  onRetryGen,
  onAskFollowUp,
  onSaveToNotes,
  onExplainPage,
  onClose,
  modelAsk = null,
  onAcceptModel,
  onDeclineModel,
  aiSizeHint = null,
  pageIsVietnamese = false,
  searchOffer = null,
  onAcceptSearchModel,
  onDeclineSearchModel,
}) => {
  useLang();
  const [followUp, setFollowUp] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [minimized, setMinimized] = useState(false);

  // Auto-expand whenever a new prompt or mode triggers
  useEffect(() => {
    setMinimized(false);
    setSavedNote(false);
  }, [promptLabel, mode, visible]);

  if (!visible) return null;

  const activeMatch = matches[activeMatchIdx] || null;
  const headingLabel =
    mode === "explain"
      ? t("Page {n}", { n: targetPage ?? "" })
      : mode === "definition"
      ? t("Possible definition on p. {n}", { n: targetPage ?? "" })
      : targetPage
      ? t("Flipped to p. {n}", { n: targetPage })
      : t("Search");

  const handleCopy = () => {
    const textToCopy = streamText || activeMatch?.reason || "";
    if (!textToCopy) return;
    navigator.clipboard
      ?.writeText(textToCopy)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  return (
    <section
      aria-label={t("Search result and page summary")}
      className="fixed bottom-4 left-1/2 z-30 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 rounded-xl border border-[#e0e0e0] bg-[#ffffff]/96 shadow-[0_12px_40px_rgba(0,0,0,0.12)] backdrop-blur-md dark:border-[#2e2e2e] dark:bg-[#181818]/96 dark:shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
    >
      {/* Top Row: Context + Jump-Back + Controls */}
      <div
        className={`flex items-center justify-between gap-3 px-3.5 py-2 ${
          minimized ? "" : "border-b border-[#eeeeee] dark:border-[#262626]"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-code shrink-0 text-[11px] font-medium text-[#2563eb] dark:text-[#60a5fa]">
            {headingLabel}
          </span>
          {matches.length > 1 && (
            <span className="font-code shrink-0 text-[11px] text-[#6b6b6b]">
              ({activeMatchIdx + 1}/{matches.length})
            </span>
          )}
          {promptLabel && (
            <span className="truncate text-xs text-[#737373] dark:text-[#a3a3a3]">
              · “{promptLabel}”
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {jumpBackPage !== null && jumpBackPage !== targetPage && (
            <button
              type="button"
              onClick={onJumpBack}
              className="mr-1 inline-flex h-6 items-center gap-1 rounded-md border border-[#e5e5e5] bg-[#f7f7f7] px-2 text-[11px] font-medium text-[#171717] transition-colors hover:bg-[#ececec] dark:border-[#333333] dark:bg-[#222222] dark:text-[#ededed] dark:hover:bg-[#2d2d2d]"
            >
              <ArrowLeft className="h-3 w-3" />
              {t("Back to p. {n}", { n: jumpBackPage })}
            </button>
          )}

          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              title={t("Stop generating")}
              className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              {t("Stop")}
            </button>
          ) : streamText && !minimized ? (
            <>
              {onSaveToNotes && targetPage && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveToNotes(targetPage, streamText);
                    setSavedNote(true);
                    window.setTimeout(() => setSavedNote(false), 1800);
                  }}
                  title={t("Save summary into page {n} notes", { n: targetPage ?? "" })}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-[#525252] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
                >
                  {savedNote ? (
                    <>
                      <Check className="h-3 w-3 text-[#16a34a]" />
                      {t("Saved")}
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3 w-3" />
                      {t("Save note")}
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={handleCopy}
                title={t("Copy explanation")}
                aria-label={t("Copy explanation")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
              >
                {copied ? <Check className="h-3 w-3 text-[#16a34a]" /> : <Copy className="h-3 w-3" />}
              </button>
            </>
          ) : null}

          {matches.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => onSelectMatch(activeMatchIdx - 1)}
                aria-label={t("Previous matching page")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSelectMatch(activeMatchIdx + 1)}
                aria-label={t("Next matching page")}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#525252] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            title={minimized ? t("Expand") : t("Minimize to see the bottom of the page")}
            aria-label={minimized ? t("Expand answer panel") : t("Minimize answer panel")}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            {minimized ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close answer panel")}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#737373] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body: Live Streamed Tiny LM Explanation or Error (hidden when minimized) */}
      {!minimized && (
      <div className="px-4 py-3">
        {searchOffer && (
          <div
            role="group"
            aria-label={t("Search by meaning?")}
            className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-xs text-[#404040] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#d4d4d4]"
          >
            <span>
              {t("Search finds exact words now. A {size} search model also finds pages by meaning.", { size: searchOffer })}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onAcceptSearchModel}
                className="inline-flex h-7 items-center rounded-md bg-[#171717] px-2.5 text-[11px] font-medium text-white dark:bg-[#ededed] dark:text-[#111111]"
              >
                {t("Download ({size})", { size: searchOffer })}
              </button>
              <button
                type="button"
                onClick={onDeclineSearchModel}
                className="inline-flex h-7 items-center rounded-md border border-[#e5e5e5] px-2.5 text-[11px] font-medium dark:border-[#333333]"
              >
                {t("Words only")}
              </button>
            </span>
          </div>
        )}
        {error ? (
          <p className="text-xs text-[#dc2626] dark:text-[#f87171]">{error}</p>
        ) : (
          <div className="space-y-2.5">
            {genDownloadPct !== null && genDownloadPct < 100 && !streamText && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin text-[#2563eb] dark:text-[#60a5fa]" />
                    {aiSizeHint
                      ? t("Downloading the AI model ({size}). It stays on this device after.", { size: aiSizeHint })
                      : t("Downloading the AI model once. It stays on this device after.")}
                  </span>
                  <span className="font-code">{genDownloadPct}%</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-[#eeeeee] dark:bg-[#262626]">
                  <div
                    className="h-full bg-[#2563eb] transition-all duration-200 dark:bg-[#60a5fa]"
                    style={{ width: `${Math.max(4, genDownloadPct)}%` }}
                  />
                </div>
              </div>
            )}

            {modelAsk && !isStreaming && (
              <div
                role="group"
                aria-label={t("Download the AI model?")}
                className="space-y-2 rounded-md border border-[#e5e5e5] bg-[#fafafa] px-3 py-2.5 text-xs text-[#404040] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#d4d4d4]"
              >
                <p>
                  {t("Summaries and answers use a small AI model that runs on this device. It downloads once ({size}) and can slow older phones while it works. Search does not need it.", { size: modelAsk })}
                </p>
                {pageIsVietnamese && (
                  <p className="text-[#92400e] dark:text-[#fcd34d]">
                    {t("This model reads mostly English, so a summary of a Vietnamese page may be wrong.")}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onAcceptModel}
                    className="inline-flex h-7 items-center rounded-md bg-[#171717] px-2.5 text-[11px] font-medium text-white dark:bg-[#ededed] dark:text-[#111111]"
                  >
                    {t("Download ({size})", { size: modelAsk })}
                  </button>
                  <button
                    type="button"
                    onClick={onDeclineModel}
                    className="inline-flex h-7 items-center rounded-md border border-[#e5e5e5] px-2.5 text-[11px] font-medium dark:border-[#333333]"
                  >
                    {t("Not now")}
                  </button>
                </div>
              </div>
            )}

            {streamText ? (
              <p className="text-[13px] leading-relaxed text-[#171717] dark:text-[#ededed]">
                {streamText}
                {isStreaming && (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-[#2563eb] align-middle dark:bg-[#60a5fa]"
                  />
                )}
              </p>
            ) : isStreaming && genDownloadPct === null ? (
              <p className="inline-flex items-center gap-2 text-xs text-[#737373] dark:text-[#a3a3a3]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563eb] dark:text-[#60a5fa]" />
                {t("Reading page {n}…", { n: targetPage ?? "" })}
              </p>
            ) : activeMatch && !modelAsk ? (
              <p className="text-[13px] leading-relaxed text-[#404040] dark:text-[#d4d4d4]">
                {activeMatch.reason}
              </p>
            ) : null}

            {streamText && !isStreaming && (
              <p className="text-[11px] text-[#6b6b6b] dark:text-[#a3a3a3]">
                {t("Written by a small on-device AI. It can be wrong, so check the page.")}
                {pageIsVietnamese && (
                  <span className="block text-[#92400e] dark:text-[#fcd34d]">
                    {t("This model reads mostly English, so a summary of a Vietnamese page may be wrong.")}
                  </span>
                )}
              </p>
            )}

            {genError && !isStreaming && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[#fde68a] bg-[#fffbeb] px-2.5 py-1.5 text-[11px] text-[#92400e] dark:border-[#78350f] dark:bg-[#271b0d] dark:text-[#fcd34d]">
                <span>{genError}</span>
                <button
                  type="button"
                  onClick={onRetryGen}
                  className="inline-flex shrink-0 items-center gap-1 font-medium underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  {t("Retry")}
                </button>
              </div>
            )}

            {/* Candidate Page Switcher */}
            {matches.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f0f0f0] pt-2.5 dark:border-[#242424]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {matches.map((m, idx) => {
                    const active = idx === activeMatchIdx;
                    return (
                      <button
                        key={`${m.page}-${idx}`}
                        type="button"
                        onClick={() => onSelectMatch(idx)}
                        title={m.reason}
                        className={`inline-flex max-w-[210px] items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                          active
                            ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#60a5fa] dark:bg-[#172554]/50 dark:text-[#93c5fd]"
                            : "border-[#e5e5e5] bg-[#fafafa] text-[#525252] hover:bg-[#f0f0f0] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
                        }`}
                      >
                        <span className="font-code shrink-0 font-semibold">p.{m.page}</span>
                        <span className="truncate">{m.reason}</span>
                      </button>
                    );
                  })}
                </div>

                {targetPage && mode !== "explain" && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => onExplainPage(targetPage)}
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                  >
                    <CornerDownRight className="h-3 w-3" />
                    {aiSizeHint
                      ? t("Summarize p. {n} with AI ({size})", { n: targetPage, size: aiSizeHint })
                      : t("Summarize p. {n}", { n: targetPage })}
                  </button>
                )}
              </div>
            )}

            {/* Inline 1-line Follow-Up Question scoped to the active page */}
            {targetPage && !isStreaming && !modelAsk && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = followUp.trim();
                  if (!q) return;
                  setFollowUp("");
                  onAskFollowUp(q);
                }}
                className="flex items-center gap-2 border-t border-[#f0f0f0] pt-2 dark:border-[#242424]"
              >
                <input
                  type="text"
                  value={followUp}
                  onChange={(e) => setFollowUp(e.target.value)}
                  placeholder={t("Ask a follow-up about p. {n}…", { n: targetPage ?? "" })}
                  aria-label={t("Ask a follow-up about page {n}", { n: targetPage ?? "" })}
                  enterKeyHint="send"
                  className="h-7 flex-1 rounded-md border border-[#e5e5e5] bg-[#f8f8f8] px-2.5 text-xs text-[#171717] placeholder:text-[#6b6b6b] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
                />
                <button
                  type="submit"
                  disabled={!followUp.trim()}
                  aria-label={t("Send follow-up")}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#171717] text-white transition-opacity disabled:opacity-30 dark:bg-[#ededed] dark:text-[#111111]"
                >
                  <SendHorizontal className="h-3.5 w-3.5" />
                </button>
              </form>
            )}
          </div>
        )}
      </div>
      )}
    </section>
  );
};
