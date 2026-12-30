import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileCode2,
  ImagePlus,
  Loader2,
  ScanText,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { formatAiContext, formatBatchExportText, estimateTokens } from "../lib/aiContextPrep";
import { runLocalImageOcr } from "../lib/imageOcrBatch";
import { getLang, t, useLang } from "../lib/i18n";
import {
  formatModelSize,
  getModelConsent,
  OCR_ENGINE_BYTES,
  setModelConsent,
} from "../lib/modelConsent";
import { LocalOcrClient, type OcrLangCode } from "../lib/ocrEngine";
import { UNIFIED_IMAGE_ACCEPT, classifyFile } from "../lib/unifiedFileFilter";

export interface UnifiedImageItem {
  id: string;
  file: File;
  name: string;
  url: string;
  text: string;
  status: "idle" | "queued" | "running" | "done" | "error";
  confidence?: number;
  error?: string;
}

export interface UnifiedImageViewerProps {
  initialFiles: File[];
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function makeItem(file: File): UnifiedImageItem {
  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    file,
    name: file.name || "image.png",
    url: URL.createObjectURL(file),
    text: "",
    status: "idle",
  };
}

function downloadTextBlob(content: string, mime: string, filename: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function baseSlug(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "extracted-text"
  );
}

export const UnifiedImageViewer: React.FC<UnifiedImageViewerProps> = ({
  initialFiles,
  onClose,
  onToast,
}) => {
  useLang();
  const [items, setItems] = useState<UnifiedImageItem[]>(() => initialFiles.map(makeItem));
  const [activeId, setActiveId] = useState<string>(() => "");
  const [ocrLang, setOcrLang] = useState<OcrLangCode>(() => (getLang() === "vi" ? "eng+vie" : "eng"));
  const [askingConsent, setAskingConsent] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<"active" | "all" | null>(null);
  const [running, setRunning] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<"text" | "ai" | null>(null);
  const [compactAi, setCompactAi] = useState(true);

  const clientRef = useRef<LocalOcrClient | null>(null);
  const cancelRef = useRef(false);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (!activeId && items.length > 0) setActiveId(items[0].id);
  }, [activeId, items]);

  // Revoke object URLs and dispose OCR worker on unmount.
  useEffect(() => {
    return () => {
      cancelRef.current = true;
      clientRef.current?.dispose();
      clientRef.current = null;
      for (const item of itemsRef.current) {
        URL.revokeObjectURL(item.url);
      }
    };
  }, []);

  const activeItem = useMemo(
    () => items.find((i) => i.id === activeId) ?? items[0] ?? null,
    [items, activeId]
  );

  const ensureClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = new LocalOcrClient({
        allowDownload: () => getModelConsent("ocr") === "yes",
        onStateChange: (s) => {
          if (s.phase === "preloading") setDownloadPct(s.downloadPct);
          else if (s.phase === "ready" || s.phase === "scanning") setDownloadPct(100);
        },
      });
    }
    return clientRef.current;
  }, []);

  const runBatch = useCallback(
    async (target: "active" | "all") => {
      const currentItems = itemsRef.current;
      const queue =
        target === "active"
          ? currentItems.filter((i) => i.id === (activeItem?.id ?? currentItems[0]?.id))
          : currentItems.filter((i) => i.status !== "done" || !i.text.trim());

      if (queue.length === 0) return;

      cancelRef.current = false;
      setRunning(true);
      const client = ensureClient();

      setItems((prev) =>
        prev.map((item) =>
          queue.some((q) => q.id === item.id) ? { ...item, status: "queued", error: undefined } : item
        )
      );

      for (const entry of queue) {
        if (cancelRef.current) break;
        setItems((prev) =>
          prev.map((item) => (item.id === entry.id ? { ...item, status: "running", error: undefined } : item))
        );
        try {
          const result = await runLocalImageOcr(client, entry.file, ocrLang);
          if (cancelRef.current) break;
          setItems((prev) =>
            prev.map((item) =>
              item.id === entry.id
                ? {
                    ...item,
                    status: "done",
                    text: result.text,
                    confidence: result.confidence,
                    error: undefined,
                  }
                : item
            )
          );
        } catch (err) {
          if (cancelRef.current) break;
          setItems((prev) =>
            prev.map((item) =>
              item.id === entry.id
                ? {
                    ...item,
                    status: "error",
                    error: err instanceof Error ? err.message : String(err),
                  }
                : item
            )
          );
        }
      }

      setRunning(false);
    },
    [activeItem?.id, ensureClient, ocrLang]
  );

  const requestExtract = (target: "active" | "all") => {
    if (running) return;
    if (getModelConsent("ocr") === "yes") {
      void runBatch(target);
    } else {
      setPendingTarget(target);
      setAskingConsent(true);
    }
  };

  const handleAddFiles = (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) => classifyFile(f) === "image");
    if (valid.length === 0) return;
    const added = valid.map(makeItem);
    setItems((prev) => [...prev, ...added]);
    if (!activeItem) setActiveId(added[0].id);
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.url);
      const next = prev.filter((i) => i.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? "");
      return next;
    });
  };

  const activeText = activeItem?.text ?? "";
  const tokenCount = useMemo(() => estimateTokens(activeText), [activeText]);
  const wordCount = useMemo(
    () => (activeText.trim() ? activeText.trim().split(/\s+/).length : 0),
    [activeText]
  );

  const aiPreview = useMemo(
    () =>
      formatAiContext({
        title: activeItem?.name ?? "",
        body: activeText,
        mode: compactAi ? "compact" : "clean",
      }),
    [activeItem?.name, activeText, compactAi]
  );

  const hasAnyText = items.some((i) => i.text.trim().length > 0);
  const engineSize = formatModelSize(OCR_ENGINE_BYTES);

  const handleCopy = async (kind: "text" | "ai") => {
    const content = kind === "ai" ? aiPreview.text : activeText;
    if (!content.trim()) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey((cur) => (cur === kind ? null : cur)), 1500);
      onToast?.(
        kind === "ai"
          ? t("Copied AI-ready text ({n} est. tokens)", { n: aiPreview.tokens })
          : t("Copied to clipboard")
      );
    } catch {
      onToast?.(t("Couldn't copy text in this browser"));
    }
  };

  const handleExport = (format: "txt" | "md") => {
    const content = formatBatchExportText(items, format);
    if (!content) return;
    const slug = items.length === 1 ? baseSlug(items[0].name) : "image-batch-text";
    downloadTextBlob(
      content,
      format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8",
      `${slug}.${format}`
    );
  };

  return (
    <main className="flex flex-1 flex-col overflow-hidden bg-[#f5f5f7] dark:bg-[#0e0f12]">
      <input
        ref={addInputRef}
        type="file"
        multiple
        accept={UNIFIED_IMAGE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) handleAddFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Top compact bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#ffffff] px-4 py-2.5 dark:border-[#27272a] dark:bg-[#16181d]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-sm font-semibold text-[#18181b] dark:text-[#f4f4f5]">
            {t("Image to text")}
          </span>
          <span className="rounded bg-[#f4f4f5] px-1.5 py-0.5 text-[11px] font-medium text-[#52525b] dark:bg-[#252830] dark:text-[#a1a1aa]">
            {t("{n} images", { n: items.length })}
          </span>
          <span className="hidden text-xs text-[#71717a] sm:inline dark:text-[#8a909e]">
            {t("Local OCR on this device. Images stay private.")}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={ocrLang}
            disabled={running}
            onChange={(e) => setOcrLang(e.target.value as OcrLangCode)}
            aria-label={t("OCR language")}
            className="h-8 rounded-lg border border-[#d4d4d8] bg-[#ffffff] px-2 text-xs text-[#18181b] focus:border-[#2563eb] focus:outline-none dark:border-[#333640] dark:bg-[#1e2128] dark:text-[#f4f4f5]"
          >
            <option value="eng">{t("English")}</option>
            <option value="eng+vie">{t("English + Vietnamese")}</option>
          </select>

          <button
            type="button"
            onClick={() => addInputRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>{t("Add images")}</span>
          </button>

          {items.length > 1 && (
            <button
              type="button"
              disabled={running}
              onClick={() => requestExtract("all")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] transition-colors hover:bg-[#f4f4f5] disabled:opacity-45 dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
            >
              <ScanText className="h-3.5 w-3.5" />
              <span>{t("Extract all")}</span>
            </button>
          )}

          {running ? (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
                setRunning(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#dc2626] px-3 text-xs font-medium text-white hover:bg-[#b91c1c]"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t("Stop")}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!activeItem}
              onClick={() => requestExtract("active")}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-3 text-xs font-medium text-white transition-colors hover:bg-[#27272a] disabled:opacity-45 dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
            >
              <ScanText className="h-3.5 w-3.5" />
              <span>{t("Extract text")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close viewer")}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252830] dark:hover:text-[#f4f4f5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* One-time consent banner before downloading OCR engine */}
      {askingConsent && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#bfdbfe] bg-[#eff6ff] px-4 py-2.5 text-xs text-[#1e3a8a] dark:border-[#1e3a8a] dark:bg-[#172554]/50 dark:text-[#bfdbfe]">
          <p>
            {t(
              "Local OCR downloads once ({size}) from the OCR project's servers. Your images stay on this device.",
              { size: engineSize }
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setModelConsent("ocr", "yes");
                setAskingConsent(false);
                const tgt = pendingTarget ?? "active";
                setPendingTarget(null);
                void runBatch(tgt);
              }}
              className="h-7 rounded-md bg-[#1d4ed8] px-3 font-medium text-white hover:bg-[#1e40af]"
            >
              {t("Download ({size})", { size: engineSize })}
            </button>
            <button
              type="button"
              onClick={() => {
                setAskingConsent(false);
                setPendingTarget(null);
              }}
              className="h-7 rounded-md border border-[#93c5fd] px-2.5 font-medium hover:bg-[#dbeafe] dark:border-[#3b82f6]/50 dark:hover:bg-[#1e3a8a]"
            >
              {t("Not now")}
            </button>
          </div>
        </div>
      )}

      {running && downloadPct > 0 && downloadPct < 100 && (
        <div className="border-b border-[#e4e4e7] bg-[#fafafa] px-4 py-1.5 text-[11px] text-[#52525b] dark:border-[#27272a] dark:bg-[#13151a] dark:text-[#a1a1aa]">
          {t("Loading OCR… {pct}%", { pct: downloadPct })}
        </div>
      )}

      {/* Main split workspace */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Optional batch strip when > 1 image */}
        {items.length > 1 && (
          <aside className="flex shrink-0 gap-2 overflow-x-auto border-b border-[#e4e4e7] bg-[#fafafa] p-2 md:w-48 md:flex-col md:overflow-x-visible md:overflow-y-auto md:border-r md:border-b-0 dark:border-[#27272a] dark:bg-[#13151a]">
            {items.map((item) => {
              const selected = activeItem?.id === item.id;
              return (
                <div
                  key={item.id}
                  className={`group flex shrink-0 items-center gap-2 rounded-lg border p-1.5 transition-colors md:w-full ${
                    selected
                      ? "border-[#2563eb] bg-[#eff6ff] dark:border-[#60a5fa] dark:bg-[#172554]/40"
                      : "border-[#e4e4e7] bg-[#ffffff] hover:bg-[#f4f4f5] dark:border-[#27272a] dark:bg-[#181a20] dark:hover:bg-[#22252d]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveId(item.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <img
                      src={item.url}
                      alt={item.name}
                      className="h-9 w-9 shrink-0 rounded object-cover bg-white"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium text-[#18181b] dark:text-[#f4f4f5]">
                        {item.name}
                      </p>
                      <p className="text-[10px] text-[#71717a] dark:text-[#a1a1aa]">
                        {item.status === "running"
                          ? t("Reading…")
                          : item.status === "done"
                            ? t("Extracted")
                            : item.status === "error"
                              ? t("Failed")
                              : item.status === "queued"
                                ? t("Queued")
                                : t("Ready")}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveItem(item.id)}
                    aria-label={t("Remove image")}
                    className="rounded p-1 text-[#71717a] hover:bg-[#fee2e2] hover:text-[#dc2626] dark:hover:bg-[#450a0a]/50 dark:hover:text-[#f87171]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </aside>
        )}

        {/* Image preview */}
        <section className="flex min-h-[220px] flex-1 items-center justify-center overflow-auto bg-[#ececef] p-4 dark:bg-[#0b0c0f]">
          {activeItem ? (
            <img
              src={activeItem.url}
              alt={activeItem.name}
              className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-md"
            />
          ) : (
            <button
              type="button"
              onClick={() => addInputRef.current?.click()}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-dashed border-[#a1a1aa] px-4 text-xs font-medium text-[#52525b] hover:bg-[#ffffff] dark:text-[#a1a1aa] dark:hover:bg-[#181a20]"
            >
              <ImagePlus className="h-4 w-4" />
              <span>{t("Add images")}</span>
            </button>
          )}
        </section>

        {/* Extracted text review & export pane */}
        <section className="flex min-h-[260px] flex-1 flex-col border-t border-[#e4e4e7] bg-[#ffffff] md:max-w-[50%] md:border-t-0 md:border-l dark:border-[#27272a] dark:bg-[#16181d]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f0f2] px-4 py-2 text-xs dark:border-[#242832]">
            <span className="font-medium text-[#18181b] dark:text-[#f4f4f5]">
              {activeItem?.name ?? t("Extracted text")}
            </span>
            <span className="font-code text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
              {activeItem?.confidence
                ? t("{words} words · ~{tokens} tokens · {conf}% conf.", {
                    words: wordCount,
                    tokens: tokenCount,
                    conf: activeItem.confidence,
                  })
                : t("{words} words · ~{tokens} tokens", { words: wordCount, tokens: tokenCount })}
            </span>
          </div>

          {activeItem?.status === "error" && activeItem.error && (
            <p
              role="alert"
              className="border-b border-[#fecaca] bg-[#fef2f2] px-4 py-2 text-xs text-[#b91c1c] dark:border-[#7f1d1d] dark:bg-[#2a1212] dark:text-[#fca5a5]"
            >
              {activeItem.error}
            </p>
          )}

          <textarea
            value={activeText}
            onChange={(e) => {
              const val = e.target.value;
              if (!activeItem) return;
              setItems((prev) =>
                prev.map((i) => (i.id === activeItem.id ? { ...i, text: val } : i))
              );
            }}
            placeholder={t(
              "Click Extract text to run local OCR on this image, or type and paste notes here."
            )}
            aria-label={t("Extracted text")}
            className="min-h-0 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed text-[#18181b] focus:outline-none dark:text-[#f4f4f5]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e4e7] bg-[#fafafa] px-3.5 py-2.5 dark:border-[#242832] dark:bg-[#13151a]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!activeText.trim()}
                onClick={() => void handleCopy("text")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
              >
                {copiedKey === "text" ? (
                  <Check className="h-3.5 w-3.5 text-[#16a34a]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedKey === "text" ? t("Copied") : t("Copy")}</span>
              </button>

              <button
                type="button"
                disabled={!activeText.trim()}
                onClick={() => void handleCopy("ai")}
                title={t("Strip redundant spaces and rules before pasting into an AI tool")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
              >
                {copiedKey === "ai" ? (
                  <Check className="h-3.5 w-3.5 text-[#16a34a]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>
                  {aiPreview.savedPct > 0
                    ? t("Copy for AI (−{pct}%)", { pct: aiPreview.savedPct })
                    : t("Copy for AI")}
                </span>
              </button>

              <label className="ml-1 inline-flex cursor-pointer items-center gap-1 text-[11px] text-[#52525b] dark:text-[#a1a1aa]">
                <input
                  type="checkbox"
                  checked={compactAi}
                  onChange={(e) => setCompactAi(e.target.checked)}
                  className="h-3 w-3 accent-[#2563eb]"
                />
                <span>{t("Compact")}</span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasAnyText}
                onClick={() => handleExport("txt")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t("Export .txt")}</span>
              </button>
              <button
                type="button"
                disabled={!hasAnyText}
                onClick={() => handleExport("md")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-2.5 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-40 dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>{t("Export .md")}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};
