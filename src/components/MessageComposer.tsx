import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Square,
  Swords,
  X,
} from 'lucide-react';
import {
  RAT_CORE_LANES,
  type RatCoreAgentName,
  type RatCoreLaneSelection,
  type RatCoreModelOption,
  type RuntimeStatusItem,
} from '../engine/ratCoreBridge';
import { getLaneAccent } from '../engine/raceProgress';
import { resolveComposerShortcuts } from '../engine/composerShortcuts';
import type { MessageAttachment } from '../engine/workspaceStore';
import {
  RAT_CORE_EFFORTS,
  RAT_CORE_MODES,
  type RatCoreEffortLevel,
  type RatCoreSessionMode,
} from '../hooks/useRatCore';
import type { ExternalToolSlashCommand } from '../tools/registry';

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStopStreaming: () => void;
  isBusy: boolean;
  isStreaming: boolean;
  attachments: MessageAttachment[];
  onAttachFiles: (files: FileList) => void;
  onRemoveAttachment: (id: string) => void;
  routeHint: string | null;
  sessionMode: RatCoreSessionMode;
  onChangeMode: (mode: RatCoreSessionMode) => void;
  onCycleMode: () => void;
  pinnedLane: RatCoreLaneSelection;
  onSelectLane: (lane: RatCoreLaneSelection) => void;
  selectedModel: string;
  availableModels: RatCoreModelOption[];
  onSelectModel: (model: string) => void;
  effort: RatCoreEffortLevel;
  onSelectEffort: (effort: RatCoreEffortLevel) => void;
  raceMode: boolean;
  raceLanes: RatCoreAgentName[];
  runtimes: RuntimeStatusItem[];
  onToggleRaceMode: () => void;
  onToggleRaceLane: (lane: RatCoreAgentName) => void;
  toolSlashHints: ExternalToolSlashCommand[];
  onOpenPalette: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  variant?: 'companion' | 'docked';
}

const CORE_SLASH_HINTS: ExternalToolSlashCommand[] = [
  { cmd: '/build ', desc: 'Switch to build mode (read/write execution)' },
  { cmd: '/plan ', desc: 'Switch to read-only plan mode' },
  { cmd: '/architect ', desc: 'Switch to read-only system design mode' },
  { cmd: '/ask ', desc: 'Switch to read-only Q&A mode' },
  { cmd: '/race ', desc: 'Run multi-agent race on isolated worktrees' },
  { cmd: '/trim', desc: 'Drop hidden tool sludge in-place (0 quota)' },
  { cmd: '/handoff', desc: 'Compress active session context (0 quota)' },
  { cmd: '/vitals', desc: 'Inspect runtime quotas, health & run history' },
  { cmd: '/rat status', desc: 'Check local index and CLI status' },
];

const MODE_ACCENT: Record<RatCoreSessionMode, string> = {
  build: 'text-[var(--ok)]',
  plan: 'text-[var(--warn)]',
  architect: 'text-[var(--slate-ink)]',
  ask: 'text-[var(--accent)]',
};

export function MessageComposer({
  value,
  onChange,
  onSubmit,
  onStopStreaming,
  isBusy,
  isStreaming,
  attachments,
  onAttachFiles,
  onRemoveAttachment,
  routeHint,
  sessionMode,
  onChangeMode,
  onCycleMode,
  pinnedLane,
  onSelectLane,
  selectedModel,
  availableModels,
  onSelectModel,
  effort,
  onSelectEffort,
  raceMode,
  raceLanes,
  runtimes,
  onToggleRaceMode,
  onToggleRaceLane,
  toolSlashHints,
  onOpenPalette,
  textareaRef,
  variant = 'docked',
}: MessageComposerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lanePopoverRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lanePickerOpen, setLanePickerOpen] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [selectedSlashIdx, setSelectedSlashIdx] = useState(0);

  const allSlashHints = useMemo(() => {
    const seen = new Set<string>();
    const combined: ExternalToolSlashCommand[] = [];
    for (const item of [...CORE_SLASH_HINTS, ...toolSlashHints]) {
      const key = item.cmd.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push(item);
      }
    }
    return combined;
  }, [toolSlashHints]);

  useEffect(() => {
    if (!lanePickerOpen) return;
    function onDocClick(e: MouseEvent) {
      if (lanePopoverRef.current && !lanePopoverRef.current.contains(e.target as Node)) {
        setLanePickerOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setLanePickerOpen(false);
    }
    window.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [lanePickerOpen]);

  useEffect(() => {
    if (!isStreaming) return;
    function onStreamEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onStopStreaming();
      }
    }
    window.addEventListener('keydown', onStreamEsc);
    return () => window.removeEventListener('keydown', onStreamEsc);
  }, [isStreaming, onStopStreaming]);

  useEffect(() => {
    setSlashDismissed(false);
    setSelectedSlashIdx(0);
  }, [value]);

  const showSlashHints =
    !slashDismissed && value.startsWith('/') && !value.includes('\n') && value.length < 30;
  const matchingSlashes = showSlashHints
    ? allSlashHints.filter((h) => h.cmd.toLowerCase().startsWith(value.toLowerCase()))
    : [];
  const clampedSlashIdx =
    matchingSlashes.length > 0 ? Math.min(selectedSlashIdx, matchingSlashes.length - 1) : 0;
  const activeSlashItem = matchingSlashes[clampedSlashIdx] ?? null;
  const exactCompleteCommand =
    activeSlashItem != null &&
    !activeSlashItem.cmd.endsWith(' ') &&
    value.trim().toLowerCase() === activeSlashItem.cmd.trim().toLowerCase();
  const slashMenuVisible = matchingSlashes.length > 0 && !exactCompleteCommand;

  const shortcutCtx = resolveComposerShortcuts({
    value,
    isStreaming,
    raceMode,
    raceLaneCount: raceLanes.length,
    attachmentCount: attachments.length,
    slashMenuOpen: slashMenuVisible,
    selectedSlashTakesArg: Boolean(activeSlashItem?.cmd.endsWith(' ')),
  });

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [value, textareaRef]);

  function applySlashSelection(cmd: string) {
    onChange(cmd);
    setSlashDismissed(true);
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Shift+Tab cycles rat_core execution mode (build -> plan -> architect -> ask)
    if (e.key === 'Tab' && e.shiftKey && !slashMenuVisible) {
      e.preventDefault();
      onCycleMode();
      return;
    }

    // ⌘⇧R / Ctrl+Shift+R toggles parallel --race mode
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      onToggleRaceMode();
      return;
    }

    if (e.key === 'Escape') {
      if (isStreaming) {
        e.preventDefault();
        onStopStreaming();
        return;
      }
      if (slashMenuVisible) {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
      if (lanePickerOpen) {
        e.preventDefault();
        setLanePickerOpen(false);
        return;
      }
      if (value.length > 0) {
        e.preventDefault();
        onChange('');
        return;
      }
      if (raceMode) {
        e.preventDefault();
        onToggleRaceMode();
        return;
      }
      return;
    }

    if (slashMenuVisible && matchingSlashes.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedSlashIdx((prev) => (prev + 1) % matchingSlashes.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedSlashIdx((prev) => (prev - 1 + matchingSlashes.length) % matchingSlashes.length);
        return;
      }
      if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && activeSlashItem) {
        e.preventDefault();
        applySlashSelection(activeSlashItem.cmd);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy && (value.trim() || attachments.length > 0)) {
        onSubmit();
      }
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onAttachFiles(e.dataTransfer.files);
    }
  }

  const canSend = !isBusy && (value.trim().length > 0 || attachments.length > 0);
  const showAdaptiveActionText =
    canSend &&
    shortcutCtx.mode !== 'chat' &&
    shortcutCtx.mode !== 'idle' &&
    shortcutCtx.mode !== 'streaming';

  return (
    <div
      className={`relative shrink-0 ${
        variant === 'docked'
          ? 'border-t border-[var(--hairline)] bg-[var(--bg-canvas)]/85 px-4 pt-3 pb-3 sm:px-6'
          : ''
      }`}
    >
      <div className={variant === 'docked' ? 'mx-auto w-full max-w-[920px]' : 'w-full'}>
        {/* Slash command autocomplete popup */}
        {slashMenuVisible && (
          <div
            role="listbox"
            aria-label="Slash commands"
            data-testid="composer-slash-menu"
            className="rat-paper-sheet rat-popover-in absolute bottom-full left-4 right-4 z-30 mx-auto mb-2 max-w-[920px] overflow-hidden rounded-xl py-1"
          >
            {matchingSlashes.map((item, idx) => {
              const active = idx === clampedSlashIdx;
              return (
                <button
                  key={item.cmd}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSelectedSlashIdx(idx)}
                  onClick={() => applySlashSelection(item.cmd)}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                    active ? 'bg-[var(--accent-subtle)]' : 'hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span className="font-mono-tabular font-medium text-[var(--accent)]">
                    {item.cmd}
                  </span>
                  <span className="truncate text-[var(--muted)]">{item.desc}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Single-elevation composer input surface */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border transition-colors ${
            dragging
              ? 'border-[var(--accent)] bg-[var(--accent-subtle)]'
              : 'border-[var(--border-ink)] bg-[var(--bg-surface)] focus-within:border-[var(--accent)]'
          }`}
        >
          {/* Pending attachments */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-[var(--hairline)] px-3 pt-2.5 pb-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11.5px] text-[var(--ink)]"
                >
                  {att.kind === 'image' && att.previewDataUrl ? (
                    <img
                      src={att.previewDataUrl}
                      alt={att.name}
                      className="h-4 w-4 rounded object-cover"
                    />
                  ) : att.kind === 'image' ? (
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--muted)]" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                  )}
                  <span className="max-w-[160px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    aria-label={`Remove ${att.name}`}
                    className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Prompt textarea */}
          <div className="px-3.5 pt-2.5 pb-1.5">
            <textarea
              ref={textareaRef}
              rows={variant === 'companion' ? 2 : 1}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                raceMode
                  ? `Race ${raceLanes.join(' vs ')} on isolated git worktrees…`
                  : `Ask, code in ${sessionMode} mode, or type / for commands…`
              }
              aria-label="Message composer"
              data-testid="workspace-composer-input"
              className="block max-h-[150px] min-h-[28px] w-full resize-none bg-transparent text-[14px] leading-relaxed text-[var(--ink)] placeholder:truncate placeholder:text-[var(--muted)] outline-none"
            />
          </div>

          {/* Integrated Single-Row rat_core Control Bar + Send */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--hairline)] px-2.5 py-1.5">
            <div className="flex min-w-0 items-center gap-0.5 font-mono-tabular text-[11.5px]">
              {/* Mode selector (build / plan / architect / ask) */}
              <div className="relative inline-flex items-center">
                <select
                  aria-label="Execution mode"
                  data-testid="composer-mode-select"
                  title="Execution mode (Shift+Tab to cycle)"
                  value={sessionMode}
                  onChange={(e) => onChangeMode(e.target.value as RatCoreSessionMode)}
                  className={`appearance-none rounded-md bg-transparent py-1 pl-1.5 pr-4 font-medium transition-colors hover:bg-[var(--bg-elevated)] outline-none cursor-pointer ${MODE_ACCENT[sessionMode]}`}
                >
                  {RAT_CORE_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 h-3 w-3 text-[var(--muted)]"
                />
              </div>

              <span aria-hidden="true" className="text-[var(--border-ink)]">
                ·
              </span>

              {/* Agent Lane selector */}
              <div className="relative inline-flex items-center">
                <select
                  aria-label="Agent routing lane"
                  data-testid="composer-lane-select"
                  value={pinnedLane}
                  onChange={(e) => onSelectLane(e.target.value as RatCoreLaneSelection)}
                  className="appearance-none rounded-md bg-transparent py-1 pl-1.5 pr-4 text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] outline-none cursor-pointer"
                >
                  <option value="auto">auto</option>
                  {RAT_CORE_LANES.map((lane) => (
                    <option key={lane} value={lane}>
                      {lane}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 h-3 w-3 text-[var(--muted)]"
                />
              </div>

              {/* Live Model selector (from rat_core.models) */}
              {availableModels.length > 1 && (
                <>
                  <span aria-hidden="true" className="hidden text-[var(--border-ink)] sm:inline">
                    ·
                  </span>
                  <div className="relative hidden items-center sm:inline-flex">
                    <select
                      aria-label="Model override"
                      data-testid="composer-model-select"
                      title="Model override"
                      value={selectedModel}
                      onChange={(e) => onSelectModel(e.target.value)}
                      className="max-w-[132px] appearance-none truncate rounded-md bg-transparent py-1 pl-1.5 pr-4 text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] outline-none cursor-pointer"
                    >
                      {availableModels.map((opt) => (
                        <option key={opt.slug} value={opt.slug}>
                          {opt.slug === 'default' ? 'default model' : opt.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      aria-hidden="true"
                      className="pointer-events-none absolute right-1 h-3 w-3 text-[var(--muted)]"
                    />
                  </div>
                </>
              )}

              <span aria-hidden="true" className="hidden text-[var(--border-ink)] md:inline">
                ·
              </span>

              {/* Effort selector */}
              <div className="relative hidden items-center md:inline-flex">
                <select
                  aria-label="Reasoning effort"
                  data-testid="composer-effort-select"
                  title="Reasoning effort"
                  value={effort}
                  onChange={(e) => onSelectEffort(e.target.value as RatCoreEffortLevel)}
                  className="appearance-none rounded-md bg-transparent py-1 pl-1.5 pr-4 text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] outline-none cursor-pointer"
                >
                  {RAT_CORE_EFFORTS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 h-3 w-3 text-[var(--muted)]"
                />
              </div>
            </div>

            {/* Right: Attach + Race + Send/Stop */}
            <div className="flex shrink-0 items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.md,.txt,.json,.csv,image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onAttachFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              <button
                type="button"
                data-testid="composer-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                title="Attach files or images"
                aria-label="Attach files or images"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] cursor-pointer"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>

              {/* Parallel --race toggle & lane picker */}
              <div ref={lanePopoverRef} className="relative flex items-center">
                <div
                  className={`inline-flex h-7 items-center rounded-lg transition-colors ${
                    raceMode
                      ? 'border border-[var(--accent)]/50 bg-[var(--accent-subtle)] text-[var(--ink)]'
                      : 'text-[var(--muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)]'
                  }`}
                >
                  <button
                    type="button"
                    data-testid="composer-race-toggle"
                    aria-pressed={raceMode}
                    onClick={onToggleRaceMode}
                    title={
                      raceMode
                        ? `Parallel --race active (${raceLanes.join(' vs ')})`
                        : 'Toggle parallel multi-agent --race mode (⌘⇧R)'
                    }
                    className="inline-flex h-full items-center gap-1 rounded-l-lg pl-2 pr-1 font-mono-tabular text-[11px] font-medium whitespace-nowrap cursor-pointer"
                  >
                    <Swords
                      className={`h-3.5 w-3.5 ${raceMode ? 'text-[var(--accent)]' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline">
                      {raceMode ? `race ${raceLanes.length}` : 'race'}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="composer-race-lanes-btn"
                    aria-expanded={lanePickerOpen}
                    aria-label="Choose race agent lanes"
                    title="Pick 2–4 race lanes"
                    onClick={() => setLanePickerOpen((v) => !v)}
                    className={`inline-flex h-full items-center rounded-r-lg px-1 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer ${
                      raceMode ? 'border-l border-[var(--accent)]/25' : ''
                    }`}
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>

                {lanePickerOpen && (
                  <div
                    role="dialog"
                    aria-label="Select race lanes"
                    data-testid="composer-race-popover"
                    className="rat-paper-sheet rat-popover-in absolute bottom-full right-0 z-30 mb-2 w-[270px] space-y-2 rounded-xl p-3 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[13px] font-semibold text-[var(--ink)]">
                        Parallel Race Lanes
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                        {raceLanes.length}/4 staged
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {RAT_CORE_LANES.map((lane) => {
                        const selectedIdx = raceLanes.indexOf(lane);
                        const selected = selectedIdx >= 0;
                        const accent = getLaneAccent(selected ? selectedIdx : 0);
                        const rt =
                          runtimes.find((r) => r.name === lane) ??
                          (lane === 'agy-cheap' || lane === 'agy-orch'
                            ? runtimes.find((r) => r.name === 'agy-gemini')
                            : undefined);
                        return (
                          <button
                            key={lane}
                            type="button"
                            data-testid={`composer-lane-${lane}`}
                            aria-pressed={selected}
                            onClick={() => onToggleRaceLane(lane)}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono-tabular text-[11px] transition-colors cursor-pointer ${
                              selected
                                ? 'border-[var(--border-ink)] font-medium text-[var(--ink)]'
                                : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--muted)] hover:border-[var(--border-ink)] hover:text-[var(--ink)]'
                            }`}
                            style={selected ? { backgroundColor: accent.tint } : undefined}
                          >
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full"
                              style={{
                                backgroundColor: selected ? accent.dot : 'var(--border-ink)',
                              }}
                            />
                            <span>
                              {lane}
                              {rt && !rt.available ? ' (off)' : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[var(--muted)]">
                      Select 2–4 lanes to run in isolated git worktrees and compare verified diffs.
                    </p>
                  </div>
                )}
              </div>

              {isStreaming ? (
                <button
                  type="button"
                  data-testid="composer-stop-btn"
                  onClick={onStopStreaming}
                  aria-label="Stop generation (Esc)"
                  title="Stop generation (Esc)"
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--danger)]/45 bg-[var(--danger-subtle)] px-2.5 text-[12px] font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger)] hover:text-white cursor-pointer whitespace-nowrap"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="composer-send-btn"
                  disabled={!canSend}
                  onClick={onSubmit}
                  aria-label={`${shortcutCtx.primaryActionLabel} (${shortcutCtx.primaryShortcut})`}
                  title={`${shortcutCtx.primaryActionLabel} (${shortcutCtx.primaryShortcut})`}
                  className={`inline-flex h-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap ${
                    showAdaptiveActionText ? 'gap-1.5 px-2.5 text-[12px] font-medium' : 'w-7'
                  }`}
                >
                  {showAdaptiveActionText ? (
                    <>
                      <span>{shortcutCtx.primaryActionLabel}</span>
                      <kbd className="font-mono-tabular text-[10.5px] opacity-80">
                        {shortcutCtx.primaryShortcut}
                      </kbd>
                    </>
                  ) : (
                    <ArrowUp className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Quiet adaptive keyboard shortcut footer */}
        <div className="mt-2 flex items-center justify-between gap-3 px-0.5 text-[11px] text-[var(--muted)]">
          <div
            data-testid="composer-shortcut-hints"
            data-context-mode={shortcutCtx.mode}
            className="flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap"
          >
            {routeHint && shortcutCtx.mode !== 'idle' && (
              <>
                <span className="truncate font-mono-tabular font-medium text-[var(--accent)]">
                  → {routeHint}
                </span>
                <span aria-hidden="true" className="opacity-40">
                  ·
                </span>
              </>
            )}
            <span className="flex min-w-0 items-center gap-x-2 truncate">
              {shortcutCtx.hints.map((hint, idx) => (
                <span
                  key={`${hint.keys}-${hint.label}`}
                  className="inline-flex shrink-0 items-center gap-1"
                >
                  {idx > 0 && (
                    <span aria-hidden="true" className="mr-1 opacity-40">
                      ·
                    </span>
                  )}
                  <kbd className="font-mono-tabular text-[10.5px] text-[var(--ink-secondary)]">
                    {hint.keys}
                  </kbd>
                  <span>{hint.label}</span>
                </span>
              ))}
            </span>
          </div>

          <button
            type="button"
            data-testid="palette-trigger-dock"
            onClick={onOpenPalette}
            title="Open command palette (⌘K)"
            className="shrink-0 rounded px-1.5 py-0.5 font-mono-tabular text-[11px] text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] cursor-pointer whitespace-nowrap"
          >
            ⌘K
          </button>
        </div>
      </div>
    </div>
  );
}
