import React, { useEffect, useMemo, useRef, useState } from "react";
import { matchesOutlineQuery, matchesStudyQuery } from "../lib/studyFilter";
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  FileText,
  GitBranch,
  Highlighter,
  Link2,
  Plus,
  Search,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type {
  DocumentMap,
  HighlightColor,
  IndexedPage,
  LandmarkKind,
  OutlineItem,
  PageNote,
  RelatedPageItem,
  SavedHighlight,
  StoredPdfMeta,
} from "../types";
import { formatBytes } from "../lib/pdfEngine";
import { activeOutlineIndex } from "../lib/viewerLayout";
import { t, tk, useLang } from "../lib/i18n";
import { isApplePlatform } from "../lib/readerKeys";

export interface NoteDraftRequest {
  seq: number;
  page: number;
  prefill?: string;
}

export interface HighlightNoteRequest {
  seq: number;
  highlightId: string;
}

interface ContentsSidebarProps {
  open: boolean;
  onClose: () => void;
  outline: OutlineItem[];
  indexedPages: IndexedPage[];
  /** Every page has been read for headings, so an empty list means the PDF has none. */
  indexingDone: boolean;
  pageLabels: string[];
  currentPage: number;
  pinnedPages: number[];
  highlights: SavedHighlight[];
  notes: PageNote[];
  recentFiles: StoredPdfMeta[];
  activeFileId: string | null;
  noteDraftRequest: NoteDraftRequest | null;
  highlightNoteRequest: HighlightNoteRequest | null;
  documentMap?: DocumentMap;
  relatedPages?: RelatedPageItem[];
  mapFocusRequest?: { seq: number } | null;
  onSearchConcept?: (term: string) => void;
  onJumpToPage: (page: number) => void;
  onJumpToHighlight: (page: number, text: string, highlightId?: string) => void;
  onTogglePin: (page: number) => void;
  onAddNote: (page: number, content: string) => void;
  onUpdateNote: (id: string, content: string) => void;
  onDeleteNote: (id: string) => void;
  onUpdateHighlightNote: (id: string, note: string) => void;
  onDeleteHighlight: (id: string) => void;
  onOpenExport: () => void;
  onOpenRecent: (id: string) => void;
  onDeleteRecent: (id: string) => void;
  /** Missing when this build cannot load the demo book. */
  onOpenDemoBook?: () => void;
  onOpenRemoteUrl: (url: string) => void;
}

const SWATCH_BORDER: Record<HighlightColor, string> = {
  yellow: "border-l-[#eab308]",
  green: "border-l-[#22c55e]",
  blue: "border-l-[#3b82f6]",
  rose: "border-l-[#f43f5e]",
};

const COLOR_FILTERS: { id: HighlightColor | "all"; label: string; dotClass?: string }[] = [
  { id: "all", label: tk("All") },
  { id: "yellow", label: tk("Yellow"), dotClass: "bg-[#facc15]" },
  { id: "green", label: tk("Green"), dotClass: "bg-[#4ade80]" },
  { id: "blue", label: tk("Blue"), dotClass: "bg-[#60a5fa]" },
  { id: "rose", label: tk("Rose"), dotClass: "bg-[#fb7185]" },
];

const LANDMARK_FILTERS: { id: LandmarkKind | "all"; label: string }[] = [
  { id: "all", label: tk("All") },
  { id: "definition", label: tk("Definitions") },
  { id: "theorem", label: tk("Theorems") },
  { id: "example", label: tk("Examples") },
  { id: "visual", label: tk("Visuals") },
];

const LANDMARK_BADGE: Record<LandmarkKind, string> = {
  definition: tk("Definition"),
  theorem: tk("Theorem"),
  example: tk("Example"),
  visual: tk("Visual"),
};

export const ContentsSidebar: React.FC<ContentsSidebarProps> = ({
  open,
  onClose,
  outline,
  indexedPages,
  indexingDone,
  pageLabels,
  currentPage,
  pinnedPages,
  highlights,
  notes,
  recentFiles,
  activeFileId,
  noteDraftRequest,
  highlightNoteRequest,
  documentMap = { concepts: [], landmarks: [] },
  relatedPages = [],
  mapFocusRequest = null,
  onSearchConcept,
  onJumpToPage,
  onJumpToHighlight,
  onTogglePin,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onUpdateHighlightNote,
  onDeleteHighlight,
  onOpenExport,
  onOpenRecent,
  onDeleteRecent,
  onOpenDemoBook,
  onOpenRemoteUrl,
}) => {
  useLang();
  const saveKeys = isApplePlatform(typeof navigator === "undefined" ? undefined : navigator) ? "⌘↵" : "Ctrl+↵";
  const [tab, setTab] = useState<"outline" | "map" | "study" | "recent">("outline");
  const [tocFilter, setTocFilter] = useState("");
  const [studyFilter, setStudyFilter] = useState("");
  const [studyColorFilter, setStudyColorFilter] = useState<HighlightColor | "all">("all");
  const [landmarkKindFilter, setLandmarkKindFilter] = useState<LandmarkKind | "all">("all");
  const [collapsedNodes, setCollapsedNodes] = useState<Set<number>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showSidebarUrlForm, setShowSidebarUrlForm] = useState(false);
  const [sidebarUrlVal, setSidebarUrlVal] = useState("");
  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(open);

  // Smooth mount -> enter -> exit -> unmount lifecycle for slide-in/out sidebar animation
  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setEntered(false);
    const timer = window.setTimeout(() => setRendered(false), 210);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Quick note composer & inline editors
  const [draftText, setDraftText] = useState("");
  const [draftPage, setDraftPage] = useState<number>(currentPage);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteVal, setEditingNoteVal] = useState("");
  const [editingHlId, setEditingHlId] = useState<string | null>(null);
  const [editingHlVal, setEditingHlVal] = useState("");

  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const lastDocRef = useRef<string | null>(null);
  const collapseInitDocRef = useRef<string | null>(null);
  const lastDraftSeqRef = useRef<number>(0);
  const lastHlNoteSeqRef = useRef<number>(0);
  const lastMapFocusSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!mapFocusRequest || mapFocusRequest.seq === lastMapFocusSeqRef.current) return;
    lastMapFocusSeqRef.current = mapFocusRequest.seq;
    setTab("map");
  }, [mapFocusRequest]);

  // Keep draftPage synced when composer is empty
  useEffect(() => {
    if (!draftText.trim()) {
      setDraftPage(currentPage);
    }
  }, [currentPage, draftText]);

  // Switch to Study tab and focus note composer when user presses N or clicks Note on selection
  useEffect(() => {
    if (!noteDraftRequest || noteDraftRequest.seq === lastDraftSeqRef.current) return;
    lastDraftSeqRef.current = noteDraftRequest.seq;
    setTab("study");
    setDraftPage(noteDraftRequest.page);
    if (noteDraftRequest.prefill) {
      setDraftText(noteDraftRequest.prefill);
    }
    window.setTimeout(() => {
      const el = noteInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 40);
  }, [noteDraftRequest]);

  // Jump directly into a specific highlight's inline note editor when clicked from on-page popover
  useEffect(() => {
    if (!highlightNoteRequest || highlightNoteRequest.seq === lastHlNoteSeqRef.current) return;
    lastHlNoteSeqRef.current = highlightNoteRequest.seq;
    const target = highlights.find((h) => h.id === highlightNoteRequest.highlightId);
    if (!target) return;
    setTab("study");
    setStudyFilter("");
    setStudyColorFilter("all");
    setEditingHlId(target.id);
    setEditingHlVal(target.note || "");
  }, [highlightNoteRequest, highlights]);

  // Auto-clear two-step file delete confirmation after 3 seconds
  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 3200);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const effectiveOutline = useMemo<OutlineItem[]>(() => {
    if (outline.length > 0) return outline;
    const derived: OutlineItem[] = [];
    const seenTitles = new Set<string>();
    for (const p of indexedPages) {
      for (const h of p.headings) {
        const clean = h.replace(/\s+/g, " ").trim();
        if (clean.length < 3 || clean.length > 96) continue;
        const key = `${p.page}:${clean.toLowerCase()}`;
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);
        const isSub = /^\d+\.\d+/.test(clean);
        derived.push({ title: clean, page: p.page, level: isSub ? 1 : 0 });
        if (derived.length >= 240) return derived;
      }
    }
    return derived;
  }, [outline, indexedPages]);

  const treeMeta = useMemo(() => {
    const parentOf = new Array<number>(effectiveOutline.length).fill(-1);
    const hasChildren = new Array<boolean>(effectiveOutline.length).fill(false);
    const stack: { idx: number; level: number }[] = [];

    for (let i = 0; i < effectiveOutline.length; i++) {
      const lvl = effectiveOutline[i].level;
      while (stack.length > 0 && stack[stack.length - 1].level >= lvl) {
        stack.pop();
      }
      if (stack.length > 0) {
        const pIdx = stack[stack.length - 1].idx;
        parentOf[i] = pIdx;
        hasChildren[pIdx] = true;
      }
      stack.push({ idx: i, level: lvl });
    }
    return { parentOf, hasChildren };
  }, [effectiveOutline]);

  useEffect(() => {
    if (!activeFileId || effectiveOutline.length === 0) return;
    if (collapseInitDocRef.current === activeFileId) return;
    collapseInitDocRef.current = activeFileId;

    if (effectiveOutline.length > 120) {
      const next = new Set<number>();
      for (let i = 0; i < effectiveOutline.length; i++) {
        if (treeMeta.hasChildren[i] && effectiveOutline[i].level >= 1) {
          next.add(i);
        }
      }
      setCollapsedNodes(next);
    } else {
      setCollapsedNodes(new Set());
    }
  }, [activeFileId, effectiveOutline, treeMeta]);

  useEffect(() => {
    if (activeFileId && activeFileId !== lastDocRef.current) {
      lastDocRef.current = activeFileId;
      collapseInitDocRef.current = null;
      setTocFilter("");
      setStudyFilter("");
      setStudyColorFilter("all");
      setLandmarkKindFilter("all");
      setDraftText("");
      setEditingNoteId(null);
      setEditingHlId(null);
      setTab("outline");
    }
  }, [activeFileId]);

  const activeFullIdx = useMemo(
    () => activeOutlineIndex(effectiveOutline, currentPage),
    [effectiveOutline, currentPage]
  );

  const visibleOutlineEntries = useMemo(() => {
    const q = tocFilter.trim().toLowerCase();
    if (q) {
      const matched: { item: OutlineItem; origIdx: number }[] = [];
      for (let i = 0; i < effectiveOutline.length; i++) {
        const item = effectiveOutline[i];
        if (matchesOutlineQuery(q, { title: item.title, page: item.page, label: pageLabels[item.page - 1] })) {
          matched.push({ item, origIdx: i });
        }
      }
      return matched;
    }

    const visible: { item: OutlineItem; origIdx: number }[] = [];
    for (let i = 0; i < effectiveOutline.length; i++) {
      let hidden = false;
      let p = treeMeta.parentOf[i];
      while (p !== -1) {
        if (collapsedNodes.has(p)) {
          hidden = true;
          break;
        }
        p = treeMeta.parentOf[p];
      }
      if (!hidden) {
        visible.push({ item: effectiveOutline[i], origIdx: i });
      }
    }
    return visible;
  }, [effectiveOutline, tocFilter, treeMeta, collapsedNodes, pageLabels]);

  const highlightedOrigIdx = useMemo(() => {
    if (activeFullIdx === -1) return -1;
    if (tocFilter.trim()) return activeFullIdx;
    let cur = activeFullIdx;
    while (cur !== -1) {
      let hidden = false;
      let p = treeMeta.parentOf[cur];
      while (p !== -1) {
        if (collapsedNodes.has(p)) {
          hidden = true;
          break;
        }
        p = treeMeta.parentOf[p];
      }
      if (!hidden) return cur;
      cur = treeMeta.parentOf[cur];
    }
    return activeFullIdx;
  }, [activeFullIdx, tocFilter, treeMeta, collapsedNodes]);

  useEffect(() => {
    if (open && tab === "outline" && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [open, tab, highlightedOrigIdx]);

  const toggleCollapse = (origIdx: number) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx);
      else next.add(origIdx);
      return next;
    });
  };

  const getPageLabel = (pageNum: number): string => {
    const pageObj = indexedPages[pageNum - 1];
    if (pageObj?.headings[0]) return pageObj.headings[0];
    const nearestIdx = activeOutlineIndex(effectiveOutline, pageNum);
    const nearestTitle = nearestIdx >= 0 ? effectiveOutline[nearestIdx].title : "";
    if (nearestTitle) return nearestTitle;
    if (pageObj?.text) {
      const firstLine = pageObj.text.split("\n").find((l) => l.trim().length >= 8);
      if (firstLine) return firstLine.trim().slice(0, 64);
    }
    return "";
  };

  const formatPageBadge = (pdfPage: number): string => {
    const printed = pageLabels[pdfPage - 1];
    if (printed && printed !== String(pdfPage)) {
      return printed;
    }
    return String(pdfPage);
  };

  const studyTotal = pinnedPages.length + highlights.length + notes.length;

  const filteredPins = useMemo(() => {
    const q = studyFilter.trim().toLowerCase();
    if (!q) return pinnedPages;
    return pinnedPages.filter((p) =>
      matchesStudyQuery(q, { page: p, label: pageLabels[p - 1], texts: [getPageLabel(p)] })
    );
  }, [pinnedPages, studyFilter, indexedPages, effectiveOutline, pageLabels]);

  const hasExpandableToc = useMemo(
    () => treeMeta.hasChildren.some(Boolean),
    [treeMeta]
  );

  const expandAllToc = () => setCollapsedNodes(new Set());
  const collapseAllToc = () => {
    const next = new Set<number>();
    for (let i = 0; i < effectiveOutline.length; i++) {
      if (treeMeta.hasChildren[i]) next.add(i);
    }
    setCollapsedNodes(next);
  };

  const jumpAndMaybeClose = (fn: () => void) => {
    fn();
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      onClose();
    }
  };

  const filteredHighlights = useMemo(() => {
    const q = studyFilter.trim().toLowerCase();
    const sorted = [...highlights]
      .filter((h) => studyColorFilter === "all" || h.color === studyColorFilter)
      .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    if (!q) return sorted;
    return sorted.filter((h) =>
      matchesStudyQuery(q, {
        page: h.page,
        label: pageLabels[h.page - 1],
        texts: [h.text, h.note || "", h.color],
      })
    );
  }, [highlights, studyFilter, studyColorFilter, pageLabels]);

  const filteredNotes = useMemo(() => {
    const q = studyFilter.trim().toLowerCase();
    const sorted = [...notes].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt);
    if (!q) return sorted;
    return sorted.filter((n) =>
      matchesStudyQuery(q, { page: n.page, label: pageLabels[n.page - 1], texts: [n.content] })
    );
  }, [notes, studyFilter, pageLabels]);

  if (!rendered) return null;

  return (
    <>
      {/* Subtle backdrop on narrow screens when sidebar opens as slide-over */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-x-0 bottom-0 top-12 z-20 bg-black/25 backdrop-blur-[1px] transition-opacity duration-200 ease-out motion-reduce:transition-none md:hidden ${
          entered ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <aside
        aria-label={t("Document contents, study notes, and files")}
        aria-hidden={!open}
        className={`fixed bottom-0 left-0 top-12 z-30 flex w-[300px] max-w-[85vw] shrink-0 flex-col overflow-hidden border-r border-[#e4e4e7] bg-[#ffffff] shadow-2xl transition-[transform,opacity,width] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none md:static md:z-auto md:shadow-none dark:border-[#27272a] dark:bg-[#16181d] ${
          entered
            ? "translate-x-0 opacity-100 md:w-[300px]"
            : "-translate-x-full opacity-0 md:w-0 md:translate-x-0 md:border-r-0"
        }`}
      >
      <div className="flex w-[300px] max-w-[85vw] flex-1 flex-col min-h-0">
      <div className="flex items-center justify-between border-b border-[#e4e4e7] px-2.5 py-2 dark:border-[#27272a]">
        <div role="tablist" aria-label={t("Sidebar")} className="flex items-center gap-0.5 rounded-lg bg-[#f4f4f5] p-0.5 text-[11px] font-medium dark:bg-[#20232b]">
          {(
            [
              { id: "outline", label: t("Contents") },
              { id: "map", label: t("Map") },
              { id: "study", label: t("Study ({n})", { n: studyTotal }) },
              { id: "recent", label: t("Files") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`rounded-md px-2 py-1 whitespace-nowrap shrink-0 transition-colors ${
                tab === item.id
                  ? "bg-[#ffffff] text-[#18181b] shadow-xs dark:bg-[#2c303a] dark:text-[#f4f4f5]"
                  : "text-[#71717a] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-[#f4f4f5]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t("Close sidebar")}
          className="rounded-md p-1 text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#252831] dark:hover:text-[#f4f4f5]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {tab === "outline" && (effectiveOutline.length > 8 || hasExpandableToc) && (
        <div className="space-y-1.5 border-b border-[#eeeeee] px-2.5 py-2 dark:border-[#242424]">
          {effectiveOutline.length > 8 && (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-[#6b6b6b]" />
              <input
                type="text"
                value={tocFilter}
                onChange={(e) => setTocFilter(e.target.value)}
                placeholder={t("Filter {n} sections…", { n: effectiveOutline.length })}
                aria-label={t("Filter table of contents")}
                className="h-7 w-full rounded-md border border-[#e5e5e5] bg-[#f8f8f8] pl-7 pr-6 text-[11px] text-[#171717] placeholder:text-[#6b6b6b] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
              />
              {tocFilter && (
                <button
                  type="button"
                  onClick={() => setTocFilter("")}
                  aria-label={t("Clear filter")}
                  className="absolute right-1.5 text-[#6b6b6b] hover:text-[#171717] dark:hover:text-[#ededed]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
          {hasExpandableToc && !tocFilter.trim() && (
            <div className="flex items-center justify-end gap-2 text-[11px] text-[#737373] dark:text-[#8a8a8a]">
              <button
                type="button"
                onClick={expandAllToc}
                className="hover:text-[#171717] dark:hover:text-[#ededed]"
              >
                {t("Expand all")}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={collapseAllToc}
                className="hover:text-[#171717] dark:hover:text-[#ededed]"
              >
                {t("Collapse all")}
              </button>
            </div>
          )}
        </div>
      )}

      {tab === "study" && (
        <div className="space-y-2 border-b border-[#eeeeee] px-2.5 py-2.5 dark:border-[#242424]">
          <div className="flex items-center gap-1.5">
            <div className="relative flex flex-1 items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-[#6b6b6b]" />
              <input
                type="text"
                value={studyFilter}
                onChange={(e) => setStudyFilter(e.target.value)}
                placeholder={t("Filter pins, highlights & notes…")}
                aria-label={t("Filter pins, highlights and notes")}
                className="h-7 w-full rounded-md border border-[#e5e5e5] bg-[#f8f8f8] pl-7 pr-6 text-[11px] text-[#171717] placeholder:text-[#6b6b6b] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
              />
              {studyFilter && (
                <button
                  type="button"
                  onClick={() => setStudyFilter("")}
                  aria-label={t("Clear filter")}
                  className="absolute right-1.5 text-[#6b6b6b] hover:text-[#171717] dark:hover:text-[#ededed]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onOpenExport}
              disabled={!activeFileId}
              title={t("Export pinned pages, highlights & notes as Markdown or PDF")}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#171717] px-2 text-[11px] font-medium text-white transition-colors hover:bg-[#333333] disabled:opacity-40 dark:bg-[#ededed] dark:text-[#111111] dark:hover:bg-[#d4d4d4]"
            >
              <Download className="h-3 w-3" />
              {t("Export")}
            </button>
          </div>

          {/* 4-Color Highlight Filter Bar */}
          {highlights.length > 0 && (
            <div className="flex items-center gap-1 text-[11px]">
              {COLOR_FILTERS.map((cf) => {
                const active = studyColorFilter === cf.id;
                return (
                  <button
                    key={cf.id}
                    type="button"
                    onClick={() => setStudyColorFilter(cf.id)}
                    title={cf.id === "all" ? t("Show all highlight colors") : t("Show only {color} highlights", { color: t(cf.label).toLowerCase() })}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                      active
                        ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#111111]"
                        : "text-[#737373] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
                    }`}
                  >
                    {cf.dotClass && <span className={`h-2 w-2 rounded-full ${cf.dotClass}`} />}
                    <span>{t(cf.label)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Quick Note Composer for Active Page */}
          {activeFileId && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = draftText.trim();
                if (!clean) return;
                onAddNote(draftPage, clean);
                setDraftText("");
              }}
              className="space-y-1.5"
            >
              <textarea
                ref={noteInputRef}
                aria-label={t("Note for page {n}", { n: draftPage })}
                rows={2}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && draftText.trim()) {
                    e.preventDefault();
                    onAddNote(draftPage, draftText.trim());
                    setDraftText("");
                  }
                }}
                placeholder={t("Jot a note for p. {n}… ({keys} to save)", { n: draftPage, keys: saveKeys })}
                className="w-full resize-none rounded-md border border-[#e5e5e5] bg-[#f8f8f8] px-2.5 py-1.5 text-[11px] leading-relaxed text-[#171717] placeholder:text-[#6b6b6b] focus:border-[#2563eb] focus:bg-[#ffffff] focus:outline-none dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:focus:border-[#60a5fa]"
              />
              {draftText.trim() && (
                <div className="flex items-center justify-between">
                  <span className="font-code text-[11px] text-[#6b6b6b]">
                    {t("Saving to p. {n}", { n: draftPage })}
                  </span>
                  <button
                    type="submit"
                    className="inline-flex h-6 items-center gap-1 rounded bg-[#2563eb] px-2 text-[11px] font-medium text-white hover:bg-[#1d4ed8]"
                  >
                    <Plus className="h-3 w-3" />
                    {t("Add note")}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2.5">
        {tab === "outline" && (
          visibleOutlineEntries.length === 0 ? (
            <p className="px-2 py-6 text-xs leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
              {tocFilter
                ? t("No sections match that filter.")
                : indexingDone
                  ? t("No sections found in this PDF. Describe any page in the top bar to jump straight there.")
                  : t("Detecting document sections… You can also describe any page in the top bar to jump straight there.")}
            </p>
          ) : (
            <nav className="space-y-0.5">
              {outline.length === 0 && (
                <p className="px-2 pb-1.5 text-[11px] uppercase tracking-wider text-[#6b6b6b]">
                  {t("Detected headings")}
                </p>
              )}
              {visibleOutlineEntries.map(({ item, origIdx }) => {
                const isHere = origIdx === highlightedOrigIdx;
                const expandable = !tocFilter.trim() && treeMeta.hasChildren[origIdx];
                const isCollapsed = collapsedNodes.has(origIdx);
                return (
                  <div
                    key={`${item.page}-${origIdx}`}
                    style={{ paddingLeft: `${4 + item.level * 12}px` }}
                    className={`flex items-center rounded-md pr-2 transition-colors ${
                      isHere
                        ? "bg-[#eff6ff] font-medium text-[#1d4ed8] dark:bg-[#1e3a5f]/50 dark:text-[#93c5fd]"
                        : "text-[#262626] hover:bg-[#f5f5f5] dark:text-[#e5e5e5] dark:hover:bg-[#222222]"
                    }`}
                  >
                    {expandable ? (
                      <button
                        type="button"
                        onClick={() => toggleCollapse(origIdx)}
                        aria-label={isCollapsed ? t("Expand section") : t("Collapse section")}
                        className="flex h-6 w-5 shrink-0 items-center justify-center text-[#6b6b6b] hover:text-[#171717] dark:hover:text-[#ededed]"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    ) : (
                      <span className="w-4 shrink-0" aria-hidden="true" />
                    )}
                    <button
                      ref={isHere ? activeItemRef : null}
                      type="button"
                      onClick={() => jumpAndMaybeClose(() => onJumpToPage(item.page))}
                      title={`${item.title} — ${t("PDF p. {n}", { n: item.page })}`}
                      className="flex min-w-0 flex-1 items-baseline justify-between gap-2 py-1.5 text-left text-xs"
                    >
                      <span className="truncate">{item.title}</span>
                      <span className="font-code shrink-0 text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                        {formatPageBadge(item.page)}
                      </span>
                    </button>
                  </div>
                );
              })}
            </nav>
          )
        )}

        {tab === "map" && (
          <div className="space-y-4">
            {/* Live Cross-Chapter Related Pages for the Current Page */}
            <section className="space-y-1.5">
              <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                <GitBranch className="h-3 w-3" />
                {t("Related to p. {n}", { n: currentPage })}
              </p>
              {relatedPages.length === 0 ? (
                <p className="px-1.5 py-1 text-[11px] leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
                  {indexingDone
                    ? t("No other pages strongly share concepts with this page.")
                    : t("Reading pages to connect related sections…")}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {relatedPages.map((rel) => (
                    <button
                      key={`rel-${rel.page}`}
                      type="button"
                      onClick={() => jumpAndMaybeClose(() => onJumpToPage(rel.page))}
                      className="block w-full rounded-md border border-[#eeeeee] bg-[#fafafa] p-2 text-left transition-colors hover:border-[#d4d4d4] hover:bg-[#f4f4f4] dark:border-[#282828] dark:bg-[#1c1c1c] dark:hover:border-[#3a3a3a] dark:hover:bg-[#222222]"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-code text-[11px] font-semibold text-[#2563eb] dark:text-[#60a5fa]">
                          {t("p. {n}", { n: rel.page })}
                        </span>
                        {rel.section && (
                          <span className="truncate text-[10px] text-[#737373] dark:text-[#8a8a8a]">
                            {rel.section}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#262626] dark:text-[#e5e5e5]">
                        {rel.preview}
                      </p>
                      {rel.sharedTerms.length > 0 && (
                        <p className="mt-1 truncate text-[10px] text-[#737373] dark:text-[#8a8a8a]">
                          {rel.sharedTerms.join(" · ")}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Whole-Book Key Concepts (click to run conceptual Q&A) */}
            {documentMap.concepts.length > 0 && (
              <section className="space-y-1.5">
                <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                  <Tag className="h-3 w-3" />
                  {t("Key concepts")}
                </p>
                <div className="flex flex-wrap gap-1 px-0.5">
                  {documentMap.concepts.map((c) => (
                    <button
                      key={c.term}
                      type="button"
                      onClick={() =>
                        jumpAndMaybeClose(() =>
                          onSearchConcept ? onSearchConcept(c.term) : onJumpToPage(c.firstPage)
                        )
                      }
                      title={t("Ask what {term} means in this PDF", { term: c.term })}
                      className="inline-flex items-center gap-1 rounded-md border border-[#e5e5e5] bg-[#fafafa] px-2 py-1 text-[11px] text-[#262626] transition-colors hover:border-[#2563eb] hover:bg-[#eff6ff] hover:text-[#1d4ed8] dark:border-[#2e2e2e] dark:bg-[#1e1e1e] dark:text-[#d4d4d4] dark:hover:border-[#60a5fa] dark:hover:bg-[#172554]/40 dark:hover:text-[#93c5fd]"
                    >
                      <span>{c.term}</span>
                      <span className="font-code text-[10px] opacity-65">
                        {t("{n}p", { n: c.pageCount })}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Structural Landmarks: Definitions, Theorems, Examples, Tables & Figures */}
            <section className="space-y-1.5">
              <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                <Compass className="h-3 w-3" />
                {t("Landmarks ({n})", { n: documentMap.landmarks.length })}
              </p>

              {documentMap.landmarks.length === 0 ? (
                <p className="px-1.5 py-1 text-[11px] leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
                  {indexingDone
                    ? t("No formal definitions, theorems, or figure captions detected yet.")
                    : t("Scanning for definitions, theorems, examples, and figures…")}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    {LANDMARK_FILTERS.filter(
                      (f) =>
                        f.id === "all" || documentMap.landmarks.some((lm) => lm.kind === f.id)
                    ).map((f) => {
                      const active = landmarkKindFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setLandmarkKindFilter(f.id)}
                          className={`rounded px-1.5 py-0.5 transition-colors ${
                            active
                              ? "bg-[#171717] text-white dark:bg-[#ededed] dark:text-[#111111]"
                              : "text-[#737373] hover:bg-[#f0f0f0] dark:text-[#a3a3a3] dark:hover:bg-[#262626]"
                          }`}
                        >
                          {t(f.label)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="space-y-1">
                    {documentMap.landmarks
                      .filter(
                        (lm) => landmarkKindFilter === "all" || lm.kind === landmarkKindFilter
                      )
                      .slice(0, 80)
                      .map((lm, idx) => (
                        <button
                          key={`${lm.kind}-${lm.page}-${idx}`}
                          type="button"
                          onClick={() =>
                            jumpAndMaybeClose(() => onJumpToHighlight(lm.page, lm.highlight))
                          }
                          className="flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-[#f5f5f5] dark:hover:bg-[#222222]"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="mr-1.5 rounded bg-[#f0f0f0] px-1 py-0.5 text-[10px] font-medium text-[#525252] dark:bg-[#262626] dark:text-[#a3a3a3]">
                              {t(LANDMARK_BADGE[lm.kind])}
                            </span>
                            <span className="text-[#262626] dark:text-[#e5e5e5]">{lm.title}</span>
                          </div>
                          <span className="font-code shrink-0 text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                            {formatPageBadge(lm.page)}
                          </span>
                        </button>
                      ))}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {tab === "study" && (
          <div className="space-y-4">
            {studyTotal === 0 ? (
              <p className="px-2 py-4 text-xs leading-relaxed text-[#737373] dark:text-[#a3a3a3]">
                {t("Select text on any page to highlight it, press B to pin a page, or press N to take a note. Export everything to Markdown or PDF anytime.")}
              </p>
            ) : filteredPins.length === 0 &&
              filteredHighlights.length === 0 &&
              filteredNotes.length === 0 ? (
              <p className="px-2 py-4 text-xs text-[#737373] dark:text-[#a3a3a3]">
                {t("Nothing matches “{q}”.", { q: studyFilter })}
              </p>
            ) : (
              <>
                {/* Pinned Pages */}
                {filteredPins.length > 0 && (
                  <section className="space-y-1">
                    <p className="flex items-center gap-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                      <Bookmark className="h-3 w-3" />
                      {t("Pinned pages ({n})", { n: filteredPins.length })}
                    </p>
                    {filteredPins.map((p) => {
                      const label = getPageLabel(p);
                      return (
                        <div
                          key={`pin-${p}`}
                          className="flex items-start justify-between gap-1 rounded-md px-2 py-1.5 text-xs hover:bg-[#f5f5f5] dark:hover:bg-[#222222]"
                        >
                          <button
                            type="button"
                            onClick={() => jumpAndMaybeClose(() => onJumpToPage(p))}
                            className="flex min-w-0 flex-1 items-start gap-2 text-left text-[#171717] dark:text-[#ededed]"
                          >
                            <Bookmark className="mt-0.5 h-3 w-3 shrink-0 fill-current text-[#d97706] dark:text-[#fbbf24]" />
                            <div className="min-w-0 flex-1">
                              <span className="font-code font-medium">
                                {t("p. {n}", { n: p })}
                                {pageLabels[p - 1] && pageLabels[p - 1] !== String(p)
                                  ? ` (${pageLabels[p - 1]})`
                                  : ""}
                              </span>
                              {label && (
                                <p className="mt-0.5 truncate text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                                  {label}
                                </p>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => onTogglePin(p)}
                            aria-label={t("Unpin page {n}", { n: p })}
                            className="rounded p-1 text-[#737373] hover:text-[#dc2626] dark:text-[#a3a3a3]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </section>
                )}

                {/* Saved Highlights */}
                {filteredHighlights.length > 0 && (
                  <section className="space-y-1.5">
                    <p className="flex items-center gap-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                      <Highlighter className="h-3 w-3" />
                      {t("Highlights ({n})", { n: filteredHighlights.length })}
                    </p>
                    {filteredHighlights.map((hl) => {
                      const isEditing = editingHlId === hl.id;
                      return (
                        <div
                          key={hl.id}
                          className={`rounded-md border border-[#eeeeee] border-l-[3px] bg-[#fafafa] p-2 text-xs dark:border-[#282828] dark:bg-[#1c1c1c] ${SWATCH_BORDER[hl.color]}`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                jumpAndMaybeClose(() => onJumpToHighlight(hl.page, hl.text, hl.id))
                              }
                              title={t("Go to this highlighted passage")}
                              className="min-w-0 flex-1 text-left"
                            >
                              <span className="font-code text-[11px] font-semibold text-[#2563eb] dark:text-[#60a5fa]">
                                {t("p. {n}", { n: hl.page })}
                              </span>
                              <p className="mt-0.5 line-clamp-3 text-[11px] leading-relaxed text-[#262626] dark:text-[#e5e5e5]">
                                “{hl.text}”
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteHighlight(hl.id)}
                              aria-label={t("Delete highlight")}
                              className="rounded p-0.5 text-[#6b6b6b] hover:text-[#dc2626]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>

                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                onUpdateHighlightNote(hl.id, editingHlVal.trim());
                                setEditingHlId(null);
                              }}
                              className="mt-1.5 flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingHlVal}
                                onChange={(e) => setEditingHlVal(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setEditingHlId(null);
                                  }
                                }}
                                placeholder={t("Add a note to this highlight… (Esc to cancel)")}
                                className="h-6 flex-1 rounded border border-[#d4d4d4] bg-white px-2 text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#141414] dark:text-[#ededed]"
                              />
                              <button
                                type="submit"
                                className="h-6 rounded bg-[#2563eb] px-2 text-[11px] font-medium text-white"
                              >
                                {t("Save")}
                              </button>
                            </form>
                          ) : hl.note ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingHlId(hl.id);
                                setEditingHlVal(hl.note || "");
                              }}
                              className="mt-1.5 block w-full text-left text-[11px] italic text-[#525252] hover:text-[#171717] dark:text-[#a3a3a3] dark:hover:text-[#ededed]"
                            >
                              {t("Note: {text}", { text: hl.note })}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingHlId(hl.id);
                                setEditingHlVal("");
                              }}
                              className="mt-1 text-[11px] text-[#6b6b6b] hover:text-[#2563eb] dark:hover:text-[#60a5fa]"
                            >
                              {t("+ Add note")}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </section>
                )}

                {/* Page Notes */}
                {filteredNotes.length > 0 && (
                  <section className="space-y-1.5">
                    <p className="flex items-center gap-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6b6b6b]">
                      <StickyNote className="h-3 w-3" />
                      {t("Notes ({n})", { n: filteredNotes.length })}
                    </p>
                    {filteredNotes.map((note) => {
                      const isEditing = editingNoteId === note.id;
                      return (
                        <div
                          key={note.id}
                          className="rounded-md border border-[#eeeeee] bg-[#fafafa] p-2 text-xs dark:border-[#282828] dark:bg-[#1c1c1c]"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => jumpAndMaybeClose(() => onJumpToPage(note.page))}
                              className="inline-flex items-center gap-1.5 text-left"
                            >
                              <span className="font-code text-[11px] font-semibold text-[#2563eb] dark:text-[#60a5fa]">
                                {t("p. {n}", { n: note.page })}
                              </span>
                              {note.source === "lm" && (
                                <span className="text-[11px] text-[#737373] dark:text-[#8a8a8a]">
                                  · {t("On-device AI")}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteNote(note.id)}
                              aria-label={t("Delete note")}
                              className="rounded p-0.5 text-[#6b6b6b] hover:text-[#dc2626]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>

                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (editingNoteVal.trim()) {
                                  onUpdateNote(note.id, editingNoteVal.trim());
                                }
                                setEditingNoteId(null);
                              }}
                              className="mt-1.5 space-y-1.5"
                            >
                              <textarea
                                aria-label={t("Edit note")}
                                rows={3}
                                autoFocus
                                value={editingNoteVal}
                                onChange={(e) => setEditingNoteVal(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setEditingNoteId(null);
                                  } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    if (editingNoteVal.trim()) {
                                      onUpdateNote(note.id, editingNoteVal.trim());
                                    }
                                    setEditingNoteId(null);
                                  }
                                }}
                                className="w-full resize-none rounded border border-[#d4d4d4] bg-white p-1.5 text-[11px] leading-relaxed text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#141414] dark:text-[#ededed]"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="h-6 rounded px-2 text-[11px] text-[#737373] hover:text-[#171717] dark:hover:text-[#ededed]"
                                >
                                  {t("Cancel")}
                                </button>
                                <button
                                  type="submit"
                                  className="h-6 rounded bg-[#2563eb] px-2 text-[11px] font-medium text-white"
                                >
                                  {t("Save")}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(note.id);
                                setEditingNoteVal(note.content);
                              }}
                              title={t("Click to edit note")}
                              className="mt-1 block w-full whitespace-pre-wrap text-left text-[11px] leading-relaxed text-[#262626] hover:text-[#171717] dark:text-[#d4d4d4] dark:hover:text-[#ffffff]"
                            >
                              {note.content}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {tab === "recent" && (
          <div className="space-y-2">
            <div className="space-y-1.5">
{onOpenDemoBook && (
              <button
                type="button"
                onClick={onOpenDemoBook}
                className="flex w-full items-center gap-2 rounded-md border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-2 text-left text-xs font-medium text-[#171717] transition-colors hover:bg-[#f0f0f0] dark:border-[#2e2e2e] dark:bg-[#1f1f1f] dark:text-[#ededed] dark:hover:bg-[#282828]"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#2563eb] dark:text-[#60a5fa]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate">{t("Open the 1,048-page MIT textbook")}</p>
                  <p className="truncate text-[11px] font-normal text-[#737373] dark:text-[#a3a3a3]">
                    {t("Mathematics for Computer Science (sample)")}
                  </p>
                </div>
              </button>
              )}

              <button
                type="button"
                onClick={() => setShowSidebarUrlForm((v) => !v)}
                className="flex w-full items-center gap-2 rounded-md border border-dashed border-[#dcdcdc] px-2.5 py-1.5 text-left text-[11px] font-medium text-[#525252] transition-colors hover:border-[#2563eb] hover:text-[#171717] dark:border-[#303030] dark:text-[#a3a3a3] dark:hover:border-[#60a5fa] dark:hover:text-[#ededed]"
              >
                <Link2 className="h-3.5 w-3.5 shrink-0" />
                {t("Open PDF from a link…")}
              </button>

              {showSidebarUrlForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = sidebarUrlVal.trim();
                    if (!clean) return;
                    setSidebarUrlVal("");
                    setShowSidebarUrlForm(false);
                    onOpenRemoteUrl(clean);
                    if (typeof window !== "undefined" && window.innerWidth < 768) {
                      onClose();
                    }
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    // Plain text, like the start screen: "example.com/paper.pdf" is completed to https://.
                    type="text"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={t("PDF link")}
                    required
                    autoFocus
                    value={sidebarUrlVal}
                    onChange={(e) => setSidebarUrlVal(e.target.value)}
                    placeholder="https://arxiv.org/pdf/1706.03762"
                    className="h-7 min-w-0 flex-1 rounded-md border border-[#d4d4d4] bg-[#ffffff] px-2 text-[11px] text-[#171717] focus:border-[#2563eb] focus:outline-none dark:border-[#333333] dark:bg-[#141414] dark:text-[#ededed]"
                  />
                  <button
                    type="submit"
                    className="h-7 shrink-0 rounded-md bg-[#2563eb] px-2.5 text-[11px] font-medium text-white hover:bg-[#1d4ed8]"
                  >
                    {t("Open")}
                  </button>
                </form>
              )}
            </div>

            {recentFiles.length === 0 ? (
              <p className="px-2 py-4 text-xs text-[#737373] dark:text-[#a3a3a3]">
                {t("PDFs you open are saved in this browser, so you can pick up where you left off.")}
              </p>
            ) : (
              <div className="space-y-1">
                {recentFiles.map((file) => {
                  const active = file.id === activeFileId;
                  const confirming = confirmDeleteId === file.id;
                  const studyCount =
                    file.pinnedPages.length +
                    (file.highlights?.length || 0) +
                    (file.notes?.length || 0);
                  const readPct =
                    file.pageCount > 1
                      ? Math.min(100, Math.round(((file.lastPage - 1) / (file.pageCount - 1)) * 100))
                      : 100;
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
                        onClick={() => jumpAndMaybeClose(() => onOpenRecent(file.id))}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737373] dark:text-[#a3a3a3]" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#171717] dark:text-[#ededed]">
                            {file.fileName}
                          </p>
                          <p className="mt-0.5 font-code text-[11px] text-[#737373] dark:text-[#a3a3a3]">
                            {t("p. {n}", { n: file.lastPage })}/{file.pageCount} · {formatBytes(file.fileSize)}
                            {studyCount > 0 ? ` · ${t("{n} saved", { n: studyCount })}` : ""}
                          </p>
                          <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-[#e5e5e5] dark:bg-[#2b2b2b]">
                            <div
                              className="h-full bg-[#2563eb]/75 dark:bg-[#60a5fa]/75"
                              style={{ width: `${Math.max(2, readPct)}%` }}
                            />
                          </div>
                        </div>
                      </button>
                      {confirming ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteRecent(file.id);
                          }}
                          className="shrink-0 rounded bg-[#dc2626] px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-[#b91c1c]"
                        >
                          {t("Remove?")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(file.id)}
                          aria-label={t("Remove {name}", { name: file.fileName })}
                          className="rounded p-1 text-[#737373] opacity-50 transition-opacity hover:text-[#dc2626] focus:opacity-100 group-hover:opacity-100 sm:opacity-35 dark:text-[#a3a3a3]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
      </div>
    </aside>
    </>
  );
};
