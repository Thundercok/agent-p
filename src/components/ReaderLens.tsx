import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerDownRight,
  Eye,
  EyeOff,
  GitBranch,
  HelpCircle,
  Loader2,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type {
  ExtractiveAnswer,
  ExtractedPdfTable,
  MatchRole,
  MicroBrief,
  PageMatch,
} from "../types";
import { t, tk, useLang } from "../lib/i18n";
import { formatTableAsMarkdown } from "../lib/tableExtractor";

function renderExtractedTables(
  tables: ExtractedPdfTable[],
  onJump: (page: number, highlight: string) => void
) {
  return (
    <div className="space-y-2 pt-1">
      {tables.slice(0, 2).map((tbl) => {
        const visibleRows = tbl.rows.slice(0, 8);
        return (
          <div
            key={tbl.id}
            className="overflow-hidden rounded-lg border border-[#e5e5e5] bg-[#fafafa] dark:border-[#2c2c2c] dark:bg-[#1c1c1c]"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#eaeaea] px-2.5 py-1.5 dark:border-[#2a2a2a]">
              <span className="truncate text-[11px] font-medium text-[#333333] dark:text-[#e0e0e0]">
                {tbl.caption || t("Extracted table")}
              </span>
              <button
                type="button"
                onClick={() => onJump(tbl.page, tbl.caption || tbl.headers.join(" "))}
                title={t("Go to page {n}", { n: tbl.page })}
                className="font-code shrink-0 rounded bg-[#eff6ff] px-1.5 py-0.5 text-[10px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
              >
                {t("p. {n}", { n: tbl.page })}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-[#e5e5e5] bg-[#f3f3f4] text-[#404040] dark:border-[#2d2d2d] dark:bg-[#242424] dark:text-[#d4d4d4]">
                    {tbl.headers.map((h, hIdx) => (
                      <th key={hIdx} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eeeeee] dark:divide-[#282828]">
                  {visibleRows.map((row, rIdx) => (
                    <tr key={rIdx} className="text-[#262626] dark:text-[#e5e5e5]">
                      {tbl.headers.map((_, cIdx) => (
                        <td key={cIdx} className="whitespace-nowrap px-2.5 py-1 tabular-nums">
                          {row[cIdx] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {tbl.rows.length > visibleRows.length && (
              <div className="border-t border-[#eeeeee] px-2.5 py-1 text-[10px] text-[#737373] dark:border-[#282828] dark:text-[#8a8a8a]">
                {t("Showing first {shown} of {total} rows", {
                  shown: visibleRows.length,
                  total: tbl.rows.length,
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const ROLE_LABELS: Record<MatchRole, string> = {
  definition: tk("Definition"),
  proof: tk("Proof"),
  example: tk("Example"),
  table: tk("Table"),
  figure: tk("Figure"),
  conclusion: tk("Conclusion"),
  comparison: tk("Comparison"),
  section: tk("Section"),
  semantic: tk("By meaning"),
};

export interface ReaderLensProps {
  visible: boolean;
  mode: "flip" | "explain" | "definition";
  promptLabel: string;
  targetPage: number | null;
  jumpBackPage: number | null;
  matches: PageMatch[];
  activeMatchIdx: number;
  extractiveAnswer?: ExtractiveAnswer | null;
  microBrief?: MicroBrief | null;
  streamText: string;
  isStreaming: boolean;
  genDownloadPct: number | null;
  genError: string | null;
  error: string | null;
  onSelectMatch: (idx: number) => void;
  onJumpToCitation?: (page: number, highlight: string) => void;
  onJumpBack: () => void;
  onStop: () => void;
  onRetryGen: () => void;
  onAskFollowUp: (question: string) => void;
  onAskWholeBook?: (question: string) => void;
  onOpenRelatedPages?: (page: number) => void;
  onSaveToNotes?: (page: number, content: string) => void;
  onExplainPage: (page: number) => void;
  onRequestAiRewrite?: () => void;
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
  /** Incrementing counter that toggles minimize/expand from keyboard shortcut (M). */
  toggleMinimizeSeq?: number;
}

export const ReaderLens: React.FC<ReaderLensProps> = ({
  visible,
  mode,
  promptLabel,
  targetPage,
  jumpBackPage,
  matches,
  activeMatchIdx,
  extractiveAnswer = null,
  microBrief = null,
  streamText,
  isStreaming,
  genDownloadPct,
  genError,
  error,
  onSelectMatch,
  onJumpToCitation,
  onJumpBack,
  onStop,
  onRetryGen,
  onAskFollowUp,
  onAskWholeBook,
  onOpenRelatedPages,
  onSaveToNotes,
  onExplainPage,
  onRequestAiRewrite,
  onClose,
  modelAsk = null,
  onAcceptModel,
  onDeclineModel,
  aiSizeHint = null,
  pageIsVietnamese = false,
  searchOffer = null,
  onAcceptSearchModel,
  onDeclineSearchModel,
  toggleMinimizeSeq = 0,
}) => {
  useLang();
  const [followUp, setFollowUp] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [briefTab, setBriefTab] = useState<"takeaways" | "prereqs" | "quiz">("takeaways");
  const [revealedQuiz, setRevealedQuiz] = useState<Record<number, boolean>>({});
  const prevToggleSeqRef = useRef(toggleMinimizeSeq);

  // Auto-expand whenever a new prompt or mode triggers
  useEffect(() => {
    setMinimized(false);
    setSavedNote(false);
    setBriefTab("takeaways");
    setRevealedQuiz({});
  }, [promptLabel, mode, visible, targetPage, microBrief]);

  // Toggle minimize/expand when triggered via keyboard shortcut (M)
  useEffect(() => {
    if (toggleMinimizeSeq !== prevToggleSeqRef.current) {
      prevToggleSeqRef.current = toggleMinimizeSeq;
      setMinimized((m) => !m);
    }
  }, [toggleMinimizeSeq]);

  const extractivePlainText = useMemo(() => {
    if (!extractiveAnswer) return "";
    if (extractiveAnswer.comparison) {
      const { sideA, sideB } = extractiveAnswer.comparison;
      return `${sideA.label} (${t("p. {n}", { n: sideA.page })}): ${sideA.sentence}\n${sideB.label} (${t("p. {n}", { n: sideB.page })}): ${sideB.sentence}`;
    }
    const parts: string[] = [];
    if (extractiveAnswer.citations.length > 0) {
      parts.push(
        extractiveAnswer.citations
          .map((c) => `${c.sentence} [${t("p. {n}", { n: c.page })}]`)
          .join("\n")
      );
    }
    if (extractiveAnswer.tables && extractiveAnswer.tables.length > 0) {
      parts.push(extractiveAnswer.tables.map((tbl) => formatTableAsMarkdown(tbl, 12)).join("\n\n"));
    }
    return parts.join("\n\n");
  }, [extractiveAnswer]);

  const microBriefPlainText = useMemo(() => {
    if (!microBrief) return "";
    if (briefTab === "quiz" && microBrief.quizCards.length > 0) {
      return microBrief.quizCards
        .map((q) => `Q: ${q.question}\nA: ${q.answer} [${t("p. {n}", { n: q.page })}]`)
        .join("\n\n");
    }
    if (briefTab === "prereqs" && microBrief.prerequisites.length > 0) {
      return microBrief.prerequisites
        .map((pr) => `${pr.term} [${t("p. {n}", { n: pr.page })}]: ${pr.snippet}`)
        .join("\n");
    }
    const parts: string[] = [];
    if (microBrief.bullets.length > 0) {
      parts.push(
        microBrief.bullets
          .map((b) => `• ${b.sentence} [${t("p. {n}", { n: b.page })}]`)
          .join("\n")
      );
    }
    if (microBrief.tables && microBrief.tables.length > 0) {
      parts.push(microBrief.tables.map((tbl) => formatTableAsMarkdown(tbl, 12)).join("\n\n"));
    }
    if (parts.length > 0) return parts.join("\n\n");
    return microBrief.headline;
  }, [microBrief, briefTab]);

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

  const hasMicroBrief =
    !streamText &&
    !isStreaming &&
    !modelAsk &&
    Boolean(
      microBrief &&
        (microBrief.bullets.length > 0 ||
          microBrief.prerequisites.length > 0 ||
          microBrief.quizCards.length > 0 ||
          (microBrief.tables && microBrief.tables.length > 0) ||
          microBrief.insufficientEvidence)
    );

  const hasExtractive =
    !streamText &&
    !isStreaming &&
    !modelAsk &&
    !hasMicroBrief &&
    Boolean(
      extractiveAnswer &&
        (extractiveAnswer.comparison ||
          extractiveAnswer.citations.length > 0 ||
          (extractiveAnswer.tables && extractiveAnswer.tables.length > 0))
    );

  const copyableText =
    streamText || microBriefPlainText || extractivePlainText || activeMatch?.reason || "";

  const handleCopy = () => {
    if (!copyableText) return;
    navigator.clipboard
      ?.writeText(copyableText)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const handleJumpCite = (page: number, highlight: string) => {
    if (onJumpToCitation) {
      onJumpToCitation(page, highlight);
      return;
    }
    const idx = matches.findIndex((m) => m.page === page);
    if (idx !== -1) onSelectMatch(idx);
  };

  return (
    <section
      aria-label={t("Search result and page summary")}
      className="fixed bottom-4 left-1/2 z-30 w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 rounded-xl border border-[#e0e0e0] bg-[#ffffff]/96 shadow-[0_12px_40px_rgba(0,0,0,0.12)] backdrop-blur-md dark:border-[#2e2e2e] dark:bg-[#181818]/96 dark:shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
    >
      {/* Top Row: Context + Jump-Back + Controls */}
      <div
        className={`flex items-center justify-between gap-2 sm:gap-3 px-3 sm:px-3.5 py-2 ${
          minimized ? "" : "border-b border-[#eeeeee] dark:border-[#262626]"
        }`}
      >
        <button
          type="button"
          onClick={() => setMinimized((m) => !m)}
          title={t("Click to expand or minimize (M)")}
          className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2 rounded-md px-1 -mx-1 py-0.5 -my-0.5 text-left transition-colors hover:bg-[#f5f5f5] dark:hover:bg-[#222222]"
        >
          <span className="font-code shrink-0 text-[11px] font-medium text-[#2563eb] dark:text-[#60a5fa]">
            {headingLabel}
          </span>
          {activeMatch?.role && !streamText && (
            <span className="hidden sm:inline shrink-0 rounded bg-[#f4f4f5] px-1.5 py-0.5 text-[10px] font-medium text-[#525252] dark:bg-[#262626] dark:text-[#a3a3a3]">
              {t(ROLE_LABELS[activeMatch.role])}
            </span>
          )}
          {matches.length > 1 && (
            <span className="font-code shrink-0 text-[11px] text-[#6b6b6b]">
              ({activeMatchIdx + 1}/{matches.length})
            </span>
          )}
          {promptLabel && (
            <span className="hidden sm:inline truncate text-xs text-[#737373] dark:text-[#a3a3a3]">
              · “{promptLabel}”
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {jumpBackPage !== null && jumpBackPage !== targetPage && (
            <button
              type="button"
              onClick={onJumpBack}
              className="mr-0.5 sm:mr-1 inline-flex h-6 items-center gap-1 rounded-md border border-[#e5e5e5] bg-[#f7f7f7] px-1.5 sm:px-2 text-[11px] font-medium text-[#171717] transition-colors hover:bg-[#ececec] dark:border-[#333333] dark:bg-[#222222] dark:text-[#ededed] dark:hover:bg-[#2d2d2d]"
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
          ) : (streamText || hasMicroBrief || hasExtractive) && !minimized ? (
            <>
              {onSaveToNotes && targetPage && (
                <button
                  type="button"
                  onClick={() => {
                    const content = streamText || microBriefPlainText || extractivePlainText;
                    if (!content) return;
                    onSaveToNotes(targetPage, content);
                    setSavedNote(true);
                    window.setTimeout(() => setSavedNote(false), 1800);
                  }}
                  title={t("Save summary into page {n} notes", { n: targetPage ?? "" })}
                  aria-label={t("Save summary into page {n} notes", { n: targetPage ?? "" })}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 sm:px-2 text-[11px] text-[#525252] hover:bg-[#f0f0f0] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:bg-[#262626] dark:hover:text-[#ededed]"
                >
                  {savedNote ? (
                    <>
                      <Check className="h-3 w-3 text-[#16a34a]" />
                      <span className="hidden sm:inline">{t("Saved")}</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3 w-3" />
                      <span className="hidden sm:inline">{t("Save note")}</span>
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

      {/* Body: Instant Cited Answer, Side-by-Side Comparison, or Streamed AI Brief */}
      {!minimized && (
        <div className="max-h-[55vh] overflow-y-auto px-4 py-3">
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
              ) : hasMicroBrief && microBrief ? (
                <div className="space-y-2.5">
                  {/* Top context label + sleek instant mode tabs (Takeaways / Prerequisites / Quiz) */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[#6b6b6b] dark:text-[#a3a3a3]">
                      {microBrief.kind === "selection"
                        ? t("Instant passage breakdown")
                        : microBrief.kind === "followup"
                        ? microBrief.scope === "crossref" && microBrief.referencedLabel
                          ? t("Found {label} on p. {n}", {
                              label: microBrief.referencedLabel,
                              n: microBrief.bullets[0]?.page ?? microBrief.tables?.[0]?.page ?? targetPage ?? "",
                            })
                          : microBrief.scope === "book"
                          ? t("Found across this PDF")
                          : t("Instant answer from p. {n}", { n: targetPage ?? "" })
                        : t("Instant page brief")}
                    </span>

                    {(microBrief.prerequisites.length > 0 || microBrief.quizCards.length > 0) && (
                      <div
                        role="tablist"
                        aria-label={t("Brief view")}
                        className="inline-flex items-center rounded-md border border-[#e5e5e5] bg-[#f4f4f4] p-0.5 text-[11px] dark:border-[#2e2e2e] dark:bg-[#202020]"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={briefTab === "takeaways"}
                          onClick={() => setBriefTab("takeaways")}
                          className={`rounded px-2 py-0.5 transition-colors ${
                            briefTab === "takeaways"
                              ? "bg-white font-medium text-[#171717] shadow-xs dark:bg-[#303030] dark:text-[#f5f5f5]"
                              : "text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                          }`}
                        >
                          {t("Takeaways")}
                        </button>
                        {microBrief.prerequisites.length > 0 && (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={briefTab === "prereqs"}
                            onClick={() => setBriefTab("prereqs")}
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                              briefTab === "prereqs"
                                ? "bg-white font-medium text-[#171717] shadow-xs dark:bg-[#303030] dark:text-[#f5f5f5]"
                                : "text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                            }`}
                          >
                            <BookOpen className="h-3 w-3" />
                            {t("Prerequisites ({n})", { n: microBrief.prerequisites.length })}
                          </button>
                        )}
                        {microBrief.quizCards.length > 0 && (
                          <button
                            type="button"
                            role="tab"
                            aria-selected={briefTab === "quiz"}
                            onClick={() => setBriefTab("quiz")}
                            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                              briefTab === "quiz"
                                ? "bg-white font-medium text-[#171717] shadow-xs dark:bg-[#303030] dark:text-[#f5f5f5]"
                                : "text-[#737373] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                            }`}
                          >
                            <HelpCircle className="h-3 w-3" />
                            {t("Quiz me ({n})", { n: microBrief.quizCards.length })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {briefTab === "takeaways" && (
                    <div className="space-y-2">
                      {microBrief.insufficientEvidence ? (
                        <p className="text-[13px] leading-relaxed text-[#525252] dark:text-[#b5b5b5]">
                          {microBrief.headline}
                        </p>
                      ) : microBrief.bullets.length > 0 ? (
                        <ul className="space-y-1.5">
                          {microBrief.bullets.map((item, bIdx) => (
                            <li
                              key={`${item.page}-${bIdx}`}
                              className="text-[13px] leading-relaxed text-[#1f1f1f] dark:text-[#e5e5e5]"
                            >
                              <span>{item.sentence}</span>{" "}
                              <button
                                type="button"
                                onClick={() => handleJumpCite(item.page, item.highlight)}
                                title={t("Go to page {n}", { n: item.page })}
                                className="font-code inline-flex items-center rounded bg-[#eff6ff] px-1.5 py-0.5 align-baseline text-[11px] font-semibold text-[#1d4ed8] transition-colors hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd] dark:hover:bg-[#1e3a8a]/70"
                              >
                                {t("p. {n}", { n: item.page })}
                              </button>
                              {item.role && (
                                <span className="ml-1.5 text-[11px] text-[#737373] dark:text-[#8a8a8a]">
                                  {t(ROLE_LABELS[item.role])}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : null}

                      {microBrief.tables &&
                        microBrief.tables.length > 0 &&
                        renderExtractedTables(microBrief.tables, handleJumpCite)}

                      {microBrief.prerequisites.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#f0f0f0] pt-2 text-[11px] dark:border-[#242424]">
                          <span className="text-[#737373] dark:text-[#8a8a8a]">{t("Builds on:")}</span>
                          {microBrief.prerequisites.map((pr, pIdx) => (
                            <button
                              key={`${pr.term}-${pr.page}-${pIdx}`}
                              type="button"
                              onClick={() => handleJumpCite(pr.page, pr.highlight)}
                              title={`${pr.snippet} (${t("p. {n}", { n: pr.page })})`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-[#333333] transition-colors hover:border-[#2563eb] hover:text-[#1d4ed8] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#d4d4d4] dark:hover:border-[#60a5fa] dark:hover:text-[#93c5fd]"
                            >
                              <span className="font-medium">{pr.term}</span>
                              <span className="font-code text-[10px] text-[#2563eb] dark:text-[#60a5fa]">
                                {t("p. {n}", { n: pr.page })}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {briefTab === "prereqs" && (
                    <div className="space-y-2">
                      <p className="text-[11px] text-[#737373] dark:text-[#8a8a8a]">
                        {t("Defined earlier in this PDF")}
                      </p>
                      <div className="space-y-1.5">
                        {microBrief.prerequisites.map((pr, pIdx) => (
                          <div
                            key={`${pr.term}-${pr.page}-${pIdx}`}
                            className="rounded-lg border border-[#e8e8e8] bg-[#fafafa] p-2.5 dark:border-[#2a2a2a] dark:bg-[#1e1e1e]"
                          >
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#171717] dark:text-[#ededed]">
                                {pr.term}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleJumpCite(pr.page, pr.highlight)}
                                title={t("Go to page {n}", { n: pr.page })}
                                className="font-code shrink-0 rounded bg-[#eff6ff] px-1.5 py-0.5 text-[11px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd]"
                              >
                                {t("p. {n}", { n: pr.page })}
                              </button>
                            </div>
                            <p className="text-[12px] leading-relaxed text-[#333333] dark:text-[#d4d4d4]">
                              {pr.snippet}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {briefTab === "quiz" && (
                    <div className="space-y-2">
                      {microBrief.quizCards.map((card, qIdx) => {
                        const revealed = Boolean(revealedQuiz[qIdx]);
                        return (
                          <div
                            key={`${card.page}-${qIdx}`}
                            className="rounded-lg border border-[#e8e8e8] bg-[#fafafa] p-2.5 dark:border-[#2a2a2a] dark:bg-[#1e1e1e]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-medium text-[#171717] dark:text-[#ededed]">
                                {card.question}
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedQuiz((prev) => ({ ...prev, [qIdx]: !prev[qIdx] }))
                                }
                                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#e5e5e5] bg-white px-2 py-0.5 text-[11px] font-medium text-[#404040] transition-colors hover:bg-[#f0f0f0] dark:border-[#333333] dark:bg-[#262626] dark:text-[#d4d4d4] dark:hover:bg-[#303030]"
                              >
                                {revealed ? (
                                  <>
                                    <EyeOff className="h-3 w-3" />
                                    {t("Hide answer")}
                                  </>
                                ) : (
                                  <>
                                    <Eye className="h-3 w-3" />
                                    {t("Reveal answer")}
                                  </>
                                )}
                              </button>
                            </div>
                            {revealed && (
                              <div className="mt-2 space-y-1.5 border-t border-[#ececec] pt-2 dark:border-[#2c2c2c]">
                                <p className="text-[12px] leading-relaxed text-[#333333] dark:text-[#d4d4d4]">
                                  {card.answer}
                                </p>
                                <div className="flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleJumpCite(card.page, card.highlight)}
                                    className="font-code text-[11px] font-medium text-[#2563eb] hover:underline dark:text-[#60a5fa]"
                                  >
                                    {t("p. {n}", { n: card.page })}
                                  </button>
                                  {onSaveToNotes && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onSaveToNotes(
                                          card.page,
                                          `Q: ${card.question}\nA: ${card.answer}`
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                                    >
                                      <BookmarkPlus className="h-3 w-3" />
                                      {t("Save card")}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : hasExtractive && extractiveAnswer?.comparison ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6b6b6b] dark:text-[#a3a3a3]">
                    <span>{t("Side-by-side from this PDF")}</span>
                    {extractiveAnswer.comparison.jointPage && (
                      <button
                        type="button"
                        onClick={() =>
                          handleJumpCite(
                            extractiveAnswer.comparison!.jointPage!,
                            extractiveAnswer.comparison!.sideA.highlight
                          )
                        }
                        className="font-code font-medium text-[#2563eb] hover:underline dark:text-[#60a5fa]"
                      >
                        {t("Both discussed on p. {n}", { n: extractiveAnswer.comparison.jointPage })}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[extractiveAnswer.comparison.sideA, extractiveAnswer.comparison.sideB].map(
                      (side, sIdx) => (
                        <div
                          key={`${side.label}-${sIdx}`}
                          className="rounded-lg border border-[#e8e8e8] bg-[#fafafa] p-2.5 dark:border-[#2a2a2a] dark:bg-[#1e1e1e]"
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-[#171717] dark:text-[#ededed]">
                              {side.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleJumpCite(side.page, side.highlight)}
                              title={t("Go to page {n}", { n: side.page })}
                              className="font-code shrink-0 rounded bg-[#eff6ff] px-1.5 py-0.5 text-[11px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd] dark:hover:bg-[#1e3a8a]/70"
                            >
                              {t("p. {n}", { n: side.page })}
                            </button>
                          </div>
                          {side.section && (
                            <p className="mb-1 truncate text-[10px] text-[#737373] dark:text-[#8a8a8a]">
                              {side.section}
                            </p>
                          )}
                          <p className="text-[12px] leading-relaxed text-[#333333] dark:text-[#d4d4d4]">
                            {side.sentence}
                          </p>
                        </div>
                      )
                    )}
                  </div>
                </div>
              ) : hasExtractive && extractiveAnswer ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#6b6b6b] dark:text-[#a3a3a3]">
                    <span>{t("Instant answer from this PDF")}</span>
                    {activeMatch?.section && (
                      <span className="truncate max-w-[260px]">{activeMatch.section}</span>
                    )}
                  </div>
                  {extractiveAnswer.citations.length > 0 && (
                    <ul className="space-y-1.5">
                      {extractiveAnswer.citations.map((cite, cIdx) => (
                        <li
                          key={`${cite.page}-${cIdx}`}
                          className="text-[13px] leading-relaxed text-[#1f1f1f] dark:text-[#e5e5e5]"
                        >
                          <span>{cite.sentence}</span>{" "}
                          <button
                            type="button"
                            onClick={() => handleJumpCite(cite.page, cite.highlight)}
                            title={
                              cite.section
                                ? `${t("Go to page {n}", { n: cite.page })} · ${cite.section}`
                                : t("Go to page {n}", { n: cite.page })
                            }
                            className="font-code inline-flex items-center rounded bg-[#eff6ff] px-1.5 py-0.5 align-baseline text-[11px] font-semibold text-[#1d4ed8] transition-colors hover:bg-[#dbeafe] dark:bg-[#172554]/60 dark:text-[#93c5fd] dark:hover:bg-[#1e3a8a]/70"
                          >
                            {t("p. {n}", { n: cite.page })}
                          </button>
                          {cite.role && (
                            <span className="ml-1.5 text-[11px] text-[#737373] dark:text-[#8a8a8a]">
                              {t(ROLE_LABELS[cite.role])}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {extractiveAnswer.tables &&
                    extractiveAnswer.tables.length > 0 &&
                    renderExtractedTables(extractiveAnswer.tables, handleJumpCite)}
                </div>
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

              {/* Candidate Page Switcher + Related Pages + AI Summary */}
              {(matches.length > 0 || (targetPage && onOpenRelatedPages)) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#f0f0f0] pt-2.5 dark:border-[#242424]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {matches.map((m, idx) => {
                      const active = idx === activeMatchIdx;
                      return (
                        <button
                          key={`${m.page}-${idx}`}
                          type="button"
                          onClick={() => onSelectMatch(idx)}
                          title={m.section ? `${m.section} — ${m.reason}` : m.reason}
                          className={`inline-flex max-w-[220px] items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                            active
                              ? "border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8] dark:border-[#60a5fa] dark:bg-[#172554]/50 dark:text-[#93c5fd]"
                              : "border-[#e5e5e5] bg-[#fafafa] text-[#525252] hover:bg-[#f0f0f0] dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#a3a3a3] dark:hover:bg-[#2a2a2a]"
                          }`}
                        >
                          <span className="font-code shrink-0 font-semibold">
                            {t("p. {n}", { n: m.page })}
                          </span>
                          {m.role && (
                            <span className="shrink-0 text-[10px] opacity-75">
                              {t(ROLE_LABELS[m.role])}
                            </span>
                          )}
                          <span className="truncate">{m.reason}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {targetPage && onOpenRelatedPages && !isStreaming && (
                      <button
                        type="button"
                        onClick={() => onOpenRelatedPages(targetPage)}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                      >
                        <GitBranch className="h-3 w-3" />
                        {t("Related to p. {n}", { n: targetPage })}
                      </button>
                    )}

                    {targetPage && mode !== "explain" && !isStreaming && (
                      <button
                        type="button"
                        onClick={() => onExplainPage(targetPage)}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                      >
                        <CornerDownRight className="h-3 w-3" />
                        {t("Explain p. {n}", { n: targetPage })}
                      </button>
                    )}

                    {targetPage && onRequestAiRewrite && !streamText && !isStreaming && !modelAsk && (hasMicroBrief || hasExtractive) && (
                      <button
                        type="button"
                        onClick={onRequestAiRewrite}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                      >
                        <Sparkles className="h-3 w-3" />
                        {aiSizeHint
                          ? t("Rewrite with AI ({size})", { size: aiSizeHint })
                          : t("Rewrite with AI")}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Unified Follow-Up Question: automatically checks active page, explicit Table/Figure refs, and whole book */}
              {targetPage && !isStreaming && !modelAsk && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const q = followUp.trim();
                    if (!q) return;
                    setFollowUp("");
                    onAskFollowUp(q);
                  }}
                  className="flex items-center gap-1.5 border-t border-[#f0f0f0] pt-2 dark:border-[#242424]"
                >
                  <input
                    type="text"
                    value={followUp}
                    onChange={(e) => setFollowUp(e.target.value)}
                    placeholder={t("Ask about p. {n}, a table/figure, or anything in the PDF…", {
                      n: targetPage ?? "",
                    })}
                    aria-label={t("Ask a follow-up about page {n}", { n: targetPage ?? "" })}
                    enterKeyHint="send"
                    className="h-7 min-w-0 flex-1 rounded-md border border-[#e5e5e5] bg-[#f8f8f8] px-2.5 text-xs text-[#171717] placeholder:text-[#6b6b6b] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#202020] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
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

