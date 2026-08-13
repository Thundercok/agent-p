export interface OutlineItem {
  title: string;
  page: number;
  level: number;
}

export interface PageSignals {
  hasAbstract: boolean;
  hasIntro: boolean;
  hasMethod: boolean;
  hasExperiments: boolean;
  hasConclusion: boolean;
  hasLimitations: boolean;
  hasRelatedWork: boolean;
  hasReferences: boolean;
  hasAppendix: boolean;
  tableCount: number;
  figureCount: number;
  equationScore: number;
  citationCount: number;
}

export interface IndexedPage {
  page: number;
  text: string;
  headings: string[];
  captions: string[];
  signals: PageSignals;
  /** Set once the page's text was extracted (blank pages too), so a resumed index skips it. */
  extracted?: boolean;
}

export interface PageChunk {
  page: number;
  chunkIndex: number;
  heading: string;
  text: string;
}

/** Compact Int8-quantized 384-dim neural embedding for a PDF passage (~384 bytes/chunk) */
export interface PageVectorEntry {
  page: number;
  chunkIndex: number;
  heading: string;
  text: string;
  vector: Int8Array;
}

export interface TinyLmState {
  /** "off": the search model is not downloaded; search is keyword-only until the user opts in. */
  phase: "idle" | "off" | "loading" | "embedding" | "ready" | "error";
  downloadPct: number;
  embeddedPages: number;
  totalPages: number;
  error?: string;
}

export type HighlightColor = "yellow" | "green" | "blue" | "rose";

export interface SavedHighlight {
  id: string;
  page: number;
  text: string;
  color: HighlightColor;
  note?: string;
  createdAt: number;
}

export interface PageNote {
  id: string;
  page: number;
  content: string;
  source?: "user" | "lm";
  createdAt: number;
  updatedAt: number;
}

export interface StoredPdfMeta {
  id: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  lastPage: number;
  zoom: number;
  /** True once the user picked a zoom; until then the reader keeps fit-to-width. */
  zoomChosen?: boolean;
  pinnedPages: number[];
  highlights?: SavedHighlight[];
  notes?: PageNote[];
  openedAt: number;
  sourceUrl?: string;
  /** Page rotation in degrees (0, 90, 180, 270). */
  rotation?: number;
}

export interface StoredPdfRecord {
  meta: StoredPdfMeta;
  bytes: Uint8Array;
  indexedPages?: IndexedPage[];
  vectors?: PageVectorEntry[];
}

export interface PageMatch {
  page: number;
  score: number;
  reason: string;
  highlight: string;
}
