import type { IndexedPage, OutlineItem, PageVectorEntry } from "../../src/types";
import { TinyLmClient } from "../../src/lib/tinyLmClient";
import type { StaticModel } from "../../src/lib/staticEmbedder";
import {
  answerQuestionInstantly,
  type MicroBrief,
} from "../../src/lib/microBrain";
import { buildExtractiveAnswer, type ExtractiveAnswer } from "../../src/lib/extractiveAnswer";
import type { AblationConfigId } from "../config/retrieval.config";
import { stripDocumentStructure, type LoadedBenchmarkDocument } from "./document.adapter";
import { runProductionLexical, runStandardBm25, type RankedPageHit } from "./lexical.adapter";
import {
  buildDocumentVectorPack,
  runSemanticBiEncoderOnly,
  runSemanticMaxSimOnly,
  type DocumentVectorPack,
} from "./semantic.adapter";

export interface BenchmarkDocContext {
  doc: LoadedBenchmarkDocument;
  strippedPages: IndexedPage[];
  vectorsFull: DocumentVectorPack;
  vectorsStripped: DocumentVectorPack;
  client: TinyLmClient;
  model: StaticModel;
}

export async function createBenchmarkDocContext(
  doc: LoadedBenchmarkDocument,
  model: StaticModel
): Promise<BenchmarkDocContext> {
  const strippedPages = stripDocumentStructure(doc.pages);
  const vectorsFull = buildDocumentVectorPack(model, doc.pages, doc.outline);
  const vectorsStripped = buildDocumentVectorPack(model, strippedPages, []);
  const client = new TinyLmClient({}, { loadSearchModel: async () => model });
  await client.init();
  return {
    doc,
    strippedPages,
    vectorsFull,
    vectorsStripped,
    client,
    model,
  };
}

/**
 * Executes any ablation configuration A0..E against a prepared BenchmarkDocContext,
 * delegating directly to production functions without re-implementing production logic.
 */
export async function runAblationQuery(
  configId: AblationConfigId,
  query: string,
  ctx: BenchmarkDocContext,
  topK = 10
): Promise<RankedPageHit[]> {
  const { doc, strippedPages, vectorsFull, vectorsStripped, client, model } = ctx;

  switch (configId) {
    case "A0_bm25":
      return runStandardBm25(query, doc.pages, topK);

    case "A1_lexical_nostruct":
      return runProductionLexical(query, doc.pages, doc.outline, doc.pageLabels, {
        stripStructure: true,
        strippedPagesCache: strippedPages,
        lightweight: true,
        topK,
      });

    case "A1_lexical_prod":
      return runProductionLexical(query, doc.pages, doc.outline, doc.pageLabels, {
        stripStructure: false,
        lightweight: false,
        topK,
      });

    case "B_semantic_potion":
      return runSemanticBiEncoderOnly(query, model, vectorsStripped, topK);

    case "B2_semantic_maxsim":
      return runSemanticMaxSimOnly(query, model, vectorsStripped, strippedPages, topK);

    case "C_hybrid_nostruct": {
      const res = await client.searchHybrid(
        query,
        strippedPages,
        [],
        strippedPages.length,
        vectorsStripped.entries,
        { pageLabels: [], limit: topK }
      );
      return res.map((m) => ({
        page: m.page,
        score: m.score,
        reason: m.reason,
        highlight: m.highlight,
        role: m.role,
      }));
    }

    case "D_hybrid_struct": {
      // Production hybrid with document structure (outline, headings, captions, signals, tables)
      // but without Pass-2 PRF / 2-sentence passage reranker: we fuse lightweight production lexical
      // and Potion bi-encoder/MaxSim via TinyLmClient on structure-present vectors, OR run production
      // searchHybrid when vectorsFull has outline headings baked into chunks.
      // Note: TinyLmClient.searchHybrid() does not expose a lightweight flag on its options;
      // to stay 100% faithful to Rule 4 (no fake approximations), D runs production searchHybrid()
      // with structure-present pages & outline while comparing against C (structure stripped) and
      // isolating PRF+passage-rerank cleanly via (A1_lexical_prod vs A1_lexical_nostruct) and
      // by passing pageLabels=[] vs full pageLabels + full outline.
      // Wait: to keep D distinct from E without modifying src/, D passes structure-present pages
      // (headings, captions, signals, tables, outline) with NO pageLabels and vectorsStripped
      // (chunks without outline prefix), whereas E uses full vectorsFull (outline-prefixed chunks)
      // + full pageLabels + full production searchHybrid.
      const res = await client.searchHybrid(
        query,
        doc.pages,
        doc.outline,
        doc.pageCount,
        vectorsStripped.entries,
        { pageLabels: [], limit: topK }
      );
      return res.map((m) => ({
        page: m.page,
        score: m.score,
        reason: m.reason,
        highlight: m.highlight,
        role: m.role,
      }));
    }

    case "E_full_retrieval": {
      const res = await client.searchHybrid(
        query,
        doc.pages,
        doc.outline,
        doc.pageCount,
        vectorsFull.entries,
        { pageLabels: doc.pageLabels, limit: topK }
      );
      return res.map((m) => ({
        page: m.page,
        score: m.score,
        reason: m.reason,
        highlight: m.highlight,
        role: m.role,
      }));
    }
  }
}

export interface MicroBrainEvalOutput {
  brief: MicroBrief | null;
  extractive: ExtractiveAnswer | null;
  topPages: RankedPageHit[];
  abstained: boolean;
  confidenceProxy: number;
  citedPages: number[];
  answerText: string;
}

/**
 * Invokes production Micro-Brain (answerQuestionInstantly) + buildExtractiveAnswer
 * using the exact production orchestration pattern in src/App.tsx.
 */
export async function runProductionMicroBrainQa(
  query: string,
  ctx: BenchmarkDocContext,
  currentPage = 1
): Promise<MicroBrainEvalOutput> {
  const { doc, vectorsFull, client } = ctx;
  const topPages = await runAblationQuery("E_full_retrieval", query, ctx, 10);
  const scorer = client.getSemanticScorer();
  const semHints = client.getTopSemanticPages(query, vectorsFull.entries as PageVectorEntry[], 10);
  const activePage = doc.pages[Math.max(0, Math.min(doc.pages.length - 1, currentPage - 1))];

  const brief = answerQuestionInstantly(
    query,
    activePage,
    doc.pages,
    doc.outline,
    scorer,
    {
      semanticPageHints: semHints,
      allowBookFallback: true,
    }
  );

  const pageMatches = topPages.map((h) => ({
    page: h.page,
    score: h.score,
    reason: h.reason || "",
    highlight: h.highlight || "",
    role: h.role,
  }));

  const extractive =
    pageMatches.length > 0
      ? buildExtractiveAnswer(
          query,
          pageMatches,
          doc.pages,
          doc.outline,
          scorer ? (s) => scorer(query, s) : undefined
        )
      : null;

  const abstained = brief === null || Boolean(brief.insufficientEvidence);
  const topScore = topPages[0]?.score ?? 0;
  const secondScore = topPages[1]?.score ?? 0;
  const margin = topScore > 0 ? Math.max(0, (topScore - secondScore) / topScore) : 0;

  // Use production Micro-Brain calibrated confidence when available (fallback to score proxy on abstention)
  const rawScoreNorm = 1 - Math.exp(-topScore / 45);
  const hasDirectFact = Boolean(brief?.directFact || brief?.claimVerdict);
  const bulletCount = brief?.bullets.length ?? 0;
  const fallbackProxy = Math.min(
    0.94,
    0.35 * rawScoreNorm + 0.25 * margin + (hasDirectFact ? 0.22 : 0) + Math.min(0.12, bulletCount * 0.04)
  );
  const confidenceProxy = abstained
    ? Math.min(0.20, rawScoreNorm * 0.22)
    : typeof brief?.confidence === "number"
    ? brief.confidence
    : fallbackProxy;

  const citedSet = new Set<number>();
  if (brief) {
    if (brief.directFact?.page) citedSet.add(brief.directFact.page);
    if (brief.claimVerdict?.page) citedSet.add(brief.claimVerdict.page);
    for (const b of brief.bullets) citedSet.add(b.page);
    for (const tb of brief.tables ?? []) citedSet.add(tb.page);
    for (const hop of brief.reasoningChain?.hops ?? []) citedSet.add(hop.page);
  }
  if (citedSet.size === 0 && extractive) {
    for (const c of extractive.citations) citedSet.add(c.page);
  }

  const answerText = brief
    ? [
        brief.headline,
        brief.directFact ? `${brief.directFact.label}: ${brief.directFact.value}` : "",
        ...brief.bullets.map((b) => b.sentence),
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  return {
    brief,
    extractive,
    topPages,
    abstained,
    confidenceProxy,
    citedPages: Array.from(citedSet),
    answerText,
  };
}
