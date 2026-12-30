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

export interface ExtractedPdfTable {
  id: string;
  page: number;
  caption?: string;
  headers: string[];
  rows: string[][];
  bbox: { x: number; y: number; width: number; height: number };
  confidence: number;
  numericCellCount: number;
  surroundingText?: string;
}

export type NormalizedBBox = [number, number, number, number]; // [x0, y0, x1, y1] in 0..1 top-down page coords

export type LayoutElementType =
  | "text"
  | "title"
  | "table"
  | "formula"
  | "figure"
  | "caption"
  | "footnote"
  | "header_footer"
  | "code"
  | "list"
  | "reference"
  | "chemical"
  | "annotation";

export interface LayoutRegion {
  id: string;
  type: LayoutElementType;
  bbox: NormalizedBBox;
  readingOrder: number;
  text: string;
  confidence: number;
  /** Lazily populated by AgenticOCR on-demand deep parsing (Markdown/HTML table, formula, code). */
  deepContent?: string;
}

export interface PageLayoutSnapshot {
  page: number;
  width: number;
  height: number;
  columnCount: number;
  strippedHeaderFooterCount: number;
  regions: LayoutRegion[];
}

export interface IndexedPage {
  page: number;
  text: string;
  headings: string[];
  captions: string[];
  signals: PageSignals;
  /** Deterministically reconstructed native PDF tables (borderless, multi-level headers, math/units). */
  tables?: ExtractedPdfTable[];
  /** OXR-inspired decoupled layout blocks with XY-Cut++ reading order and normalized bboxes. */
  layout?: PageLayoutSnapshot;
  /** Set once the page's text was extracted (blank pages too), so a resumed index skips it. */
  extracted?: boolean;
  /** True when the page text was recovered locally via on-device OCR. */
  ocrExtracted?: boolean;
}

export interface PageChunk {
  page: number;
  chunkIndex: number;
  heading: string;
  text: string;
}

/** Int8 embedding (fixed scale 1/127 of an L2-normalised vector; 64 dims with potion-base-2M = 64 bytes) plus the passage text it was built from. */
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

export interface OcrState {
  phase: "idle" | "preloading" | "scanning" | "ready" | "error";
  downloadPct: number;
  donePages: number;
  totalScannedPages: number;
  currentOcrPage: number | null;
  engineReady: boolean;
  error?: string;
}

export type SemanticClusterKind =
  | "concept"
  | "definition"
  | "proof"
  | "example"
  | "comparison"
  | "visual"
  | "conclusion"
  | "exercise";

export interface SemanticClusterItem {
  page: number;
  score: number;
  snippet: string;
  highlight: string;
  section?: string;
  role?: MatchRole;
  chapterKey: string;
}

export interface SemanticCluster {
  id: string;
  label: string;
  subQuery: string;
  kind: SemanticClusterKind;
  chapters: string[];
  items: SemanticClusterItem[];
}

export type HighlightColor = "yellow" | "green" | "blue" | "rose";

export interface SavedHighlight {
  id: string;
  /** Page the highlighted text starts on. */
  page: number;
  /** Last page the text reaches, set only when the selection ran onto later pages. */
  endPage?: number;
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

export interface SavedSnip {
  id: string;
  page: number;
  label: string;
  dataUrl: string;
  width: number;
  height: number;
  pinned?: boolean;
  /** Read from the image by the formula model, once asked for. */
  latex?: string;
  createdAt: number;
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
  snips?: SavedSnip[];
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

export type MatchRole =
  | "answer"
  | "definition"
  | "proof"
  | "example"
  | "table"
  | "figure"
  | "conclusion"
  | "comparison"
  | "section"
  | "semantic";

export interface PageMatch {
  page: number;
  score: number;
  reason: string;
  highlight: string;
  role?: MatchRole;
  section?: string;
  /** Optional OXR-style source region grounding for hairline bbox highlight on the PDF canvas. */
  regionId?: string;
  regionType?: LayoutElementType;
  bbox?: NormalizedBBox;
}

export type QueryIntent =
  | "definition"
  | "comparison"
  | "cause_how"
  | "proof"
  | "example"
  | "conclusion"
  | "visual"
  | "explore";

export interface ExtractiveCitation {
  page: number;
  sentence: string;
  highlight: string;
  role?: MatchRole;
  section?: string;
}

export interface ComparisonSide {
  label: string;
  page: number;
  sentence: string;
  highlight: string;
  section?: string;
}

export interface ResolvedAlias {
  short: string;
  full: string;
  page: number;
}

export interface DirectAnswerFact {
  kind: "table_cell" | "metric" | "formula" | "list" | "verdict";
  label: string;
  value?: string;
  items?: string[];
  page: number;
  highlight: string;
  section?: string;
}

export interface ReasoningHop {
  stepLabel: string;
  page: number;
  sentence: string;
  highlight: string;
  section?: string;
}

export type ConfidenceBand = "high" | "medium" | "low";

export interface ExtractiveAnswer {
  intent: QueryIntent;
  citations: ExtractiveCitation[];
  /** Deterministically reconstructed native PDF tables matching the reader's query. */
  tables?: ExtractedPdfTable[];
  /** Pinpointed direct answer (exact table cell, numeric metric, Big-O/formula, or enumerated list). */
  directFact?: DirectAnswerFact;
  /** True multi-hop reasoning chain (A -> Bridge -> B) when concepts connect across chapters. */
  reasoningChain?: {
    bridgeTerm?: string;
    hops: ReasoningHop[];
  };
  /** Acronyms/aliases automatically bridged from this document (e.g. RAG -> Retrieval-Augmented Generation). */
  resolvedAliases?: ResolvedAlias[];
  comparison?: {
    sideA: ComparisonSide;
    sideB: ComparisonSide;
    jointPage?: number;
  };
  /** Calibrated evidence confidence in [0, 1]. */
  confidence?: number;
  /** Reader-facing calibrated confidence band ("high" | "medium" | "low"). */
  confidenceBand?: ConfidenceBand;
}

export interface RelatedPageItem {
  page: number;
  score: number;
  section: string;
  sharedTerms: string[];
  preview: string;
}

export type LandmarkKind = "definition" | "theorem" | "example" | "visual";

export interface DocumentLandmark {
  kind: LandmarkKind;
  title: string;
  page: number;
  highlight: string;
}

export interface ConceptItem {
  term: string;
  pageCount: number;
  firstPage: number;
}

export interface DocumentMap {
  concepts: ConceptItem[];
  landmarks: DocumentLandmark[];
}

export interface PrerequisiteRef {
  term: string;
  page: number;
  snippet: string;
  highlight: string;
  section?: string;
}

export interface QuizCard {
  question: string;
  answer: string;
  page: number;
  highlight: string;
  kind: "definition" | "concept" | "mechanism";
}

export interface ClosestPageHint {
  page: number;
  section?: string;
  snippet?: string;
  highlight?: string;
}

export interface MicroBrief {
  kind: "page" | "selection" | "followup";
  headline: string;
  bullets: ExtractiveCitation[];
  prerequisites: PrerequisiteRef[];
  quizCards: QuizCard[];
  /** Deterministically reconstructed tables relevant to this page brief or follow-up answer. */
  tables?: ExtractedPdfTable[];
  /** Pinpointed direct fact (exact table cell, numeric value, formula, or reconstructed list). */
  directFact?: DirectAnswerFact;
  /** True multi-hop reasoning chain (A -> Bridge Concept -> B) across pages/chapters. */
  reasoningChain?: {
    bridgeTerm?: string;
    hops: ReasoningHop[];
  };
  /** Acronyms/aliases automatically resolved from the PDF for this answer. */
  resolvedAliases?: ResolvedAlias[];
  /** Auto-inferred retrieval scope ("page", explicit "crossref", or expanded "book"). */
  scope?: "page" | "crossref" | "book";
  /** Resolved explicit cross-reference label such as "Table 2" or "Figure 1". */
  referencedLabel?: string;
  /** True when the document does not contain reliable evidence to answer the question. */
  insufficientEvidence?: boolean;
  /** Nearest candidate pages to inspect when insufficientEvidence is true. */
  closestPages?: ClosestPageHint[];
  /** Calibrated evidence confidence in [0, 1]. */
  confidence?: number;
  /** Reader-facing calibrated confidence band ("high" | "medium" | "low"). */
  confidenceBand?: ConfidenceBand;
}


