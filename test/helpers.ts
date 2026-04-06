import type { IndexedPage, PageSignals } from "../src/types";

export function signals(overrides: Partial<PageSignals> = {}): PageSignals {
  return {
    hasAbstract: false,
    hasIntro: false,
    hasMethod: false,
    hasExperiments: false,
    hasConclusion: false,
    hasLimitations: false,
    hasRelatedWork: false,
    hasReferences: false,
    hasAppendix: false,
    tableCount: 0,
    figureCount: 0,
    equationScore: 0,
    citationCount: 0,
    ...overrides,
  };
}

export function page(n: number, text: string, headings: string[] = [], captions: string[] = []): IndexedPage {
  return { page: n, text, headings, captions, signals: signals() };
}

export function filler(n: number): string {
  return `Plain filler paragraph number ${n} about nothing in particular, kept long enough to look like body text.`;
}
