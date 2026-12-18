import { foldText } from "./documentCorpus";

/**
 * Bidirectional EN <-> VI Academic & Technical Cross-Lingual Concept Bridge (Zero-Download).
 *
 * Bridges general academic, computer science, machine learning, mathematics, database,
 * networking, and legal/policy terminology in both directions so:
 *  - Vietnamese queries on English PDFs map cleanly to English search terms AND feed
 *    an English-bridged query into potion-base-2M MaxSim.
 *  - English queries on Vietnamese PDFs map cleanly to folded Vietnamese multi-word concepts.
 */

interface BilingualConcept {
  /** Folded Vietnamese phrases / expressions (diacritics stripped, lowercase). */
  vi: string[];
  /** English terms / phrases (lowercase). */
  en: string[];
}

const BILINGUAL_CONCEPTS: BilingualConcept[] = [
  // General academic & document structure
  { vi: ["dinh nghia", "khai niem"], en: ["definition", "define", "defined", "concept"] },
  { vi: ["chung minh", "phep chung minh"], en: ["proof", "prove", "theorem", "lemma"] },
  { vi: ["dinh ly", "bo de", "he qua"], en: ["theorem", "lemma", "corollary", "proposition"] },
  { vi: ["ket luan", "tong ket"], en: ["conclusion", "summary", "concluding"] },
  { vi: ["han che", "nhuoc diem"], en: ["limitation", "limitations", "drawback", "weakness"] },
  { vi: ["uu diem", "loi ich"], en: ["advantage", "advantages", "benefit", "benefits"] },
  { vi: ["so sanh", "khac nhau", "khac biet"], en: ["compare", "comparison", "difference", "versus", "contrast"] },
  { vi: ["thi nghiem", "thuc nghiem", "danh gia"], en: ["experiment", "experiments", "evaluation", "empirical"] },
  { vi: ["vi du", "minh hoa"], en: ["example", "illustration", "walkthrough"] },
  { vi: ["cong thuc", "phuong trinh"], en: ["formula", "equation", "expression"] },
  { vi: ["do chinh xac"], en: ["accuracy", "precision", "exact"] },
  { vi: ["hieu nang", "hieu suat", "toc do"], en: ["performance", "efficiency", "latency", "speed", "throughput"] },
  { vi: ["do tre", "thoi gian tre"], en: ["latency", "delay", "inference", "overhead"] },
  { vi: ["bo nho", "dung luong bo nho"], en: ["memory", "storage", "footprint", "ram"] },
  { vi: ["chi phi", "tai nguyen"], en: ["cost", "compute", "flops", "overhead", "resource"] },
  { vi: ["kien truc", "mo hinh"], en: ["architecture", "model", "structure", "design"] },
  { vi: ["phuong phap", "ky thuat"], en: ["method", "approach", "technique"] },
  { vi: ["du lieu", "tap du lieu"], en: ["data", "dataset", "corpus", "benchmark"] },
  { vi: ["tin chi"], en: ["credit", "credits", "transfer", "semester"] },
  { vi: ["chuyen doi"], en: ["transfer", "conversion", "equivalence"] },
  { vi: ["tot nghiep"], en: ["graduation", "degree", "capstone"] },

  // Machine learning, deep learning & NLP
  { vi: ["hoc may"], en: ["machine learning", "ml"] },
  { vi: ["hoc sau"], en: ["deep learning", "neural network"] },
  { vi: ["hoc co giam sat", "giam sat"], en: ["supervised", "supervised learning", "labeled", "labels"] },
  { vi: ["hoc khong giam sat", "khong giam sat"], en: ["unsupervised", "unsupervised learning", "clustering", "unlabeled"] },
  { vi: ["hoc tang cuong", "tang cuong"], en: ["reinforcement", "reinforcement learning", "reward", "agent", "policy"] },
  { vi: ["hoc ban giam sat"], en: ["semi-supervised", "semi supervised"] },
  { vi: ["mang no ron", "mang than kinh", "no ron"], en: ["neural", "network", "neural network", "perceptron"] },
  { vi: ["phan lop", "phan loai"], en: ["classification", "classifier", "categorization"] },
  { vi: ["hoi quy", "hoi quy tuyen tinh", "hoi quy logistic"], en: ["regression", "linear regression", "logistic regression"] },
  { vi: ["phan cum", "gom cum"], en: ["clustering", "cluster", "k-means"] },
  { vi: ["qua khop", "hoc vet"], en: ["overfitting", "overfit", "regularization", "generalization"] },
  { vi: ["duoi khop", "chua khop"], en: ["underfitting", "underfit", "bias"] },
  { vi: ["chinh quy hoa", "dieu chuan"], en: ["regularization", "dropout", "weight decay", "l2"] },
  { vi: ["ham mat mat", "mat mat"], en: ["loss", "loss function", "objective", "error"] },
  { vi: ["huan luyen", "dao tao", "huan luyen truoc"], en: ["training", "train", "pre-training", "pretraining"] },
  { vi: ["tinh chinh", "vi chinh"], en: ["fine-tuning", "finetuning", "adaptation", "adapt"] },
  { vi: ["tham so", "sieu tham so", "trong so"], en: ["parameter", "parameters", "hyperparameter", "weights", "trainable"] },
  { vi: ["co che chu y", "tu chu y", "chu y da dau", "chu y"], en: ["attention", "self-attention", "multi-head", "query", "key", "value"] },
  { vi: ["ma hoa", "bo ma hoa"], en: ["encoder", "encoding", "positional"] },
  { vi: ["giai ma", "bo giai ma"], en: ["decoder", "decoding", "autoregressive"] },
  { vi: ["ma hoa vi tri", "vi tri tu"], en: ["positional", "positional encoding", "position", "sinusoidal"] },
  { vi: ["dich may", "dich thuat"], en: ["translation", "machine translation", "bleu", "wmt"] },
  { vi: ["hang thap", "ma tran hang thap", "bac thap"], en: ["low-rank", "rank", "lora", "intrinsic", "decomposition", "matrices"] },
  { vi: ["truy xuat", "truy hoi", "tang cuong truy xuat"], en: ["retrieval", "retriever", "retrieval-augmented", "rag", "dense", "dpr", "index"] },
  { vi: ["sinh van ban", "bo sinh", "tao sinh"], en: ["generation", "generator", "seq2seq", "bart"] },
  { vi: ["ao giac", "bia dat"], en: ["hallucination", "hallucinations", "factual", "grounded"] },
  { vi: ["che dau", "mat na", "tu bi che"], en: ["masked", "masking", "mlm", "mask"] },
  { vi: ["hai chieu", "song huong"], en: ["bidirectional", "left-to-right", "context"] },
  { vi: ["du doan cau tiep theo"], en: ["next sentence prediction", "nsp"] },
  { vi: ["tach tu", "phan doan tu", "phan tach tu"], en: ["word segmentation", "tokenization", "bpe", "subword", "rdrsegmenter"] },
  { vi: ["nhung tu", "vector tu", "bieu dien tu"], en: ["embedding", "embeddings", "representation", "vector"] },
  { vi: ["hoi tu", "toc do hoi tu"], en: ["convergence", "converge", "converges", "rate"] },
  { vi: ["toi uu hoa", "toi uu", "bo toi uu"], en: ["optimization", "optimizer", "adam", "sgd", "learning rate", "warmup"] },
  { vi: ["giam dao ham", "ha gradient", "dao ham nguoc", "lan truyen nguoc"], en: ["gradient descent", "backpropagation", "gradient", "sgd"] },
  { vi: ["cay quyet dinh", "rung ngau nhien"], en: ["decision tree", "random forest", "ensemble"] },
  { vi: ["may vector ho tro"], en: ["support vector machine", "svm", "kernel", "margin"] },
  { vi: ["kiem thu", "tap kiem thu", "tap xac thuc"], en: ["test", "validation", "cross-validation", "benchmark"] },
  { vi: ["dac trung", "trich xuat dac trung"], en: ["feature", "features", "representation", "dimensionality"] },

  // Mathematics, calculus & convex optimization
  { vi: ["dao ham", "dao ham rieng", "vi phan"], en: ["derivative", "partial derivative", "differentiation", "gradient", "jacobian"] },
  { vi: ["tich phan", "nguyen ham"], en: ["integral", "integration", "antiderivative"] },
  { vi: ["quy tac chuoi", "dao ham ham hop"], en: ["chain rule", "composite", "jacobian"] },
  { vi: ["ma tran", "ma tran chuyen vi", "ma tran nghich dao"], en: ["matrix", "matrices", "transpose", "inverse", "jacobian", "hessian"] },
  { vi: ["ham loi", "toi uu loi", "tap loi", "loi manh"], en: ["convex", "convexity", "strongly convex", "smooth", "lipschitz"] },
  { vi: ["bat dang thuc", "chan tren", "chan duoi"], en: ["inequality", "bound", "upper bound", "lower bound", "jensen"] },
  { vi: ["xac suat", "phan phoi", "ky vong", "phuong sai"], en: ["probability", "distribution", "expectation", "variance", "random"] },
  { vi: ["tich vo huong", "tich co huong", "chuan"], en: ["dot product", "inner product", "norm", "hadamard"] },
  { vi: ["tri rieng", "vector rieng", "gia tri ky di"], en: ["eigenvalue", "eigenvector", "singular value", "svd"] },
  { vi: ["khoang cach", "ham muc tieu", "buoc nhay"], en: ["distance", "objective", "step size", "mirror descent", "projection"] },

  // Algorithms, data structures & OS
  { vi: ["thuat toan", "giai thuat"], en: ["algorithm", "algorithms", "procedure", "pseudocode"] },
  { vi: ["do phuc tap", "thoi gian chay", "phuc tap thoi gian", "phuc tap khong gian"], en: ["complexity", "time complexity", "space complexity", "big-o", "asymptotic", "runtime"] },
  { vi: ["sap xep", "thuat toan sap xep"], en: ["sorting", "sort", "quicksort", "mergesort", "heapsort", "bubblesort"] },
  { vi: ["tim kiem", "tim kiem nhi phan", "tim kiem tuan tu"], en: ["search", "searching", "binary search", "linear search"] },
  { vi: ["de quy"], en: ["recursion", "recursive", "base case"] },
  { vi: ["chia de tri"], en: ["divide and conquer", "divide", "conquer"] },
  { vi: ["quy hoach dong"], en: ["dynamic programming", "memoization", "subproblem", "optimal substructure"] },
  { vi: ["tham lam", "thuat toan tham lam"], en: ["greedy", "greedy algorithm", "locally optimal"] },
  { vi: ["do thi", "dinh", "canh", "duong di ngan nhat"], en: ["graph", "vertex", "edge", "shortest path", "dijkstra", "bfs", "dfs"] },
  { vi: ["cay nhi phan", "cay tim kiem", "cau truc du lieu"], en: ["tree", "binary tree", "data structure", "linked list", "stack", "queue", "hash"] },
  { vi: ["quay lui", "nhanh can"], en: ["backtracking", "branch and bound"] },
  { vi: ["khoa chet", "be tac"], en: ["deadlock", "coffman", "circular wait", "mutual exclusion"] },
  { vi: ["bo nho ao", "phan trang"], en: ["virtual memory", "paging", "page table", "frame", "tlb", "lru"] },
  { vi: ["lap lich", "dieu phoi"], en: ["scheduling", "scheduler", "cpu", "round robin", "fcfs"] },
  { vi: ["tien trinh", "luong", "dong bo hoa"], en: ["process", "thread", "synchronization", "mutex", "semaphore", "pcb"] },

  // Databases (CSDL)
  { vi: ["co so du lieu", "he quan tri co so du lieu"], en: ["database", "dbms", "rdbms", "data"] },
  { vi: ["co so du lieu quan he", "mo hinh quan he", "bang"], en: ["relational", "relational database", "relation", "table", "tuple", "schema"] },
  { vi: ["khoa chinh"], en: ["primary key", "identifier", "unique"] },
  { vi: ["khoa ngoai"], en: ["foreign key", "referential integrity", "reference"] },
  { vi: ["chuan hoa", "dang chuan"], en: ["normalization", "normal form", "1nf", "2nf", "3nf", "bcnf", "redundancy"] },
  { vi: ["truy van", "ngon ngu truy van"], en: ["query", "sql", "select", "join", "projection"] },
  { vi: ["giao dich", "giao tac", "tinh acid"], en: ["transaction", "acid", "atomicity", "consistency", "isolation", "durability", "concurrency"] },
  { vi: ["chi muc", "danh chi muc"], en: ["index", "indexing", "b-tree", "lookup"] },
  { vi: ["thuc the", "moi quan he", "so do er"], en: ["entity", "relationship", "er diagram", "attribute"] },
  { vi: ["rang buoc", "toan ven du lieu"], en: ["constraint", "integrity", "consistency"] },
  { vi: ["du thua du lieu", "sao luu", "phuc hoi"], en: ["redundancy", "backup", "recovery", "replication"] },
  { vi: ["phi quan he", "co so du lieu do thi", "khoa gia tri"], en: ["nosql", "non-relational", "document", "key-value"] },

  // Networking, HTTP & Technical Specs
  { vi: ["giao thuc", "may khach", "may chu"], en: ["protocol", "client", "server", "http", "uri"] },
  { vi: ["ma trang thai", "trang thai"], en: ["status code", "status", "200", "301", "304", "404", "500"] },
  { vi: ["bo nho dem", "luu dem", "cache"], en: ["cache", "caching", "etag", "conditional", "freshness", "304"] },
  { vi: ["phuong thuc", "yeu cau", "phan hoi", "tieu de"], en: ["method", "request", "response", "header", "get", "post", "put", "delete"] },
  { vi: ["xac thuc", "uy quyen", "bao mat"], en: ["authentication", "authorization", "security", "credentials", "401", "403"] },
  { vi: ["chuyen huong", "tuong duong", "bat bien", "an toan"], en: ["redirect", "redirection", "idempotent", "safe", "methods"] },
  { vi: ["thuong luong noi dung", "pham vi", "phan doan"], en: ["content negotiation", "range", "partial", "accept", "206"] },

  // Legal, policy & human rights (UDHR etc.)
  { vi: ["nhan quyen", "quyen con nguoi", "tuyen ngon"], en: ["human rights", "universal declaration", "rights", "dignity", "udhr"] },
  { vi: ["tu do", "tu do ngon luan", "tu do bieu dat", "tu do tin nguong"], en: ["freedom", "liberty", "expression", "opinion", "speech", "religion", "thought"] },
  { vi: ["binh dang", "khong phan biet doi xu", "phan biet"], en: ["equality", "equal", "discrimination", "distinction", "born free"] },
  { vi: ["dieu khoan", "dieu", "luat phap", "phap luat"], en: ["article", "law", "legal", "tribunal", "justice", "fair trial"] },
  { vi: ["quyen rieng tu", "ti nan", "quoc tich"], en: ["privacy", "asylum", "nationality", "persecution"] },
  { vi: ["giao duc", "lao dong", "viec lam", "so huu", "tai san"], en: ["education", "work", "employment", "property", "social security"] },
  { vi: ["no le", "tra tan", "bat giam"], en: ["slavery", "torture", "detention", "arrest", "cruel"] },
];

const VI_CHAR_RE =
  /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

const VI_FUNCTION_WORD_RE =
  /\b(?:la\s+gi|nhu\s+the\s+nao|tai\s+sao|o\s+dau|bao\s+nhieu|cua|trong|nhung|dinh\s+nghia|so\s+sanh|co\s+che|thuat\s+toan|co\s+so\s+du\s+lieu|hoc\s+may|dao\s+ham|khoa\s+chinh|khoa\s+ngoai|chuan\s+hoa|giao\s+thuc|nhan\s+quyen)\b/i;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPhraseRegex(phrase: string): RegExp {
  const parts = phrase.trim().split(/\s+/).map(escapeRe);
  return new RegExp(`(?:^|[^a-z0-9])${parts.join("[\\s\\-]+")}(?:$|[^a-z0-9])`, "i");
}

// Precompile bidirectional matchers once at module load (<0.3ms)
const COMPILED_CONCEPTS = BILINGUAL_CONCEPTS.map((c) => ({
  vi: c.vi,
  en: c.en,
  viRes: c.vi.map(buildPhraseRegex),
  enRes: c.en.map(buildPhraseRegex),
}));

/** True when a query appears to be written in Vietnamese (accented or unaccented). */
export function queryLooksVietnamese(query: string): boolean {
  if (VI_CHAR_RE.test(query.normalize("NFC"))) return true;
  return VI_FUNCTION_WORD_RE.test(foldText(query));
}

export interface CrossLingualExpansion {
  /** Expanded target-language tokens ready for BM25/lexical retrieval. */
  terms: string[];
  /** Multi-word phrases in target language (useful for proximity/phrase bonus). */
  phrases: string[];
  /** English-bridged query string for feeding into potion-base-2M when searching an EN doc with a VI query. */
  englishBridgedQuery: string;
  /** True when query language differs from document language (VI->EN or EN->VI). */
  isCrossLingual: boolean;
}

/**
 * Expands a query across English <-> Vietnamese boundaries based on document language.
 * - On an English document with a Vietnamese query: bridges VI concepts -> EN terms & builds `englishBridgedQuery`.
 * - On a Vietnamese document with an English query: bridges EN concepts -> folded VI terms & phrases.
 * - On same-language queries: returns empty expansion (zero noise added to monolingual search).
 */
export function expandCrossLingualQuery(
  rawQuery: string,
  docIsVietnamese: boolean
): CrossLingualExpansion {
  const folded = foldText(rawQuery.trim());
  if (!folded) {
    return { terms: [], phrases: [], englishBridgedQuery: "", isCrossLingual: false };
  }

  const qIsVi = queryLooksVietnamese(rawQuery);
  const terms: string[] = [];
  const phrases: string[] = [];
  const seenTerms = new Set<string>();
  const seenPhrases = new Set<string>();

  const pushPhrase = (p: string) => {
    const clean = p.trim();
    if (!clean) return;
    if (clean.includes(" ") && !seenPhrases.has(clean)) {
      seenPhrases.add(clean);
      phrases.push(clean);
    }
    for (const w of clean.split(/[^a-z0-9]+/)) {
      if (w.length >= 2 && !seenTerms.has(w)) {
        seenTerms.add(w);
        terms.push(w);
      }
    }
  };

  if (qIsVi && !docIsVietnamese) {
    // Vietnamese query -> English document
    for (const c of COMPILED_CONCEPTS) {
      if (c.viRes.some((re) => re.test(folded))) {
        for (const enPhrase of c.en) pushPhrase(enPhrase);
      }
    }

    // Preserve literal technical acronyms, numbers, and ASCII loanwords (e.g. "LoRA", "BERT", "HTTP", "304", "RAG")
    const asciiKeep: string[] = [];
    for (const rawTok of rawQuery.normalize("NFC").split(/[^\p{L}\p{N}\-/.]+/u)) {
      if (!rawTok || rawTok.length < 2) continue;
      if (VI_CHAR_RE.test(rawTok)) continue;
      const f = foldText(rawTok);
      // Skip common unaccented Vietnamese glue words
      if (
        /^(?:la|gi|cua|trong|cho|voi|va|nhu|the|nao|tai|sao|bao|nhieu|mot|cac|nhung|duoc|khong|de|tu|den|ve|noi|trang|phan|muc|chuong|bang|hinh|hay|hoac|khi|thi|sau|truoc|giua|tren|duoi|ra|vao|co|bi|da|se|dang|rat|nhieu|it|hon|nhat|nao|dau|ai)$/.test(
          f
        )
      ) {
        continue;
      }
      if (/[A-Z0-9]/.test(rawTok) || !seenTerms.has(f)) {
        // Keep proper acronyms, numbers, and any English loanword already present in the Vietnamese query
        if (/[A-Z]/.test(rawTok) || /\d/.test(rawTok)) {
          asciiKeep.push(rawTok);
        }
      }
    }

    const bridgedParts = Array.from(new Set([...asciiKeep, ...terms.slice(0, 14)]));
    const englishBridgedQuery = bridgedParts.join(" ").trim();
    return {
      terms: terms.slice(0, 18),
      phrases: phrases.slice(0, 6),
      englishBridgedQuery,
      isCrossLingual: true,
    };
  }

  if (!qIsVi && docIsVietnamese) {
    // English query -> Vietnamese document
    for (const c of COMPILED_CONCEPTS) {
      if (c.enRes.some((re) => re.test(folded))) {
        for (const viPhrase of c.vi) pushPhrase(viPhrase);
      }
    }
    return {
      terms: terms.slice(0, 20),
      phrases: phrases.slice(0, 8),
      englishBridgedQuery: "",
      isCrossLingual: true,
    };
  }

  // Monolingual query: still allow legacy unaccented VI domain shorthand on English docs if any matched
  if (!docIsVietnamese) {
    for (const c of COMPILED_CONCEPTS) {
      if (c.viRes.some((re) => re.test(folded))) {
        for (const enPhrase of c.en) pushPhrase(enPhrase);
      }
    }
    if (terms.length > 0) {
      return {
        terms: terms.slice(0, 14),
        phrases: phrases.slice(0, 4),
        englishBridgedQuery: terms.slice(0, 12).join(" "),
        isCrossLingual: true,
      };
    }
  }

  return { terms: [], phrases: [], englishBridgedQuery: "", isCrossLingual: false };
}
