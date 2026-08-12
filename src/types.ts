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
}

export interface StoredPdfMeta {
  id: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  lastPage: number;
  zoom: number;
  pinnedPages: number[];
  openedAt: number;
}

export interface StoredPdfRecord {
  meta: StoredPdfMeta;
  bytes: Uint8Array;
  indexedPages?: IndexedPage[];
}

export interface PageMatch {
  page: number;
  score: number;
  reason: string;
  highlight: string;
}
