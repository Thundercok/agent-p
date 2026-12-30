import React, { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Eye,
  FileCode2,
  Pencil,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { estimateTokens, formatAiContext } from "../lib/aiContextPrep";
import { t, useLang } from "../lib/i18n";

export interface UnifiedTextViewerProps {
  fileName: string;
  initialText: string;
  isMarkdown: boolean;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

function safeHref(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Wraps case-insensitive occurrences of `query` in safe <mark> tags. */
function highlightMatches(text: string, query: string, keyPrefix: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let from = 0;
  let idx = 0;
  while (from < text.length) {
    const at = lowerText.indexOf(lowerQ, from);
    if (at < 0) {
      parts.push(text.slice(from));
      break;
    }
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark
        key={`${keyPrefix}-m-${idx++}`}
        className="rounded-xs bg-[#fef08a] px-0.5 text-[#18181b] dark:bg-[#854d0e]/75 dark:text-[#fef9c3]"
      >
        {text.slice(at, at + q.length)}
      </mark>
    );
    from = at + q.length;
  }
  return parts.length > 0 ? parts : text;
}

/** Minimal safe inline Markdown renderer (no raw HTML injection). */
function renderInline(line: string, keyPrefix: string, highlight = ""): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\(([^()\s]*(?:\([^()]*\)[^()\s]*)*)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = re.exec(line)) !== null) {
    if (m.index > last) {
      out.push(highlightMatches(line.slice(last, m.index), highlight, `${keyPrefix}-t-${idx}`));
    }
    const tok = m[0];
    const key = `${keyPrefix}-${idx++}`;
    if (tok.startsWith("`")) {
      out.push(
        <code
          key={key}
          className="font-code rounded bg-[#f4f4f5] px-1 py-0.5 text-[0.9em] text-[#18181b] dark:bg-[#252830] dark:text-[#f4f4f5]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("**")) {
      out.push(
        <strong key={key} className="font-semibold">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith("*")) {
      out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    } else if (tok.startsWith("[")) {
      const href = safeHref(m[3]);
      if (href) {
        out.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#2563eb] underline dark:text-[#60a5fa]"
          >
            {m[2]}
          </a>
        );
      } else {
        out.push(m[2]);
      }
    }
    last = m.index + tok.length;
  }
  if (last < line.length) out.push(highlightMatches(line.slice(last), highlight, `${keyPrefix}-tail`));
  return out;
}

/** Safe block-level Markdown preview built exclusively with React elements. */
function renderMarkdownBlocks(source: string, highlight = ""): React.ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="font-code my-3 overflow-x-auto rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] p-3 text-xs leading-relaxed dark:border-[#2a2e38] dark:bg-[#111317]"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level === 1
          ? "mt-5 mb-2 text-2xl font-semibold tracking-tight"
          : level === 2
            ? "mt-5 mb-2 text-xl font-semibold tracking-tight"
            : level === 3
              ? "mt-4 mb-1.5 text-base font-semibold"
              : "mt-3 mb-1 text-sm font-semibold";
      blocks.push(
        <p key={`h-${i}`} className={cls}>
          {renderInline(heading[2], `h-${i}`, highlight)}
        </p>
      );
      i++;
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      blocks.push(
        <hr key={`hr-${i}`} className="my-4 border-[#e4e4e7] dark:border-[#27272a]" />
      );
      i++;
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className="my-3 border-l-2 border-[#2563eb] pl-3 text-[#52525b] dark:border-[#60a5fa] dark:text-[#a1a1aa]"
        >
          {quoteLines.map((q, qi) => (
            <p key={qi} className="leading-relaxed">
              {renderInline(q, `q-${i}-${qi}`, highlight)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-6">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `ul-${i}-${idx}`, highlight)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !lines[i].startsWith(">") &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*---+\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="my-2.5 leading-7">
        {renderInline(paraLines.join(" "), `p-${i}`, highlight)}
      </p>
    );
  }
  return blocks;
}

function downloadBlob(content: string, mime: string, name: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const UnifiedTextViewer: React.FC<UnifiedTextViewerProps> = ({
  fileName,
  initialText,
  isMarkdown,
  onClose,
  onToast,
}) => {
  useLang();
  const [text, setText] = useState(initialText);
  const [mode, setMode] = useState<"read" | "edit">("read");
  const [search, setSearch] = useState("");
  const [copiedKey, setCopiedKey] = useState<"text" | "ai" | null>(null);
  const [compactAi, setCompactAi] = useState(true);

  const wordCount = useMemo(() => (text.trim() ? text.trim().split(/\s+/).length : 0), [text]);
  const tokenCount = useMemo(() => estimateTokens(text), [text]);

  const aiPreview = useMemo(
    () =>
      formatAiContext({
        title: fileName,
        body: text,
        mode: compactAi ? "compact" : isMarkdown ? "markdown" : "clean",
      }),
    [fileName, text, compactAi, isMarkdown]
  );

  const matchCount = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return 0;
    const hay = text.toLowerCase();
    let count = 0;
    let pos = 0;
    while ((pos = hay.indexOf(q, pos)) !== -1) {
      count++;
      pos += q.length;
    }
    return count;
  }, [text, search]);

  const slug =
    fileName
      .replace(/\.[^.]+$/, "")
      .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_")
      .slice(0, 48) || "document";

  const handleCopy = async (kind: "text" | "ai") => {
    const content = kind === "ai" ? aiPreview.text : text;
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

  return (
    <main className="flex flex-1 flex-col overflow-hidden bg-[#f5f5f7] dark:bg-[#0e0f12]">
      {/* Compact header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e4e4e7] bg-[#ffffff] px-4 py-2.5 dark:border-[#27272a] dark:bg-[#16181d]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-sm font-semibold text-[#18181b] dark:text-[#f4f4f5]">
            {fileName}
          </span>
          <span className="font-code hidden text-[11px] text-[#71717a] sm:inline dark:text-[#a1a1aa]">
            {t("{words} words · ~{tokens} tokens", { words: wordCount, tokens: tokenCount })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#71717a]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Find in document")}
              aria-label={t("Find in document")}
              className={`h-8 w-40 rounded-lg border border-[#d4d4d8] bg-[#fafafa] pl-8 text-xs text-[#18181b] focus:border-[#2563eb] focus:outline-none sm:w-56 dark:border-[#333640] dark:bg-[#1e2128] dark:text-[#f4f4f5] ${
                search.trim() && matchCount > 0 ? "pr-14" : "pr-2"
              }`}
            />
            {search.trim() && matchCount > 0 && (
              <span
                role="status"
                aria-label={t("{n} matches", { n: matchCount })}
                className="font-code pointer-events-none absolute right-2 inline-flex h-5 items-center rounded bg-[#eff6ff] px-1.5 text-[10.5px] font-semibold tabular-nums text-[#1d4ed8] dark:bg-[#172554]/70 dark:text-[#93c5fd]"
              >
                {matchCount}
              </span>
            )}
          </div>

          <div className="inline-flex rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] p-0.5 text-xs dark:border-[#2a2e38] dark:bg-[#111317]">
            <button
              type="button"
              onClick={() => setMode("read")}
              aria-pressed={mode === "read"}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition-colors ${
                mode === "read"
                  ? "bg-[#ffffff] text-[#18181b] shadow-xs dark:bg-[#272a33] dark:text-[#f4f4f5]"
                  : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{t("Read")}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("edit")}
              aria-pressed={mode === "edit"}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition-colors ${
                mode === "edit"
                  ? "bg-[#ffffff] text-[#18181b] shadow-xs dark:bg-[#272a33] dark:text-[#f4f4f5]"
                  : "text-[#52525b] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>{t("Edit")}</span>
            </button>
          </div>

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

      {/* Document body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-3xl rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-6 shadow-xs sm:p-10 dark:border-[#27272a] dark:bg-[#16181d]">
          {mode === "edit" ? (
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={t("Document content")}
              className="font-code min-h-[60vh] w-full resize-y bg-transparent text-sm leading-relaxed text-[#18181b] focus:outline-none dark:text-[#f4f4f5]"
            />
          ) : isMarkdown ? (
            <article className="text-[15px] text-[#18181b] dark:text-[#e4e4e7]">
              {renderMarkdownBlocks(text, search)}
            </article>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-sans text-[15px] leading-7 text-[#18181b] dark:text-[#e4e4e7]">
              {highlightMatches(text, search, "txt")}
            </pre>
          )}
        </div>
      </div>

      {/* Bottom copy / export bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e4e7] bg-[#fafafa] px-4 py-2.5 dark:border-[#27272a] dark:bg-[#13151a]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!text.trim()}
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
            disabled={!text.trim()}
            onClick={() => void handleCopy("ai")}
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
            disabled={!text.trim()}
            onClick={() => downloadBlob(text, "text/plain;charset=utf-8", `${slug}.txt`)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 text-xs font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40 dark:border-[#303440] dark:bg-[#1e2128] dark:text-[#f4f4f5] dark:hover:bg-[#262a33]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t("Export .txt")}</span>
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => downloadBlob(text, "text/markdown;charset=utf-8", `${slug}.md`)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181b] px-2.5 text-xs font-medium text-white hover:bg-[#27272a] disabled:opacity-40 dark:bg-[#f4f4f5] dark:text-[#111216] dark:hover:bg-[#d4d4d8]"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>{t("Export .md")}</span>
          </button>
        </div>
      </div>
    </main>
  );
};
