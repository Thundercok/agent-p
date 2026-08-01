import { C as require_react, S as createLucideIcon, b as BookmarkPlus, g as Copy, p as LoaderCircle, r as require_jsx_runtime, v as ChevronDown, y as Check } from "./index-Oy67hPHa.js";
import { t as ArrowUpRight } from "./arrow-up-right-BApzscTZ.js";
// node_modules/lucide-react/dist/esm/icons/arrow-left-right.mjs
var __iconData$1 = {
	name: "arrow-left-right",
	size: 24,
	node: [
		["path", {
			d: "M8 3 4 7l4 4",
			key: "9rb6wj"
		}],
		["path", {
			d: "M4 7h16",
			key: "6tx8e3"
		}],
		["path", {
			d: "m16 21 4-4-4-4",
			key: "siv7j2"
		}],
		["path", {
			d: "M20 17H4",
			key: "h6l3hr"
		}]
	]
};
__iconData$1.node;
var ArrowLeftRight = createLucideIcon(__iconData$1);
// node_modules/lucide-react/dist/esm/icons/chevron-up.mjs
var __iconData = {
	name: "chevron-up",
	size: 24,
	node: [["path", {
		d: "m18 15-6-6-6 6",
		key: "153udz"
	}]]
};
__iconData.node;
var ChevronUp = createLucideIcon(__iconData);
// src/engine/translateBridge.ts
var import_react = require_react();
function normalizeTranslationSource(raw) {
	return raw === "local" || raw === "opus-mt" || raw === "argos" ? "local" : "gemini";
}
function formatTranslationSourceLabel(source) {
	return source === "local" ? "local model" : "gemini";
}
async function requestTranslation(input, fetchImpl = globalThis.fetch) {
	const resp = await fetchImpl("/api/translate", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			text: input.text,
			direction: input.direction
		})
	});
	const data = await resp.json();
	if (!resp.ok) throw new Error(data.error || `Lỗi dịch thuật (${resp.status})`);
	const source = normalizeTranslationSource(data.source ?? data.engine);
	return {
		id: `tr-${Date.now()}`,
		direction: data.direction === "vi-en" || data.direction === "en-vi" ? data.direction : input.direction,
		sourceText: input.text,
		translatedText: data.translatedText || "",
		glossary: Array.isArray(data.glossary) ? data.glossary : [],
		source,
		engine: typeof data.engine === "string" ? data.engine : source,
		sourceDocName: input.docName,
		sourcePage: input.page,
		createdAt: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)
	};
}
// src/components/TranslateWorkspace.tsx
var import_jsx_runtime = require_jsx_runtime();
var SAMPLE_SNIPPETS = [{
	label: "Hybrid Search (En → Vi)",
	direction: "en-vi",
	text: "Reciprocal Rank Fusion combines lexical BM25 scores with dense semantic embeddings without requiring score normalization across heterogeneous retrieval pipelines."
}, {
	label: "Technical Spec (Vi → En)",
	direction: "vi-en",
	text: "Mọi tác vụ chạy agent đều được cô lập trong git worktree riêng biệt và kiểm chứng lại các khẳng định trước khi hợp nhất thay đổi."
}];
function TranslateWorkspace({ sourceText, direction, onChangeSource, onChangeDirection, onTranslate, loading, error, activeRecord, history, onSelectHistory, onSaveToNotes }) {
	const [copied, setCopied] = (0, import_react.useState)(false);
	const [savedId, setSavedId] = (0, import_react.useState)(null);
	const [showOriginalDrawer, setShowOriginalDrawer] = (0, import_react.useState)(false);
	const dirLabel = direction === "en-vi" ? "English → Vietnamese" : "Vietnamese → English";
	function handleSwap() {
		onChangeDirection(direction === "en-vi" ? "vi-en" : "en-vi");
		if (activeRecord?.translatedText) onChangeSource(activeRecord.translatedText);
	}
	async function handleSubmit(e) {
		e.preventDefault();
		if (!sourceText.trim() || loading) return;
		await onTranslate(sourceText.trim(), direction);
	}
	function handleCopy() {
		if (!activeRecord?.translatedText) return;
		navigator.clipboard?.writeText(activeRecord.translatedText).catch(() => {});
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1400);
	}
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "space-y-5",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex flex-wrap items-center justify-between gap-2",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "flex flex-wrap items-center gap-1.5",
					children: SAMPLE_SNIPPETS.map((sample) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: () => {
							onChangeDirection(sample.direction);
							onChangeSource(sample.text);
						},
						className: "rat-soft-chip px-3 py-1 text-[12px] text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-ink)] hover:bg-[var(--sticker)] hover:text-[var(--ink)] cursor-pointer",
						children: sample.label
					}, sample.label))
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					onClick: handleSwap,
					"aria-label": "Swap translation direction",
					className: "rat-hand-btn px-3 py-1 text-[12px] font-medium",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowLeftRight, { className: "h-3.5 w-3.5 text-[var(--accent)]" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: dirLabel })]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				onSubmit: handleSubmit,
				className: "space-y-2.5",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "rat-translate-source",
						className: "sr-only",
						children: "Source text to translate"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", {
						id: "rat-translate-source",
						rows: 4,
						value: sourceText,
						onChange: (e) => onChangeSource(e.target.value),
						placeholder: direction === "en-vi" ? "Paste English technical documentation, papers, or excerpts…" : "Enter Vietnamese text to translate into technical English…",
						className: "w-full resize-y rounded-2xl border border-[var(--border-ink)] bg-[var(--sticker)] p-3.5 text-[13.5px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--accent)]"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center justify-between gap-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "font-mono-tabular text-[11.5px] text-[var(--muted)]",
							children: sourceText.trim() ? `${sourceText.trim().split(/\s+/).length} words` : "Empty input"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "submit",
							disabled: loading || !sourceText.trim(),
							className: "rat-hand-btn rat-hand-btn-primary px-4 py-1.5 font-hand text-[15.5px] disabled:opacity-45 disabled:cursor-not-allowed",
							children: [loading && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LoaderCircle, { className: "h-3.5 w-3.5 animate-spin" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: loading ? "Translating…" : "Translate" })]
						})]
					})
				]
			}),
			error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				role: "alert",
				className: "rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-subtle)] px-3.5 py-2.5 text-[12.5px] text-[var(--ink)]",
				children: error
			}),
			activeRecord && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				"aria-label": "Translation output",
				"data-testid": "translation-result-card",
				className: "space-y-3 border-t border-[var(--border)] pt-5",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-wrap items-center justify-between gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex flex-wrap items-center gap-2 font-mono-tabular text-[11.5px] text-[var(--muted)]",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "font-medium text-[var(--ink)]",
									children: activeRecord.direction === "en-vi" ? "EN → VI" : "VI → EN"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									"aria-hidden": "true",
									children: "·"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									"data-testid": "translation-source-pill",
									className: activeRecord.source === "local" ? "text-[var(--ok)]" : "text-[var(--accent)]",
									children: activeRecord.source === "local" ? "local model" : "gemini"
								}),
								activeRecord.sourceDocName && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									"aria-hidden": "true",
									children: "·"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "truncate",
									children: [activeRecord.sourceDocName, activeRecord.sourcePage ? ` (p.${activeRecord.sourcePage})` : ""]
								})] })
							]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex items-center gap-1.5 text-[12px]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								onClick: handleCopy,
								className: "inline-flex items-center gap-1 rounded-full border border-[var(--border-ink)] bg-[var(--sticker)] px-3 py-1 text-[var(--ink-secondary)] transition-colors hover:border-[var(--line)] hover:text-[var(--ink)] cursor-pointer",
								children: [copied ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Check, { className: "h-3.5 w-3.5 text-[var(--ok)]" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Copy, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: copied ? "Copied" : "Copy" })]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								onClick: () => {
									onSaveToNotes(activeRecord);
									setSavedId(activeRecord.id);
								},
								className: "inline-flex items-center gap-1 rounded-full border border-[var(--border-ink)] bg-[var(--sticker)] px-3 py-1 text-[var(--ink-secondary)] transition-colors hover:border-[var(--line)] hover:text-[var(--ink)] cursor-pointer",
								children: [savedId === activeRecord.id ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Check, { className: "h-3.5 w-3.5 text-[var(--ok)]" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BookmarkPlus, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: savedId === activeRecord.id ? "Saved" : "Save note" })]
							})]
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "whitespace-pre-wrap rounded-2xl border border-[var(--border)] bg-[var(--sticker)] p-4 text-[14px] leading-[1.7] text-[var(--ink)]",
						children: activeRecord.translatedText
					}),
					activeRecord.glossary.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "space-y-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", {
							className: "text-[11.5px] font-medium text-[var(--muted)]",
							children: "Key terminology"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							className: "grid gap-2 sm:grid-cols-2",
							children: activeRecord.glossary.map((item, idx) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "rounded-xl border border-[var(--border)] bg-[var(--sticker)] px-3 py-2 text-[12px]",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									className: "font-medium text-[var(--ink)]",
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: item.source }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											className: "mx-1.5 text-[var(--muted)]",
											children: "→"
										}),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											className: "text-[var(--accent)]",
											children: item.target
										})
									]
								}), item.note && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
									className: "mt-0.5 text-[11.5px] text-[var(--muted)]",
									children: item.note
								})]
							}, idx))
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
						type: "button",
						onClick: () => setShowOriginalDrawer((o) => !o),
						"aria-expanded": showOriginalDrawer,
						className: "inline-flex items-center gap-1 text-[12px] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer",
						children: [showOriginalDrawer ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChevronUp, { className: "h-3.5 w-3.5" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ChevronDown, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Source excerpt" })]
					}), showOriginalDrawer && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-2 whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--bg-code)] p-3 text-[12.5px] leading-relaxed text-[var(--muted)]",
						children: activeRecord.sourceText
					})] })
				]
			}),
			history.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
				className: "space-y-2 border-t border-[var(--border)] pt-4",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", {
					className: "text-[11.5px] font-medium text-[var(--muted)]",
					children: "Recent translations"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--bg-surface)]",
					children: history.slice(0, 5).map((rec) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
						type: "button",
						onClick: () => onSelectHistory(rec),
						className: "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12.5px] transition-colors hover:bg-[var(--bg-elevated)] cursor-pointer",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "truncate text-[var(--ink)]",
							children: rec.sourceText
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "shrink-0 font-mono-tabular text-[11px] text-[var(--muted)]",
							children: rec.direction === "en-vi" ? "EN→VI" : "VI→EN"
						})]
					}, rec.id))
				})]
			})
		]
	});
}
// src/tools/TranslateToolPanel.tsx
function TranslateToolPanel({ initialText = "", host }) {
	const [sourceText, setSourceText] = (0, import_react.useState)(initialText);
	const [direction, setDirection] = (0, import_react.useState)("en-vi");
	const [loading, setLoading] = (0, import_react.useState)(false);
	const [error, setError] = (0, import_react.useState)(null);
	const [history, setHistory] = (0, import_react.useState)([]);
	const [activeRecord, setActiveRecord] = (0, import_react.useState)(null);
	(0, import_react.useEffect)(() => {
		if (initialText) setSourceText(initialText);
	}, [initialText]);
	async function handleTranslate(text, dir) {
		setLoading(true);
		setError(null);
		try {
			const rec = await requestTranslation({
				text,
				direction: dir
			});
			setActiveRecord(rec);
			setHistory((prev) => [rec, ...prev.slice(0, 14)]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Translation request failed.");
		} finally {
			setLoading(false);
		}
	}
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col overflow-hidden",
		children: [activeRecord && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2 text-[12px] text-[var(--muted)]",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				className: "truncate font-mono-tabular",
				children: [
					activeRecord.direction === "en-vi" ? "EN → VI" : "VI → EN",
					" ·",
					" ",
					formatTranslationSourceLabel(activeRecord.source),
					activeRecord.engine ? ` (${activeRecord.engine})` : ""
				]
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				onClick: () => {
					host.sendToThread(activeRecord.translatedText);
					host.closeTool();
				},
				className: "inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Send to thread" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowUpRight, { className: "h-3 w-3" })]
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "min-h-0 flex-1 overflow-y-auto",
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TranslateWorkspace, {
				sourceText,
				direction,
				onChangeSource: setSourceText,
				onChangeDirection: setDirection,
				onTranslate: handleTranslate,
				loading,
				error,
				activeRecord,
				history,
				onSelectHistory: (rec) => {
					setActiveRecord(rec);
					setSourceText(rec.sourceText);
					setDirection(rec.direction);
				},
				onSaveToNotes: (rec) => {
					host.saveQuickNote(`Translation (${rec.direction === "en-vi" ? "EN → VI" : "VI → EN"})`, `${rec.translatedText}\n\n---\nSource:\n${rec.sourceText}`, ["Translation"]);
					host.notify("Saved translation to Notes.");
				}
			})
		})]
	});
}
export { TranslateToolPanel };
