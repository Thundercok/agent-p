import { C as require_react, S as createLucideIcon, _ as ChevronRight, a as hybridSearchPages, b as BookmarkPlus, c as Trash, f as MessageSquare, h as FileText, i as foldVietnamese, m as Languages, o as verifyAnswerAgainstEvidence, p as LoaderCircle, r as require_jsx_runtime, s as X, t as __vitePreload, u as Search, x as BookOpen } from "./index-Oy67hPHa.js";
import { t as ArrowUpRight } from "./arrow-up-right-BApzscTZ.js";
// node_modules/lucide-react/dist/esm/icons/chevron-left.mjs
var __iconData$2 = {
	name: "chevron-left",
	size: 24,
	node: [["path", {
		d: "m15 18-6-6 6-6",
		key: "1wnfg3"
	}]]
};
__iconData$2.node;
var ChevronLeft = createLucideIcon(__iconData$2);
// node_modules/lucide-react/dist/esm/icons/send.mjs
var __iconData$1 = {
	name: "send",
	size: 24,
	node: [["path", {
		d: "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",
		key: "1ffxy3"
	}], ["path", {
		d: "m21.854 2.147-10.94 10.939",
		key: "12cjpa"
	}]]
};
__iconData$1.node;
var Send = createLucideIcon(__iconData$1);
// node_modules/lucide-react/dist/esm/icons/upload.mjs
var __iconData = {
	name: "upload",
	size: 24,
	node: [
		["path", {
			d: "M12 3v12",
			key: "1x0j5s"
		}],
		["path", {
			d: "m17 8-5-5-5 5",
			key: "7q97r8"
		}],
		["path", {
			d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
			key: "ih7n3h"
		}]
	]
};
__iconData.node;
var Upload = createLucideIcon(__iconData);
// src/engine/qaBridge.ts
var import_react = require_react();
function normalizeQaSource(raw) {
	if (!raw) return "gemini";
	const normalized = raw.trim().toLowerCase();
	return normalized === "local" || normalized === "local-slm" || normalized === "ollama" || normalized === "mlx" || normalized === "rat-local" ? "local" : "gemini";
}
function formatQaSourceLabel(source) {
	return source === "local" ? "local model" : "gemini";
}
async function requestDocumentAnswer(input, fetchImpl = globalThis.fetch) {
	const resp = await fetchImpl("/api/ask", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			query: input.query,
			passages: input.passages
		})
	});
	const data = await resp.json();
	if (!resp.ok) throw new Error(data.error || `Lỗi máy chủ (${resp.status})`);
	const source = normalizeQaSource(data.source ?? data.engine);
	const bullets = Array.isArray(data.bullets) ? data.bullets : [];
	const primarySourceIndex = typeof data.primarySourceIndex === "number" && data.primarySourceIndex >= 0 && data.primarySourceIndex < input.passages.length ? data.primarySourceIndex : 0;
	return {
		found: data.found !== false,
		title: typeof data.title === "string" ? data.title : void 0,
		bullets,
		primarySourceIndex,
		sectionLabel: typeof data.sectionLabel === "string" ? data.sectionLabel : void 0,
		source,
		engine: typeof data.engine === "string" ? data.engine : source,
		model: typeof data.model === "string" ? data.model : void 0
	};
}
// src/engine/pdfParser.ts
function splitTextIntoPages(text, charsPerPage = 1600) {
	const normalized = text.replace(/\r\n/g, "\n").trim();
	if (!normalized) return [{
		pageNumber: 1,
		heading: "Trang 1",
		text: "(Tệp trống)"
	}];
	const mdSections = normalized.split(/\n(?=#{1,2}\s+)/);
	if (mdSections.length > 1) return mdSections.map((section, idx) => {
		const lines = section.trim().split("\n");
		const headingLine = lines[0]?.startsWith("#") ? lines[0].replace(/^#+\s*/, "").trim() : void 0;
		const body = headingLine ? lines.slice(1).join("\n").trim() : section.trim();
		return {
			pageNumber: idx + 1,
			heading: headingLine ?? `Phần ${idx + 1}`,
			text: body || section.trim()
		};
	}).filter((p) => p.text.length > 0);
	const paragraphs = normalized.split(/\n{2,}/);
	const pages = [];
	let buffer = "";
	let pageNumber = 1;
	for (const para of paragraphs) if (buffer.length + para.length > charsPerPage && buffer.length > 0) {
		pages.push({
			pageNumber,
			heading: `Trang ${pageNumber}`,
			text: buffer.trim()
		});
		pageNumber += 1;
		buffer = para;
	} else buffer = buffer ? `${buffer}\n\n${para}` : para;
	if (buffer.trim()) pages.push({
		pageNumber,
		heading: `Trang ${pageNumber}`,
		text: buffer.trim()
	});
	return pages;
}
async function parsePdfFile(file) {
	const pdfjs = await __vitePreload(() => import("./pdf-Da2hRdzu.js"), []);
	pdfjs.GlobalWorkerOptions.workerSrc = new URL("/assets/pdf.worker.min-CIqJB0yW.mjs", "" + import.meta.url).toString();
	const arrayBuffer = await file.arrayBuffer();
	const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
	const pages = [];
	const maxPages = Math.min(pdf.numPages, 60);
	for (let p = 1; p <= maxPages; p += 1) {
		const text = (await (await pdf.getPage(p)).getTextContent()).items.map((item) => "str" in item ? item.str : "").filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
		const firstLine = text.split(/[.!?]/)[0]?.slice(0, 68).trim();
		pages.push({
			pageNumber: p,
			heading: firstLine ? `${firstLine}${firstLine.length >= 68 ? "…" : ""}` : `Trang ${p}`,
			text: text || "(Trang PDF dạng ảnh — chưa có lớp chữ)"
		});
	}
	return pages.length > 0 ? pages : [{
		pageNumber: 1,
		heading: "Trang 1",
		text: "(Không đọc được nội dung PDF)"
	}];
}
async function parseUploadedFile(file) {
	const ext = file.name.split(".").pop()?.toLowerCase() ?? "txt";
	let kind = "txt";
	let pages;
	if (ext === "pdf" || file.type === "application/pdf") {
		kind = "pdf";
		pages = await parsePdfFile(file);
	} else {
		if (ext === "md" || ext === "markdown") kind = "md";
		else if (ext === "json") kind = "json";
		else kind = "txt";
		pages = splitTextIntoPages(await file.text());
	}
	const today = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
	return {
		id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
		name: file.name,
		kind,
		sizeBytes: file.size,
		addedAt: today,
		category: kind === "pdf" ? "Tài liệu PDF" : kind === "md" ? "Ghi chú MD" : "Tệp văn bản",
		pages
	};
}
// src/components/PageReaderPane.tsx
var import_jsx_runtime = require_jsx_runtime();
function renderHighlightedText(text, terms) {
	const cleanTerms = Array.from(new Set(terms.flatMap((t) => t.split(/\s+/)).map((t) => foldVietnamese(t.trim())).filter((t) => t.length >= 3)));
	if (cleanTerms.length === 0) return text;
	return text.split(/(\s+)/).map((token, idx) => {
		const folded = foldVietnamese(token);
		if (!cleanTerms.some((term) => folded.includes(term))) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: token }, idx);
		return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("mark", {
			className: "rounded-xs bg-[var(--accent-subtle)] px-0.5 text-[var(--ink)] ring-1 ring-[var(--accent)]/35",
			children: token
		}, idx);
	});
}
function PageReaderPane({ document: doc, pageNumber, highlightTerms, onChangePage, onClose, onAskAboutPage, onTranslatePage, onSaveExcerpt }) {
	const pageIdx = Math.max(0, doc.pages.findIndex((p) => p.pageNumber === pageNumber));
	const currentPage = doc.pages[pageIdx] ?? doc.pages[0];
	const prevPage = pageIdx > 0 ? doc.pages[pageIdx - 1] : null;
	const nextPage = pageIdx < doc.pages.length - 1 ? doc.pages[pageIdx + 1] : null;
	if (!currentPage) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "fixed inset-0 z-50 flex justify-end p-3 sm:p-5",
		role: "dialog",
		"aria-modal": "true",
		"aria-label": "Document page reader",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
			type: "button",
			"aria-label": "Close page reader",
			onClick: onClose,
			className: "fixed inset-0 bg-[rgba(34,27,20,0.28)] backdrop-blur-[2px]"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("aside", {
			"data-testid": "page-reader-pane",
			className: "rat-sheet workspace-fade-in relative z-10 flex h-full w-full max-w-[460px] flex-col overflow-hidden",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "min-w-0",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
							className: "truncate font-hand text-[22px] text-[var(--ink)]",
							children: doc.name
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "mt-0.5 flex items-center gap-1.5 font-mono-tabular text-[11.5px] text-[var(--muted)]",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: ["Page ", currentPage.pageNumber] }),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									"aria-hidden": "true",
									children: "·"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
									pageIdx + 1,
									" / ",
									doc.pages.length,
									" indexed"
								] })
							]
						})]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: onClose,
						"aria-label": "Close page reader",
						className: "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] cursor-pointer",
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(X, { className: "h-4 w-4" })
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-sidebar)] px-4 py-2",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							disabled: !prevPage,
							onClick: () => prevPage && onChangePage(prevPage.pageNumber),
							className: "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChevronLeft, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Prev" })]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							className: "flex max-w-[260px] items-center gap-1 overflow-x-auto",
							children: doc.pages.slice(0, 12).map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: () => onChangePage(p.pageNumber),
								"aria-label": `Jump to page ${p.pageNumber}`,
								className: `h-6 min-w-6 shrink-0 rounded-md px-1.5 font-mono-tabular text-[11px] transition-colors cursor-pointer ${p.pageNumber === currentPage.pageNumber ? "bg-[var(--accent)] font-medium text-[var(--accent-fg)]" : "text-[var(--muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)]"}`,
								children: p.pageNumber
							}, p.pageNumber))
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							disabled: !nextPage,
							onClick: () => nextPage && onChangePage(nextPage.pageNumber),
							className: "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Next" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChevronRight, { className: "h-3.5 w-3.5" })]
						})
					]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "min-h-0 flex-1 overflow-y-auto px-5 py-4",
					children: [currentPage.heading && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", {
						className: "mb-3 text-[14px] font-semibold text-[var(--ink)]",
						children: currentPage.heading
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "whitespace-pre-wrap text-[13.5px] leading-[1.7] text-[var(--ink-secondary)]",
						children: renderHighlightedText(currentPage.text, highlightTerms)
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/70 px-4 py-3 text-[12px]",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => onAskAboutPage(doc, currentPage.pageNumber),
							className: "rat-hand-btn rat-hand-btn-primary px-3 py-1 font-hand text-[15px]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(MessageSquare, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Ask about page" })]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => onTranslatePage(currentPage.text, doc.name, currentPage.pageNumber),
							className: "rat-hand-btn px-3 py-1 font-hand text-[15px]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Languages, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Translate" })]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => onSaveExcerpt(doc.name, currentPage.pageNumber, currentPage.heading || `${doc.name} · p.${currentPage.pageNumber}`, currentPage.text),
							className: "rat-hand-btn px-3 py-1 font-hand text-[15px]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(BookmarkPlus, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Save excerpt" })]
						})
					]
				})
			]
		})]
	});
}
// src/tools/DocumentsToolPanel.tsx
var STORAGE_DOCS_KEY = "rat_desk_custom_docs_v1";
function loadDocs() {
	try {
		const raw = window.localStorage.getItem(STORAGE_DOCS_KEY);
		return raw ? JSON.parse(raw) : [];
	} catch {
		return [];
	}
}
function DocumentsToolPanel({ initialQuery = "", host, onDocCountChange }) {
	const [documents, setDocuments] = (0, import_react.useState)(loadDocs);
	const [uploading, setUploading] = (0, import_react.useState)(false);
	const [uploadError, setUploadError] = (0, import_react.useState)(null);
	const [searchQuery, setSearchQuery] = (0, import_react.useState)(initialQuery);
	const [qaQuery, setQaQuery] = (0, import_react.useState)("");
	const [qaLoading, setQaLoading] = (0, import_react.useState)(false);
	const [qaResult, setQaResult] = (0, import_react.useState)(null);
	const [qaError, setQaError] = (0, import_react.useState)(null);
	const [pageReader, setPageReader] = (0, import_react.useState)(null);
	const fileInputRef = (0, import_react.useRef)(null);
	(0, import_react.useEffect)(() => {
		try {
			window.localStorage.setItem(STORAGE_DOCS_KEY, JSON.stringify(documents));
		} catch {}
		onDocCountChange?.(documents.length);
	}, [documents, onDocCountChange]);
	(0, import_react.useEffect)(() => {
		if (initialQuery) setSearchQuery(initialQuery);
	}, [initialQuery]);
	async function handleUploadFiles(files) {
		setUploading(true);
		setUploadError(null);
		const added = [];
		const errors = [];
		for (const file of Array.from(files)) try {
			const parsed = await parseUploadedFile(file);
			added.push(parsed);
		} catch (err) {
			errors.push(`${file.name}: ${err instanceof Error ? err.message : "parse failed"}`);
		}
		if (added.length > 0) {
			setDocuments((prev) => [...added, ...prev]);
			host.notify(`Indexed ${added.length} document${added.length === 1 ? "" : "s"}.`);
		}
		if (errors.length > 0) setUploadError(errors.join(" · "));
		setUploading(false);
	}
	function handleDeleteDoc(id) {
		setDocuments((prev) => prev.filter((d) => d.id !== id));
		if (pageReader?.docId === id) setPageReader(null);
	}
	const hits = searchQuery.trim() ? hybridSearchPages(documents, searchQuery.trim(), { limit: 6 }) : [];
	async function handleAskDocs(e) {
		e.preventDefault();
		const q = qaQuery.trim();
		if (!q || documents.length === 0 || qaLoading) return;
		setQaLoading(true);
		setQaError(null);
		try {
			const passages = hybridSearchPages(documents, q, { limit: 5 });
			if (passages.length === 0) {
				setQaResult({
					answer: "No relevant passages found in indexed documents for that question.",
					sourceLabel: "local index",
					citations: [],
					verified: false
				});
				return;
			}
			const result = await requestDocumentAnswer({
				query: q,
				passages: passages.map((p) => ({
					docId: p.docId,
					docName: p.docName,
					pageNumber: p.pageNumber,
					heading: p.heading,
					text: p.snippet
				}))
			});
			const bulletText = result.bullets.map((b) => b.term ? `• ${b.term}: ${b.detail}` : `• ${b.detail}`).join("\n");
			const answerText = result.found ? [result.title, bulletText].filter(Boolean).join("\n\n") || "Grounded answer returned." : "Indexed passages did not contain enough evidence to answer directly.";
			const verified = verifyAnswerAgainstEvidence(answerText, passages.map((p) => p.snippet));
			const baseSource = formatQaSourceLabel(result.source);
			const sourceLabel = result.model ? `${baseSource} · ${result.model}` : baseSource;
			setQaResult({
				answer: answerText,
				sourceLabel,
				citations: passages.slice(0, 3).map((p) => ({
					docId: p.docId,
					docName: p.docName,
					pageNumber: p.pageNumber,
					section: p.heading || `Page ${p.pageNumber}`,
					excerpt: p.snippet
				})),
				verified: verified.passed
			});
		} catch (err) {
			setQaError(err instanceof Error ? err.message : "Document Q&A failed.");
		} finally {
			setQaLoading(false);
		}
	}
	const activeReaderDoc = pageReader ? documents.find((d) => d.id === pageReader.docId) ?? null : null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col overflow-y-auto p-4 space-y-4",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-[13px] font-medium text-[var(--ink)]",
					children: "Local Document Library"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
					className: "font-mono-tabular text-[11.5px] text-[var(--muted)]",
					children: [documents.length, " indexed · PDF, MD, TXT, JSON"]
				})] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
					ref: fileInputRef,
					type: "file",
					multiple: true,
					accept: ".pdf,.md,.txt,.json,.csv",
					className: "hidden",
					onChange: (e) => {
						if (e.target.files && e.target.files.length > 0) {
							handleUploadFiles(e.target.files);
							e.target.value = "";
						}
					}
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					disabled: uploading,
					onClick: () => fileInputRef.current?.click(),
					className: "inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap",
					children: [uploading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LoaderCircle, { className: "h-3.5 w-3.5 animate-spin" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Upload, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Add files" })]
				})] })]
			}),
			uploadError && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-subtle)] px-3 py-2 text-[12px] text-[var(--danger)]",
				children: uploadError
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "space-y-2",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "relative",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Search, { className: "pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						type: "search",
						value: searchQuery,
						onChange: (e) => setSearchQuery(e.target.value),
						placeholder: "Search indexed pages…",
						"aria-label": "Search documents",
						className: "w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-[12.5px] text-[var(--ink)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--accent)]"
					})]
				}), searchQuery.trim() && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "space-y-1.5",
					children: hits.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-[12px] text-[var(--muted)]",
						children: "No matching passages found."
					}) : hits.map((hit) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-2.5 text-[12px]",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "mb-1 flex items-center justify-between gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "truncate font-medium text-[var(--ink)]",
								children: [
									hit.docName,
									" · p.",
									hit.pageNumber
								]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "flex shrink-0 items-center gap-1.5",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => setPageReader({
										docId: hit.docId,
										pageNumber: hit.pageNumber,
										highlightTerms: searchQuery.trim().split(/\s+/)
									}),
									className: "text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer",
									children: "Read"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
									type: "button",
									onClick: () => {
										host.sendToThread(`Using this excerpt from ${hit.docName} (p.${hit.pageNumber}):\n\n> ${hit.snippet}\n\n`);
										host.closeTool();
									},
									className: "inline-flex items-center gap-0.5 text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "To thread" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowUpRight, { className: "h-3 w-3" })]
								})]
							})]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "line-clamp-2 text-[var(--ink-secondary)]",
							children: hit.snippet
						})]
					}, `${hit.docId}-${hit.pageNumber}`))
				})]
			}),
			documents.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				onSubmit: handleAskDocs,
				className: "space-y-2 border-t border-[var(--hairline)] pt-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							type: "text",
							value: qaQuery,
							onChange: (e) => setQaQuery(e.target.value),
							placeholder: "Ask a grounded question across indexed docs…",
							className: "min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] text-[var(--ink)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--accent)]"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "submit",
							disabled: !qaQuery.trim() || qaLoading,
							className: "inline-flex items-center gap-1 rounded-lg border border-[var(--border-ink)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] transition-colors hover:border-[var(--accent)] disabled:opacity-45 cursor-pointer",
							children: [qaLoading ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LoaderCircle, { className: "h-3.5 w-3.5 animate-spin" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Send, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Ask" })]
						})]
					}),
					qaError && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-[12px] text-[var(--danger)]",
						children: qaError
					}),
					qaResult && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-3 text-[12.5px]",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex items-center justify-between gap-2 font-mono-tabular text-[11px] text-[var(--muted)]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
								qaResult.sourceLabel,
								" · ",
								qaResult.verified ? "verified" : "unverified"
							] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: () => {
									host.sendToThread(`Follow up on document answer:\n\n${qaResult.answer}`);
									host.closeTool();
								},
								className: "text-[var(--accent)] hover:underline cursor-pointer",
								children: "Send to thread"
							})]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "whitespace-pre-wrap leading-relaxed text-[var(--ink)]",
							children: qaResult.answer
						})]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "space-y-1.5 border-t border-[var(--hairline)] pt-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-[11.5px] font-medium text-[var(--muted)]",
					children: "Indexed files"
				}), documents.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "rounded-lg border border-dashed border-[var(--border)] px-4 py-8 text-center",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(BookOpen, { className: "mx-auto mb-2 h-5 w-5 text-[var(--muted)]" }),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "text-[13px] text-[var(--ink)]",
							children: "No documents indexed yet"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "mt-1 text-[12px] text-[var(--muted)]",
							children: "Add PDF, Markdown, or text files to search pages and pull excerpts into any agent thread."
						})
					]
				}) : documents.map((doc) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px]",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
						type: "button",
						onClick: () => setPageReader({
							docId: doc.id,
							pageNumber: 1,
							highlightTerms: []
						}),
						className: "flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)(FileText, { className: "h-3.5 w-3.5 shrink-0 text-[var(--accent)]" }),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
								className: "truncate font-medium text-[var(--ink)]",
								children: doc.name
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "shrink-0 font-mono-tabular text-[11px] text-[var(--muted)]",
								children: [
									"· ",
									doc.pages.length,
									"p"
								]
							})
						]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: () => handleDeleteDoc(doc.id),
						"aria-label": `Delete ${doc.name}`,
						className: "rounded p-1 text-[var(--muted)] hover:text-[var(--danger)] cursor-pointer",
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Trash, { className: "h-3.5 w-3.5" })
					})]
				}, doc.id))]
			}),
			pageReader && activeReaderDoc && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PageReaderPane, {
				document: activeReaderDoc,
				pageNumber: pageReader.pageNumber,
				highlightTerms: pageReader.highlightTerms,
				onClose: () => setPageReader(null),
				onChangePage: (page) => setPageReader((prev) => prev ? {
					...prev,
					pageNumber: page
				} : null),
				onAskAboutPage: (doc, pNum) => {
					setQaQuery(`Summarize key points on page ${pNum} of ${doc.name}`);
					setPageReader(null);
				},
				onTranslatePage: (text) => {
					setPageReader(null);
					host.openTool("translate", text.slice(0, 2e3));
				},
				onSaveExcerpt: (docName, pNum, heading, text) => {
					const title = heading ? `${docName} p.${pNum} — ${heading}` : `${docName} p.${pNum}`;
					host.saveQuickNote(title, text, ["Documents"]);
					host.notify("Saved excerpt to Notes.");
				}
			})
		]
	});
}
export { DocumentsToolPanel };
