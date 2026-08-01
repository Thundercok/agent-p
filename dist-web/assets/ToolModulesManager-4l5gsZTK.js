import { t as ArrowUpRight } from "./arrow-up-right-BApzscTZ.js";
import { d as Puzzle, l as StickyNote, m as Languages, r as require_jsx_runtime, x as BookOpen } from "./index-Oy67hPHa.js";
// src/tools/ToolModulesManager.tsx
var import_jsx_runtime = require_jsx_runtime();
function ToolIcon({ id }) {
	if (id === "documents") return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BookOpen, { className: "h-4 w-4 text-[var(--accent)]" });
	if (id === "notes") return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StickyNote, { className: "h-4 w-4 text-[var(--accent)]" });
	if (id === "translate") return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Languages, { className: "h-4 w-4 text-[var(--accent)]" });
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Puzzle, { className: "h-4 w-4 text-[var(--accent)]" });
}
function ToolModulesManager({ tools, enabledIds, onToggleTool, onOpenTool }) {
	const enabledSet = new Set(enabledIds);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex min-h-0 flex-1 flex-col overflow-y-auto p-4 sm:p-5 space-y-4",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "space-y-1 border-b border-[var(--hairline)] pb-3",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[13.5px] font-medium text-[var(--ink)]",
				children: "External Tool Modules"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[12.5px] leading-relaxed text-[var(--ink-secondary)]",
				children: "External tools stay isolated from the core agentic desk until enabled. Disabled tools are removed from the sidebar, command palette, and slash suggestions."
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			className: "space-y-2.5",
			children: tools.map((tool) => {
				const enabled = enabledSet.has(tool.id);
				return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					"data-testid": `tool-module-card-${tool.id}`,
					className: "rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-3.5 space-y-2.5",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex items-start justify-between gap-3",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "flex min-w-0 items-start gap-2.5",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]",
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ToolIcon, { id: tool.id })
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "min-w-0",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
									className: "flex items-center gap-2",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", {
										className: "text-[13.5px] font-semibold text-[var(--ink)]",
										children: tool.name
									}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
										className: "font-mono-tabular text-[11px] text-[var(--muted)]",
										children: ["v", tool.version]
									})]
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
									className: "mt-0.5 text-[12px] leading-relaxed text-[var(--ink-secondary)]",
									children: tool.description
								})]
							})]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							role: "switch",
							"aria-checked": enabled,
							"data-testid": `tool-toggle-${tool.id}`,
							onClick: () => onToggleTool(tool.id),
							className: `relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${enabled ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--border-ink)] bg-[var(--bg-elevated)]"}`,
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform duration-150 ${enabled ? "translate-x-4" : "translate-x-0.5"}` })
						})]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2 text-[11.5px]",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "font-mono-tabular text-[11px] text-[var(--muted)]",
							children: Array.from(new Set(tool.slashCommands.map((c) => c.cmd.trim()))).join(" · ")
						}), enabled ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							"data-testid": `tool-open-${tool.id}`,
							onClick: () => onOpenTool(tool.id),
							className: "inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Open tool" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ArrowUpRight, { className: "h-3 w-3" })]
						}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "text-[var(--muted)]",
							children: "Disabled"
						})]
					})]
				}, tool.id);
			})
		})]
	});
}
export { ToolModulesManager };
