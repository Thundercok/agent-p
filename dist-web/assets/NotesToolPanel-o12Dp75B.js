import { t as ArrowUpRight } from "./arrow-up-right-BApzscTZ.js";
import { C as require_react, S as createLucideIcon, c as Trash, n as MarkdownPreview, r as require_jsx_runtime, u as Search } from "./index-Oy67hPHa.js";
// node_modules/lucide-react/dist/esm/icons/arrow-up-down.mjs
var __iconData$5 = {
	name: "arrow-up-down",
	size: 24,
	node: [
		["path", {
			d: "m21 16-4 4-4-4",
			key: "f6ql7i"
		}],
		["path", {
			d: "M17 20V4",
			key: "1ejh1v"
		}],
		["path", {
			d: "m3 8 4-4 4 4",
			key: "11wl7u"
		}],
		["path", {
			d: "M7 4v16",
			key: "1glfcx"
		}]
	]
};
__iconData$5.node;
var ArrowUpDown = createLucideIcon(__iconData$5);
// node_modules/lucide-react/dist/esm/icons/columns-2.mjs
var __iconData$4 = {
	name: "columns-2",
	size: 24,
	node: [["rect", {
		width: "18",
		height: "18",
		x: "3",
		y: "3",
		rx: "2",
		key: "afitv7"
	}], ["path", {
		d: "M12 3v18",
		key: "108xh3"
	}]],
	aliases: ["columns"]
};
__iconData$4.node;
var Columns2 = createLucideIcon(__iconData$4);
// node_modules/lucide-react/dist/esm/icons/download.mjs
var __iconData$3 = {
	name: "download",
	size: 24,
	node: [
		["path", {
			d: "M12 15V3",
			key: "m9g1x1"
		}],
		["path", {
			d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
			key: "ih7n3h"
		}],
		["path", {
			d: "m7 10 5 5 5-5",
			key: "brsn70"
		}]
	]
};
__iconData$3.node;
var Download = createLucideIcon(__iconData$3);
// node_modules/lucide-react/dist/esm/icons/eye.mjs
var __iconData$2 = {
	name: "eye",
	size: 24,
	node: [["path", {
		d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
		key: "1nclc0"
	}], ["circle", {
		cx: "12",
		cy: "12",
		r: "3",
		key: "1v7zrd"
	}]]
};
__iconData$2.node;
var Eye = createLucideIcon(__iconData$2);
// node_modules/lucide-react/dist/esm/icons/file-plus-corner.mjs
var __iconData$1 = {
	name: "file-plus-corner",
	size: 24,
	node: [
		["path", {
			d: "M11.35 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v5.35",
			key: "17jvcc"
		}],
		["path", {
			d: "M14 2v5a1 1 0 0 0 1 1h5",
			key: "wfsgrz"
		}],
		["path", {
			d: "M14 19h6",
			key: "bvotb8"
		}],
		["path", {
			d: "M17 16v6",
			key: "18yu1i"
		}]
	],
	aliases: ["file-plus-2"]
};
__iconData$1.node;
var FilePlusCorner = createLucideIcon(__iconData$1);
// node_modules/lucide-react/dist/esm/icons/pencil-line.mjs
var __iconData = {
	name: "pencil-line",
	size: 24,
	node: [
		["path", {
			d: "M13 21h8",
			key: "1jsn5i"
		}],
		["path", {
			d: "m15 5 4 4",
			key: "1mk7zo"
		}],
		["path", {
			d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
			key: "1a8usu"
		}]
	]
};
__iconData.node;
var PencilLine = createLucideIcon(__iconData);
// src/engine/noteSorting.ts
var import_react = require_react();
function parseDateValue(value) {
	if (!value) return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	const parsed = Date.parse(trimmed);
	return Number.isNaN(parsed) ? null : parsed;
}
function parseTimestampFromId(id) {
	const match = id.match(/(\d{12,14})/);
	if (!match) return null;
	const num = Number(match[1]);
	return Number.isFinite(num) ? num : null;
}
function getNoteCreatedTimestamp(note) {
	return parseDateValue(note.createdAt) ?? parseTimestampFromId(note.id) ?? parseDateValue(note.updatedAt) ?? 0;
}
function getNoteUpdatedTimestamp(note) {
	return parseDateValue(note.updatedAt) ?? parseDateValue(note.createdAt) ?? parseTimestampFromId(note.id) ?? 0;
}
function formatNoteDateLabel(value) {
	if (!value) return "";
	const trimmed = value.trim();
	if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
	return trimmed;
}
function sortNotes(notes, sortBy) {
	return [...notes].sort((a, b) => {
		const primaryA = sortBy === "createdAt" ? getNoteCreatedTimestamp(a) : getNoteUpdatedTimestamp(a);
		const primaryB = sortBy === "createdAt" ? getNoteCreatedTimestamp(b) : getNoteUpdatedTimestamp(b);
		if (primaryB !== primaryA) return primaryB - primaryA;
		const secondaryA = sortBy === "createdAt" ? getNoteUpdatedTimestamp(a) : getNoteCreatedTimestamp(a);
		const secondaryB = sortBy === "createdAt" ? getNoteUpdatedTimestamp(b) : getNoteCreatedTimestamp(b);
		if (secondaryB !== secondaryA) return secondaryB - secondaryA;
		return a.title.localeCompare(b.title);
	});
}
// src/components/NotesWorkspace.tsx
var import_jsx_runtime = require_jsx_runtime();
var EDITOR_MODES = [
	{
		id: "write",
		label: "Write",
		title: "Editor only",
		renderIcon: () => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(PencilLine, { className: "h-3 w-3" })
	},
	{
		id: "split",
		label: "Split",
		title: "Side-by-side Markdown editor and live preview",
		renderIcon: () => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Columns2, { className: "h-3 w-3" })
	},
	{
		id: "preview",
		label: "Preview",
		title: "Rendered Markdown only",
		renderIcon: () => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Eye, { className: "h-3 w-3" })
	}
];
function NotesWorkspace({ notes, onCreateNote, onUpdateNote, onDeleteNote }) {
	const [search, setSearch] = (0, import_react.useState)("");
	const [sortBy, setSortBy] = (0, import_react.useState)("updatedAt");
	const [activeId, setActiveId] = (0, import_react.useState)(notes[0]?.id ?? null);
	const [creating, setCreating] = (0, import_react.useState)(false);
	const [confirmDeleteId, setConfirmDeleteId] = (0, import_react.useState)(null);
	const [editorMode, setEditorMode] = (0, import_react.useState)("split");
	const [draftTitle, setDraftTitle] = (0, import_react.useState)("");
	const [draftContent, setDraftContent] = (0, import_react.useState)("");
	const [draftTags, setDraftTags] = (0, import_react.useState)("");
	const filtered = (0, import_react.useMemo)(() => {
		return sortNotes(notes.filter((n) => {
			if (!search.trim()) return true;
			const q = search.toLowerCase();
			return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q) || (n.sourceDocName ?? "").toLowerCase().includes(q);
		}), sortBy);
	}, [
		notes,
		search,
		sortBy
	]);
	const activeNote = filtered.find((n) => n.id === activeId) ?? notes.find((n) => n.id === activeId) ?? filtered[0] ?? null;
	function handleExportMarkdown(note) {
		const header = `# ${note.title}\n\n${note.sourceDocName ? `> Source: ${note.sourceDocName}${note.sourcePage ? ` · p.${note.sourcePage}` : ""}\n\n` : ""}`;
		const blob = new Blob([header + note.content], { type: "text/markdown;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${note.title.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]+/gi, "-")}.md`;
		a.click();
		URL.revokeObjectURL(url);
	}
	function handleSaveNew(e) {
		e.preventDefault();
		if (!draftTitle.trim() || !draftContent.trim()) return;
		const tags = draftTags.split(",").map((t) => t.trim()).filter(Boolean);
		onCreateNote(draftTitle.trim(), draftContent.trim(), tags.length ? tags : ["Notes"]);
		setDraftTitle("");
		setDraftContent("");
		setDraftTags("");
		setCreating(false);
	}
	const modeSwitcher = /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		role: "group",
		"aria-label": "Markdown view mode",
		"data-testid": "notes-mode-switcher",
		className: "rat-nav-track inline-flex items-center gap-0.5 p-0.5 text-[11.5px]",
		children: EDITOR_MODES.map((m) => {
			const active = editorMode === m.id;
			return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				title: m.title,
				"aria-pressed": active,
				"data-testid": `notes-mode-${m.id}`,
				onClick: () => setEditorMode(m.id),
				className: `inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 transition-colors ${active ? "bg-[var(--sticker)] font-medium text-[var(--ink)] shadow-xs" : "text-[var(--muted)] hover:text-[var(--ink)]"}`,
				children: [m.renderIcon(), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: m.label })]
			}, m.id);
		})
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "grid gap-5 md:grid-cols-[232px_minmax(0,1fr)]",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex flex-col gap-2.5 border-b border-[var(--border)] pb-4 md:border-b-0 md:border-r md:pb-0 md:pr-4",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-center gap-1.5",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "relative flex-1",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Search, { className: "pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							type: "search",
							value: search,
							onChange: (e) => setSearch(e.target.value),
							placeholder: "Filter notes…",
							"aria-label": "Filter notes",
							className: "w-full rounded-full border border-[var(--border-ink)] bg-[var(--bg-elevated)]/55 py-1.5 pl-8 pr-3 text-[12px] text-[var(--ink)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--accent)] focus:bg-[var(--sticker)]"
						})]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: () => setCreating(true),
						"aria-label": "Create new note",
						title: "New note",
						className: "rat-hand-btn rat-hand-btn-primary h-8 w-8 shrink-0 p-0",
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(FilePlusCorner, { className: "h-3.5 w-3.5" })
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex items-center gap-1.5",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowUpDown, {
							className: "h-3.5 w-3.5 shrink-0 text-[var(--muted)]",
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
							htmlFor: "notes-sort-select",
							className: "sr-only",
							children: "Sort notes by"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", {
							id: "notes-sort-select",
							"data-testid": "notes-sort-select",
							value: sortBy,
							onChange: (e) => setSortBy(e.target.value),
							"aria-label": "Sort notes by",
							className: "w-full cursor-pointer rounded-full border border-[var(--border)] bg-[var(--sticker)] px-3 py-1 text-[11.5px] text-[var(--ink)] outline-none focus:border-[var(--accent)]",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
								value: "updatedAt",
								children: "Last Updated"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", {
								value: "createdAt",
								children: "Date Created"
							})]
						})
					]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "max-h-[420px] space-y-1 overflow-y-auto pr-0.5",
					"data-testid": "notes-list",
					children: filtered.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "py-6 text-center text-[12px] text-[var(--muted)]",
						children: "No matching notes."
					}) : filtered.map((note) => {
						const selected = !creating && activeNote?.id === note.id;
						return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => {
								setCreating(false);
								setConfirmDeleteId(null);
								setActiveId(note.id);
							},
							className: `w-full rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${selected ? "border-[var(--border-ink)] bg-[var(--accent-subtle)]/75" : "border-transparent hover:bg-[var(--bg-elevated)]/65"}`,
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "truncate text-[12.5px] font-medium text-[var(--ink)]",
								children: note.title
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "mt-0.5 truncate font-mono-tabular text-[11px] text-[var(--muted)]",
								children: note.sourceDocName ? `${note.sourceDocName}${note.sourcePage ? ` · p.${note.sourcePage}` : ""}` : note.tags.join(" · ")
							})]
						}, note.id);
					})
				})
			]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "min-w-0",
			children: creating ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
				onSubmit: handleSaveNew,
				className: "space-y-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-wrap items-center justify-between gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
							className: "font-hand text-[20px] text-[var(--ink)]",
							children: "New Note"
						}), modeSwitcher]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "new-note-title",
						className: "block text-[11.5px] font-medium text-[var(--muted)]",
						children: "Title"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						id: "new-note-title",
						type: "text",
						required: true,
						value: draftTitle,
						onChange: (e) => setDraftTitle(e.target.value),
						placeholder: "e.g. Architecture notes or verification checklist",
						className: "mt-1 w-full rounded-xl border border-[var(--border-ink)] bg-[var(--sticker)] px-3.5 py-1.5 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
					})] }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "new-note-content",
						className: "block text-[11.5px] font-medium text-[var(--muted)]",
						children: "Content (Markdown)"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						"data-testid": editorMode === "split" ? "notes-split-pane" : void 0,
						className: `mt-1 grid gap-3 ${editorMode === "split" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"}`,
						children: [editorMode !== "preview" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", {
							id: "new-note-content",
							rows: 8,
							required: true,
							value: draftContent,
							onChange: (e) => setDraftContent(e.target.value),
							placeholder: "# Summary\n- Key **decision**\n- Command `/rat status`",
							className: "min-h-[200px] w-full resize-y rounded-2xl border border-[var(--border-ink)] bg-[var(--bg-code)] p-3 font-mono-tabular text-[12.5px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
						}), editorMode !== "write" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							"data-testid": "notes-markdown-preview",
							"aria-label": "Live Markdown preview",
							className: "min-h-[200px] max-h-[340px] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--sticker)] p-3.5",
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MarkdownPreview, { content: draftContent })
						})]
					})] }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "new-note-tags",
						className: "block text-[11.5px] font-medium text-[var(--muted)]",
						children: "Tags"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
						id: "new-note-tags",
						type: "text",
						value: draftTags,
						onChange: (e) => setDraftTags(e.target.value),
						placeholder: "Architecture, Research",
						className: "mt-1 w-full rounded-xl border border-[var(--border-ink)] bg-[var(--sticker)] px-3.5 py-1.5 text-[12.5px] text-[var(--ink)] outline-none focus:border-[var(--accent)]"
					})] }),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center justify-end gap-2 pt-1",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => setCreating(false),
							className: "rat-hand-btn px-3.5 py-1 font-hand text-[14.5px]",
							children: "Cancel"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "submit",
							className: "rat-hand-btn rat-hand-btn-primary px-4 py-1 font-hand text-[15px]",
							children: "Save Note"
						})]
					})
				]
			}) : activeNote ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex flex-col gap-3",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "min-w-0 flex-1",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
									htmlFor: "edit-note-title",
									className: "sr-only",
									children: "Note title"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
									id: "edit-note-title",
									type: "text",
									value: activeNote.title,
									onChange: (e) => onUpdateNote(activeNote.id, e.target.value, activeNote.content),
									className: "w-full border-0 bg-transparent text-[16px] font-semibold leading-tight text-[var(--ink)] outline-none"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									className: "mt-1 flex flex-wrap items-center gap-1.5 font-mono-tabular text-[11px] text-[var(--muted)]",
									children: [activeNote.sourceDocName && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: activeNote.sourceDocName }),
										activeNote.sourcePage && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											"aria-hidden": "true",
											children: "·"
										}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: ["p.", activeNote.sourcePage] })] }),
										/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
											"aria-hidden": "true",
											children: "·"
										})
									] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: sortBy === "createdAt" && activeNote.createdAt ? `Created ${formatNoteDateLabel(activeNote.createdAt)}` : `Updated ${formatNoteDateLabel(activeNote.updatedAt)}` })]
								})
							]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex shrink-0 items-center gap-1.5",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								onClick: () => handleExportMarkdown(activeNote),
								"aria-label": `Export ${activeNote.title} as Markdown`,
								title: "Download .md",
								className: "inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-ink)] bg-[var(--sticker)] px-2.5 font-mono-tabular text-[11.5px] text-[var(--ink-secondary)] transition-colors hover:border-[var(--line)] hover:text-[var(--ink)] cursor-pointer",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Download, { className: "h-3.5 w-3.5" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: ".md" })]
							}), confirmDeleteId === activeNote.id ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "inline-flex items-center gap-1.5 rounded-full border border-[var(--danger)]/40 bg-[var(--danger-subtle)] px-2.5 py-1 text-[11px]",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => {
										onDeleteNote(activeNote.id);
										setConfirmDeleteId(null);
									},
									className: "font-medium text-[var(--danger)] hover:underline cursor-pointer",
									children: "Confirm delete"
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => setConfirmDeleteId(null),
									className: "text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer",
									children: "Cancel"
								})]
							}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: () => setConfirmDeleteId(activeNote.id),
								"aria-label": `Delete note ${activeNote.title}`,
								title: "Delete note",
								className: "inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-ink)] bg-[var(--sticker)] text-[var(--muted)] transition-colors hover:border-[var(--danger)]/50 hover:text-[var(--danger)] cursor-pointer",
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Trash, { className: "h-3.5 w-3.5" })
							})]
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-center justify-between gap-2",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "font-mono-tabular text-[11px] text-[var(--muted)]",
							children: "markdown"
						}), modeSwitcher]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", {
						htmlFor: "edit-note-body",
						className: "sr-only",
						children: "Note body"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						"data-testid": editorMode === "split" ? "notes-split-pane" : void 0,
						className: `grid gap-3 ${editorMode === "split" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"}`,
						children: [editorMode !== "preview" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", {
							id: "edit-note-body",
							rows: 10,
							value: activeNote.content,
							onChange: (e) => onUpdateNote(activeNote.id, activeNote.title, e.target.value),
							placeholder: "Write Markdown here (**bold**, *italic*, `code`, - lists…)",
							className: "min-h-[240px] w-full resize-y rounded-2xl border border-[var(--border-ink)] bg-[var(--bg-code)] p-3.5 font-mono-tabular text-[12.5px] leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)]"
						}), editorMode !== "write" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							"data-testid": "notes-markdown-preview",
							"aria-label": "Live Markdown preview",
							className: "min-h-[240px] max-h-[400px] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--sticker)] p-3.5",
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MarkdownPreview, { content: activeNote.content })
						})]
					})
				]
			}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-ink)] bg-[var(--sticker)]/65 px-5 py-10 text-center",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "max-w-sm text-[13px] text-[var(--muted)]",
					children: "No notes saved yet. Save any workspace response or create a Markdown note here."
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					onClick: () => setCreating(true),
					className: "rat-hand-btn rat-hand-btn-primary mt-3.5 px-4 py-1.5 font-hand text-[15.5px]",
					children: "Create first note"
				})]
			})
		})]
	});
}
// src/tools/NotesToolPanel.tsx
function NotesToolPanel({ notes, onCreateNote, onUpdateNote, onDeleteNote, host }) {
	const latestNote = notes[0] ?? null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col overflow-hidden",
		children: [latestNote && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2 text-[12px] text-[var(--muted)]",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				className: "truncate font-mono-tabular",
				children: [
					notes.length,
					" note",
					notes.length === 1 ? "" : "s",
					" · latest: ",
					latestNote.title
				]
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				onClick: () => {
					host.sendToThread(`Context from note "${latestNote.title}":\n\n${latestNote.content}`);
					host.closeTool();
				},
				className: "inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Send latest to thread" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowUpRight, { className: "h-3 w-3" })]
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "min-h-0 flex-1 overflow-hidden",
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(NotesWorkspace, {
				notes,
				onCreateNote,
				onUpdateNote,
				onDeleteNote
			})
		})]
	});
}
export { NotesToolPanel };
