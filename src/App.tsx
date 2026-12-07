import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Languages,
  Loader2,
  Maximize2,
  Moon,
  Puzzle,
  StickyNote,
  Sun,
  Swords,
} from 'lucide-react';
import type { SmartNote } from './types';
import { executeSlashCommandWithBridge } from './engine/slashCommands';
import {
  createConversation,
  createProject,
  deleteConversation,
  deriveConversationTitle,
  loadWorkspaceSnapshot,
  makeId,
  renameConversation,
  saveWorkspaceSnapshot,
  setConversationArchived,
  switchProject,
  type ConversationMessage,
  type ExecutionTrace,
  type MessageAttachment,
  type WorkspaceSnapshot,
} from './engine/workspaceStore';
import {
  formatQuotaCompact,
  requestUndoPatch,
  resolveActiveRuntime,
  type AgentSubView,
  type RatCoreAgentName,
} from './engine/ratCoreBridge';
import type { PaletteItem, PaletteScope } from './engine/commandPalette';
import { computeWorkspaceContextHealth } from './engine/contextHealth';
import {
  RAT_CORE_MODES,
  useRatCore,
  type RatCoreSessionMode,
} from './hooks/useRatCore';
import {
  DEFAULT_EXTERNAL_TOOLS,
  getEnabledToolManifests,
  getEnabledToolSlashHints,
  loadEnabledToolIds,
  matchExternalToolSlashCommand,
  saveEnabledToolIds,
  toggleToolEnabled,
  type ExternalToolId,
  type ToolHostBridge,
} from './tools/registry';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { ConversationView } from './components/ConversationView';
import { MessageComposer } from './components/MessageComposer';
import { ExecutionInspector } from './components/ExecutionInspector';
import { AgentWorkbench } from './components/AgentWorkbench';
import { DiagnosticsView, type ServerHealthInfo } from './components/DiagnosticsView';
import { QuietStatusBar } from './components/QuietStatusBar';
import { CommandPalette } from './components/CommandPalette';
import { QuietSlideDrawer } from './components/QuietSlideDrawer';

// Lazy-loaded External Tool Panels (zero startup cost until opened)
const DocumentsToolPanel = lazy(() =>
  import('./tools/DocumentsToolPanel').then((m) => ({ default: m.DocumentsToolPanel }))
);
const NotesToolPanel = lazy(() =>
  import('./tools/NotesToolPanel').then((m) => ({ default: m.NotesToolPanel }))
);
const TranslateToolPanel = lazy(() =>
  import('./tools/TranslateToolPanel').then((m) => ({ default: m.TranslateToolPanel }))
);
const ToolModulesManager = lazy(() =>
  import('./tools/ToolModulesManager').then((m) => ({ default: m.ToolModulesManager }))
);

const STORAGE_NOTES_KEY = 'rat_desk_notes_v1';
const STORAGE_THEME_KEY = 'rat_theme_v3';
const STORAGE_POSTURE_KEY = 'rat_desk_posture_v1';
const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

type RightDrawerState =
  | { kind: 'none' }
  | { kind: 'vitals'; tab: 'vitals' | 'agent' }
  | { kind: 'inspector' }
  | { kind: 'tool'; toolId: ExternalToolId; initialQuery?: string }
  | { kind: 'manage-tools' };

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function formatTokenCompact(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}k`;
  return String(v);
}

function computeRouteHint(
  input: string,
  sessionMode: RatCoreSessionMode,
  raceMode: boolean,
  raceLaneCount: number,
  enabledToolIds: ExternalToolId[]
): string | null {
  const trimmed = input.trim();
  if (!trimmed) return raceMode ? `rat_core · parallel race (${raceLaneCount} lanes)` : null;
  if (/^\/(build|plan|architect|ask)\b/i.test(trimmed)) {
    const m = trimmed.slice(1).split(/\s+/)[0].toLowerCase();
    return `rat_core · mode ${m}`;
  }
  if (/^\/trim\b/i.test(trimmed)) return 'rat_core · /trim (0 quota)';
  if (/^\/handoff\b/i.test(trimmed)) return 'rat_core · /handoff (0 quota)';
  if (/^\/vitals\b/i.test(trimmed)) return 'drawer · vitals';
  if (/^\/evolve\b/i.test(trimmed)) return 'drawer · evolve';
  if (/^\/history\b/i.test(trimmed)) return 'drawer · run history';
  if (/^\/race\b/i.test(trimmed) || raceMode) {
    return `rat_core · parallel race (${raceLaneCount} lanes)`;
  }
  if (/^\/rat\b/i.test(trimmed)) return 'local CLI bridge';

  const toolMatch = matchExternalToolSlashCommand(
    trimmed,
    DEFAULT_EXTERNAL_TOOLS,
    enabledToolIds
  );
  if (toolMatch) {
    const tool = DEFAULT_EXTERNAL_TOOLS.find((t) => t.id === toolMatch.toolId);
    return `external tool · ${tool?.shortLabel ?? toolMatch.toolId}`;
  }

  return `rat_core · ${sessionMode}`;
}

export default function App() {
  // Theme (Warm Linen default / Lantern Charcoal dark)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem(STORAGE_THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  // Two-state single-surface posture: Companion Card (folded) <-> Full-Height Workbench (expanded)
  const [posture, setPosture] = useState<{ expanded: boolean; sidebarOpen: boolean }>(() =>
    loadStoredJson(STORAGE_POSTURE_KEY, { expanded: false, sidebarOpen: true })
  );
  const expanded = posture.expanded;
  const sidebarOpen = posture.sidebarOpen;

  const setExpanded = useCallback((next: boolean | ((v: boolean) => boolean)) => {
    setPosture((prev) => ({
      ...prev,
      expanded: typeof next === 'function' ? next(prev.expanded) : next,
    }));
  }, []);

  const setSidebarOpen = useCallback((next: boolean | ((v: boolean) => boolean)) => {
    setPosture((prev) => ({
      ...prev,
      sidebarOpen: typeof next === 'function' ? next(prev.sidebarOpen) : next,
    }));
  }, []);

  // Right slide-over drawer (Vitals/Runs, Inspector, or lazy External Tool panel)
  const [drawer, setDrawer] = useState<RightDrawerState>({ kind: 'none' });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteScope, setPaletteScope] = useState<PaletteScope>('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // External Tool Module Registry state (isolated from core agentic state)
  const [enabledToolIds, setEnabledToolIds] = useState<ExternalToolId[]>(() =>
    loadEnabledToolIds()
  );
  const enabledTools = useMemo(
    () => getEnabledToolManifests(DEFAULT_EXTERNAL_TOOLS, enabledToolIds),
    [enabledToolIds]
  );
  const toolSlashHints = useMemo(
    () => getEnabledToolSlashHints(DEFAULT_EXTERNAL_TOOLS, enabledToolIds),
    [enabledToolIds]
  );
  const [docCount, setDocCount] = useState<number>(() => {
    const stored = loadStoredJson<unknown[]>('rat_desk_custom_docs_v1', []);
    return Array.isArray(stored) ? stored.length : 0;
  });
  const [notes, setNotes] = useState<SmartNote[]>(() =>
    loadStoredJson<SmartNote[]>(STORAGE_NOTES_KEY, [])
  );

  // Multi-agent race state
  const [raceMode, setRaceMode] = useState(false);
  const [raceLanes, setRaceLanes] = useState<RatCoreAgentName[]>(['agy-claude', 'ollama']);

  // Core Workspace projects & conversations
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => loadWorkspaceSnapshot());
  const [selectedTraceMessageId, setSelectedTraceMessageId] = useState<string | null>(null);

  // Composer & active stream state
  const [composerText, setComposerText] = useState('');
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  // Server health
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  // rat_core runtime hook (modes, live models, effort, SSE streaming, prepaid quota, health)
  const ratCore = useRatCore(expanded);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2600);
  }, []);

  // Persist theme, posture, workspace, notes, enabled tools
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_POSTURE_KEY, JSON.stringify(posture));
    } catch {
      // ignore
    }
  }, [posture]);

  useEffect(() => {
    saveWorkspaceSnapshot(workspace);
  }, [workspace]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notes));
    } catch {
      // ignore
    }
  }, [notes]);

  useEffect(() => {
    saveEnabledToolIds(enabledToolIds);
  }, [enabledToolIds]);

  const fetchServerHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const resp = await fetch('/api/health');
      if (resp.ok) {
        setServerHealth((await resp.json()) as ServerHealthInfo);
      }
    } catch {
      setServerHealth(null);
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void fetchServerHealth();
  }, [fetchServerHealth]);

  // Global keyboard shortcuts (⌘K palette, ⌘B sidebar, ⌘I inspector)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteScope('all');
        setPaletteOpen((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        if (!expanded) {
          setExpanded(true);
          setSidebarOpen(true);
        } else {
          setSidebarOpen((v) => !v);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setExpanded(true);
        setDrawer((prev) => (prev.kind === 'inspector' ? { kind: 'none' } : { kind: 'inspector' }));
        return;
      }
      if (e.key === 'Escape' && drawer.kind !== 'none' && !paletteOpen) {
        setDrawer({ kind: 'none' });
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer.kind, expanded, paletteOpen, setExpanded, setSidebarOpen]);

  // Derived active project & conversation
  const activeProject = useMemo(
    () => workspace.projects.find((p) => p.id === workspace.activeProjectId) ?? workspace.projects[0],
    [workspace.activeProjectId, workspace.projects]
  );

  const activeConversation = useMemo(
    () =>
      workspace.conversations.find((c) => c.id === workspace.activeConversationId) ??
      workspace.conversations[0],
    [workspace.activeConversationId, workspace.conversations]
  );

  const inspectedMessage = useMemo(() => {
    if (!activeConversation) return null;
    if (selectedTraceMessageId) {
      const found = activeConversation.messages.find((m) => m.id === selectedTraceMessageId);
      if (found) return found;
    }
    const assistants = activeConversation.messages.filter((m) => m.role === 'assistant');
    return assistants[assistants.length - 1] ?? null;
  }, [activeConversation, selectedTraceMessageId]);

  const contextHealth = useMemo(
    () =>
      computeWorkspaceContextHealth({
        messages: activeConversation?.messages ?? [],
        attachments,
        hostSession: ratCore.vitals?.sessions?.[0] ?? null,
      }),
    [activeConversation?.messages, attachments, ratCore.vitals]
  );

  // Conversation mutators
  const appendMessageToConversation = useCallback(
    (conversationId: string, message: ConversationMessage, maybeDeriveTitleFrom?: string) => {
      setWorkspace((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) => {
          if (c.id !== conversationId) return c;
          const nextTitle =
            maybeDeriveTitleFrom &&
            (c.title === 'New conversation' || c.messages.length === 0)
              ? deriveConversationTitle(maybeDeriveTitleFrom)
              : c.title;
          return {
            ...c,
            title: nextTitle,
            updatedAt: new Date().toISOString(),
            messages: [...c.messages, message],
          };
        }),
      }));
    },
    []
  );

  const updateMessageInConversation = useCallback(
    (
      conversationId: string,
      messageId: string,
      updater: (msg: ConversationMessage) => ConversationMessage
    ) => {
      setWorkspace((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) => {
          if (c.id !== conversationId) return c;
          return {
            ...c,
            updatedAt: new Date().toISOString(),
            messages: c.messages.map((m) => (m.id === messageId ? updater(m) : m)),
          };
        }),
      }));
    },
    []
  );

  // Notes helpers (for External Notes tool + core "Save note" bridge)
  const handleCreateNote = useCallback((title: string, content: string, tags: string[] = []) => {
    const now = new Date().toISOString();
    const note: SmartNote = {
      id: makeId('note'),
      title: title.trim() || 'Untitled note',
      content,
      tags,
      createdAt: now,
      updatedAt: now,
    };
    setNotes((prev) => [note, ...prev]);
  }, []);

  const handleUpdateNote = useCallback((id: string, title: string, content: string) => {
    const now = new Date().toISOString();
    setNotes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, title, content, updatedAt: now } : n))
    );
  }, []);

  const handleDeleteNote = useCallback((id: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  // Typed External Tool Host Bridge
  const toolHostBridge: ToolHostBridge = useMemo(
    () => ({
      sendToThread: (prompt: string) => {
        setExpanded(true);
        setComposerText((prev) => (prev.trim() ? `${prev}\n\n${prompt}` : prompt));
        window.setTimeout(() => composerRef.current?.focus(), 60);
      },
      saveQuickNote: (title: string, content: string, tags?: string[]) => {
        handleCreateNote(title, content, tags ?? []);
      },
      openTool: (toolId: ExternalToolId, initialQuery?: string) => {
        setExpanded(true);
        setDrawer({ kind: 'tool', toolId, initialQuery });
      },
      closeTool: () => setDrawer({ kind: 'none' }),
      notify,
    }),
    [handleCreateNote, notify, setExpanded]
  );

  // Attachments (images + lightweight text files directly into prompt)
  const handleAttachFiles = useCallback(
    async (fileList: FileList) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      for (const file of files) {
        if (ALLOWED_IMAGE_MIME.has(file.type)) {
          try {
            const dataUrl = await readFileAsDataUrl(file);
            const commaIdx = dataUrl.indexOf(',');
            const base64Data = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
            setAttachments((prev) => [
              ...prev,
              {
                id: makeId('att'),
                kind: 'image',
                name: file.name,
                mimeType: file.type,
                sizeBytes: file.size,
                previewDataUrl: dataUrl,
                base64Data,
              },
            ]);
          } catch {
            notify(`Could not attach ${file.name}`);
          }
          continue;
        }

        // For PDFs/documents, hand off cleanly to the Documents external tool when enabled
        if (file.name.toLowerCase().endsWith('.pdf')) {
          if (enabledToolIds.includes('documents')) {
            setExpanded(true);
            setDrawer({ kind: 'tool', toolId: 'documents' });
            notify('Opened Documents & PDF tool to index PDF.');
          } else {
            notify('Enable the Documents & PDF external tool to index PDFs.');
          }
          continue;
        }

        try {
          const text = await file.text();
          setAttachments((prev) => [
            ...prev,
            {
              id: makeId('att'),
              kind: 'document',
              name: file.name,
              mimeType: file.type || 'text/plain',
              sizeBytes: file.size,
              textExcerpt: text.slice(0, 12000),
            },
          ]);
        } catch {
          notify(`Could not read ${file.name}`);
        }
      }
    },
    [enabledToolIds, notify, setExpanded]
  );

  // Undo patch handlers
  const handleCheckUndoPatch = useCallback(
    async (messageId: string, patch: string) => {
      if (!activeConversation) return;
      const convId = activeConversation.id;
      updateMessageInConversation(convId, messageId, (m) => ({
        ...m,
        undoState: { status: 'checking', message: 'Dry-running git apply --reverse…' },
      }));
      const res = await requestUndoPatch(patch, false);
      updateMessageInConversation(convId, messageId, (m) => ({
        ...m,
        undoState: {
          status: res.ok ? 'confirm' : 'conflict',
          message: res.message || 'Dry-run complete.',
        },
      }));
    },
    [activeConversation, updateMessageInConversation]
  );

  const handleApplyUndoPatch = useCallback(
    async (messageId: string, patch: string) => {
      if (!activeConversation) return;
      const convId = activeConversation.id;
      updateMessageInConversation(convId, messageId, (m) => ({
        ...m,
        undoState: { status: 'checking', message: 'Reverting patch…' },
      }));
      const res = await requestUndoPatch(patch, true);
      updateMessageInConversation(convId, messageId, (m) => ({
        ...m,
        undoState: {
          status: res.ok ? 'reverted' : 'conflict',
          message: res.message || 'Patch revert finished.',
        },
      }));
      if (res.ok) notify('Patch reverted cleanly.');
    },
    [activeConversation, notify, updateMessageInConversation]
  );

  // /handoff and /trim actions
  const handleRunHandoff = useCallback(async () => {
    if (!activeConversation) return;
    setExpanded(true);
    const convId = activeConversation.id;
    const res = await ratCore.runHandoff();
    const content = res.ok
      ? `### Context handoff complete\n\n- Tokens: **${res.tokens_before.toLocaleString()} → ${res.tokens_after.toLocaleString()}**\n- Engine: \`${res.used_ollama ? 'local Ollama (0 cloud quota)' : 'deterministic ledger'}\`\n\n${res.summary || ''}`
      : `Context handoff could not run: ${res.reason ?? 'rat_core unavailable'}.`;
    appendMessageToConversation(convId, {
      id: makeId('msg'),
      role: 'assistant',
      content,
      createdAt: new Date().toISOString(),
      execution: {
        stage: res.ok ? 'completed' : 'failed',
        routeKind: 'agent',
        agent: res.used_ollama ? 'ollama' : 'rat_core',
        routeReason: '/handoff context compression',
        escalated: false,
        processStatus: res.ok ? 'ok' : 'error',
        exitCode: res.ok ? 0 : 1,
        verification: {
          status: res.ok ? 'verified' : 'unverified',
          label: res.ok ? 'handoff complete' : 'handoff failed',
        },
        steps: [
          {
            id: 'handoff',
            label: 'Compress session context',
            status: res.ok ? 'done' : 'missed',
          },
        ],
      },
    });
  }, [activeConversation, appendMessageToConversation, ratCore, setExpanded]);

  const handleRunTrim = useCallback(async () => {
    if (!activeConversation) return;
    setExpanded(true);
    const convId = activeConversation.id;
    const res = await ratCore.runTrim();
    const content = res.ok
      ? res.saved > 0
        ? `### Session trimmed (0 quota)\n\nDropped **${res.saved.toLocaleString()}** hidden sludge tokens (${res.tokens_before.toLocaleString()} → ${res.tokens_after.toLocaleString()}).`
        : `Session already clean — no removable tool sludge found (${res.tokens_after.toLocaleString()} tokens).`
      : `Could not trim session: ${res.reason ?? 'rat_core unavailable'}.`;
    appendMessageToConversation(convId, {
      id: makeId('msg'),
      role: 'assistant',
      content,
      createdAt: new Date().toISOString(),
      execution: {
        stage: res.ok ? 'completed' : 'failed',
        routeKind: 'agent',
        agent: 'rat_core',
        routeReason: '/trim in-place token diet',
        escalated: false,
        processStatus: res.ok ? 'ok' : 'error',
        exitCode: res.ok ? 0 : 1,
        verification: {
          status: res.ok ? 'verified' : 'unverified',
          label: res.ok ? 'trimmed' : 'trim failed',
        },
        steps: [
          {
            id: 'trim',
            label: 'Trim tool sludge in-place',
            status: res.ok ? 'done' : 'missed',
          },
        ],
      },
    });
  }, [activeConversation, appendMessageToConversation, ratCore, setExpanded]);

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setIsBusy(false);
  }, []);

  const handleToggleRaceLane = useCallback((lane: RatCoreAgentName) => {
    setRaceLanes((prev) => {
      if (prev.includes(lane)) {
        return prev.length <= 2 ? prev : prev.filter((l) => l !== lane);
      }
      return [...prev, lane].slice(0, 4);
    });
  }, []);

  // Main unified submit pipeline (Companion Card auto-expands to Full-Height Workbench!)
  const handleSendMessage = useCallback(
    async (overrideInput?: string) => {
      const rawInput = (overrideInput ?? composerText).trim();
      const pendingAttachments = overrideInput ? [] : attachments;
      if (!rawInput && pendingAttachments.length === 0) return;
      if (!activeConversation || isBusy) return;

      // Expand Companion Card smoothly into Full-Height Workbench on submit
      setExpanded(true);

      const convId = activeConversation.id;
      if (!overrideInput) {
        setComposerText('');
        setAttachments([]);
      }

      // 1. Inline mode switches (/build, /plan, /architect, /ask [optional prompt])
      const modeMatch = rawInput.match(/^\/(build|plan|architect|ask)(?:\s+([\s\S]+))?$/i);
      if (modeMatch) {
        const nextMode = modeMatch[1].toLowerCase() as RatCoreSessionMode;
        const remainder = (modeMatch[2] ?? '').trim();
        if (RAT_CORE_MODES.includes(nextMode)) {
          ratCore.setSessionMode(nextMode);
          if (!remainder) {
            notify(`Switched mode to ${nextMode}.`);
            return;
          }
          // Continue executing remainder in the newly selected mode
          void handleSendMessage(remainder);
          return;
        }
      }

      // 2. Quick core drawer & recovery commands
      if (/^\/handoff\b/i.test(rawInput)) {
        void handleRunHandoff();
        return;
      }
      if (/^\/trim\b/i.test(rawInput)) {
        void handleRunTrim();
        return;
      }
      if (/^\/vitals\b/i.test(rawInput)) {
        setDrawer({ kind: 'vitals', tab: 'vitals' });
        void ratCore.refreshStatusAndVitals();
        return;
      }
      if (/^\/(history|evolve)\b/i.test(rawInput)) {
        const sub: AgentSubView = /^\/evolve/i.test(rawInput) ? 'evolve' : 'history';
        ratCore.setActiveSubView(sub);
        setDrawer({ kind: 'vitals', tab: 'agent' });
        return;
      }

      // 3. Enabled External Tool slash commands (/docs, /notes, /note <text>, /translate <text>)
      const toolMatch = matchExternalToolSlashCommand(
        rawInput,
        DEFAULT_EXTERNAL_TOOLS,
        enabledToolIds
      );
      if (toolMatch) {
        if (toolMatch.toolId === 'notes' && toolMatch.command === '/note' && toolMatch.arg) {
          handleCreateNote(deriveConversationTitle(toolMatch.arg), toolMatch.arg, ['Quick note']);
          notify('Saved note to Notes tool.');
          setDrawer({ kind: 'tool', toolId: 'notes' });
          return;
        }
        setDrawer({
          kind: 'tool',
          toolId: toolMatch.toolId,
          initialQuery: toolMatch.arg || undefined,
        });
        return;
      }

      // 4. Append user message to active thread
      const userMsg: ConversationMessage = {
        id: makeId('msg'),
        role: 'user',
        content: rawInput || 'Attached files',
        createdAt: new Date().toISOString(),
        attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
      };
      appendMessageToConversation(convId, userMsg, rawInput || pendingAttachments[0]?.name);

      // 5. /rat local CLI bridge commands
      if (/^\/rat\b/i.test(rawInput)) {
        setIsBusy(true);
        try {
          const cliResult = await executeSlashCommandWithBridge(rawInput, [], notes);
          const exitCode = cliResult.exitCode ?? 0;
          appendMessageToConversation(convId, {
            id: makeId('msg'),
            role: 'assistant',
            content: cliResult.summary || cliResult.title,
            createdAt: new Date().toISOString(),
            commandSpec: cliResult,
            execution: {
              stage: exitCode === 0 ? 'completed' : 'failed',
              routeKind: 'tools',
              agent: cliResult.source === 'python-cli' ? 'rat-cli' : 'local-cli',
              routeReason: 'Local CLI command bridge',
              escalated: false,
              processStatus: exitCode === 0 ? 'ok' : exitCode === 3 ? 'refused' : 'error',
              exitCode,
              commands: [
                {
                  command: rawInput,
                  exitCode,
                  latencyMs: cliResult.latencyMs,
                  transport: cliResult.source,
                },
              ],
              verification: {
                status: exitCode === 0 ? 'verified' : 'unverified',
                label: exitCode === 0 ? 'exit 0' : `exit ${exitCode}`,
              },
              steps: [
                {
                  id: 'cli',
                  label: rawInput,
                  status: exitCode === 0 ? 'done' : 'missed',
                },
              ],
            },
          });
        } finally {
          setIsBusy(false);
        }
        return;
      }

      // 6. Parallel multi-agent --race OR rat_core execution (when race armed, /race, or pinned local lane without image attachments)
      const isSlashRace = /^\/race\b/i.test(rawInput);
      const effectivePrompt = isSlashRace ? rawInput.replace(/^\/race\s*/i, '').trim() : rawInput;
      const shouldRunRace = isSlashRace || raceMode;
      const hasImages = pendingAttachments.some((a) => a.kind === 'image');

      if (shouldRunRace || (!hasImages && ratCore.pinnedLane !== 'auto')) {
        if (!effectivePrompt) {
          notify('Add a prompt after /race.');
          return;
        }
        setIsBusy(true);
        setIsStreaming(true);
        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
          const runRes = await ratCore.runCoreTask({
            prompt: effectivePrompt,
            agent: shouldRunRace ? undefined : ratCore.pinnedLane,
            raceAgents: shouldRunRace ? raceLanes : undefined,
            mode: ratCore.sessionMode,
            model: ratCore.selectedModel !== 'default' ? ratCore.selectedModel : undefined,
            effort: ratCore.effort,
            signal: controller.signal,
          });

          const winner = runRes.winner;
          const answer =
            winner?.response ||
            runRes.case_report?.answer ||
            runRes.reason ||
            'No output returned from rat_core.';

          const verdictStatus =
            (winner?.verdict as 'verified' | 'low' | 'rejected' | 'unverified') ??
            (runRes.ok ? 'low' : 'unverified');
          const trace: ExecutionTrace = {
            stage: runRes.ok ? 'completed' : 'failed',
            routeKind: 'agent',
            agent: winner?.agent || ratCore.pinnedLane,
            routeReason: shouldRunRace
              ? `Parallel worktree race (${raceLanes.join(' vs ')})`
              : `rat_core · ${ratCore.sessionMode} mode`,
            escalated: false,
            processStatus: runRes.ok ? 'ok' : 'error',
            exitCode: winner?.exit_code ?? (runRes.ok ? 0 : 1),
            tokens: winner?.tokens ?? runRes.case_report?.cost?.tokens,
            seconds: winner?.seconds ?? runRes.case_report?.cost?.seconds,
            taskId: winner?.task_id,
            diff: winner?.diff,
            verification: {
              status: verdictStatus,
              label: verdictStatus,
              unsupportedClaims: winner?.unsupported_claims,
            },
            steps: [
              {
                id: 'core-run',
                label: shouldRunRace ? 'Multi-agent worktree race' : `Execute in ${ratCore.sessionMode} mode`,
                status: runRes.ok ? 'done' : 'missed',
              },
            ],
          };

          appendMessageToConversation(convId, {
            id: makeId('msg'),
            role: 'assistant',
            content: answer,
            createdAt: new Date().toISOString(),
            execution: trace,
            coreRun: runRes.ok ? runRes : undefined,
            error: runRes.ok ? undefined : runRes.reason,
          });
        } finally {
          abortControllerRef.current = null;
          setIsStreaming(false);
          setIsBusy(false);
        }
        return;
      }

      // 7. Standard streaming chat turn via server-side Gemini / local proxy (/api/chat/stream)
      const assistantId = makeId('msg');
      const startedAt = Date.now();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsBusy(true);
      setIsStreaming(true);

      appendMessageToConversation(convId, {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
        streaming: true,
        execution: {
          stage: 'executing',
          routeKind: 'chat',
          agent: serverHealth?.model ?? 'gemini-4-hydrogen',
          routeReason: `${ratCore.sessionMode} mode · streaming`,
          escalated: false,
          processStatus: 'running',
          verification: { status: 'unverified', label: 'streaming' },
          steps: [
            {
              id: 'stream',
              label: 'Streaming response',
              status: 'running',
            },
          ],
        },
      });

      const docAttachmentContext = pendingAttachments
        .filter((a) => a.kind === 'document' && a.textExcerpt)
        .map((a) => `File: ${a.name}\n${a.textExcerpt}`)
        .join('\n\n---\n\n');

      const historyMessages = [
        ...(activeConversation.messages ?? []).slice(-10).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        {
          role: 'user',
          content: docAttachmentContext
            ? `${rawInput}\n\n[Attached context]\n${docAttachmentContext}`
            : rawInput,
        },
      ];

      const imagePayload = pendingAttachments
        .filter((a) => a.kind === 'image' && a.base64Data)
        .map((a) => ({ mimeType: a.mimeType, data: a.base64Data }));

      try {
        const resp = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: historyMessages,
            images: imagePayload,
            mode: ratCore.sessionMode,
            projectName: activeProject?.name,
          }),
          signal: controller.signal,
        });

        if (!resp.ok || !resp.body) {
          const errPayload = await resp.json().catch(() => null);
          const errMsg =
            (errPayload && typeof errPayload.error === 'string' && errPayload.error) ||
            `Stream request failed (${resp.status})`;
          updateMessageInConversation(convId, assistantId, (m) => ({
            ...m,
            content: errMsg,
            error: errMsg,
            streaming: false,
            execution: m.execution ? { ...m.execution, stage: 'failed' } : undefined,
          }));
          return;
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        let finalModel = serverHealth?.model ?? 'gemini-4-hydrogen';
        let finalTokens: number | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            if (!frame.trim()) continue;
            let eventName = '';
            const dataLines: string[] = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length === 0) continue;
            try {
              const payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
              const kind =
                typeof payload.type === 'string' && payload.type
                  ? payload.type
                  : eventName || 'message';

              if (typeof payload.model === 'string' && payload.model) {
                finalModel = payload.model;
              }

              if (kind === 'delta') {
                const chunk =
                  typeof payload.text === 'string'
                    ? payload.text
                    : typeof payload.delta === 'string'
                      ? payload.delta
                      : '';
                if (chunk) {
                  accumulated += chunk;
                  updateMessageInConversation(convId, assistantId, (m) => ({
                    ...m,
                    content: accumulated,
                  }));
                }
              } else if (kind === 'done') {
                if (typeof payload.tokens === 'number' && Number.isFinite(payload.tokens)) {
                  finalTokens = payload.tokens;
                }
              } else if (kind === 'error') {
                const errMsg =
                  typeof payload.message === 'string'
                    ? payload.message
                    : typeof payload.error === 'string'
                      ? payload.error
                      : 'Stream error.';
                updateMessageInConversation(convId, assistantId, (m) => ({
                  ...m,
                  content: accumulated || errMsg,
                  error: errMsg,
                  streaming: false,
                  execution: m.execution ? { ...m.execution, stage: 'failed' } : undefined,
                }));
              }
            } catch {
              // ignore malformed SSE frame
            }
          }
        }

        const seconds = Number(((Date.now() - startedAt) / 1000).toFixed(2));
        updateMessageInConversation(convId, assistantId, (m) => ({
          ...m,
          content: accumulated || m.content || '(no output)',
          streaming: false,
          execution: {
            stage: m.error ? 'failed' : 'completed',
            routeKind: 'chat',
            agent: finalModel,
            routeReason: `${ratCore.sessionMode} mode`,
            escalated: false,
            processStatus: m.error ? 'error' : 'ok',
            seconds,
            tokens: finalTokens,
            verification: {
              status: m.error ? 'unverified' : 'low',
              label: m.error ? 'error' : 'streamed',
            },
            steps: [
              {
                id: 'stream',
                label: 'Streamed reply',
                status: m.error ? 'missed' : 'done',
              },
            ],
          },
        }));
        void ratCore.refreshPrepaidQuota();
      } catch (err) {
        const aborted = err instanceof DOMException && err.name === 'AbortError';
        const errMsg = aborted
          ? 'Generation stopped.'
          : err instanceof Error
            ? err.message
            : 'Stream connection failed.';
        updateMessageInConversation(convId, assistantId, (m) => ({
          ...m,
          content: m.content || errMsg,
          error: aborted ? undefined : errMsg,
          streaming: false,
          execution: m.execution
            ? { ...m.execution, stage: aborted ? 'completed' : 'failed' }
            : undefined,
        }));
      } finally {
        abortControllerRef.current = null;
        setIsStreaming(false);
        setIsBusy(false);
      }
    },
    [
      activeConversation,
      activeProject?.name,
      appendMessageToConversation,
      attachments,
      composerText,
      enabledToolIds,
      handleCreateNote,
      handleRunHandoff,
      handleRunTrim,
      isBusy,
      notes,
      notify,
      raceLanes,
      raceMode,
      ratCore,
      serverHealth?.model,
      setExpanded,
      updateMessageInConversation,
    ]
  );

  // Command Palette execution handler
  const handleExecutePaletteItem = useCallback(
    (item: PaletteItem) => {
      const action = item.action;
      switch (action.type) {
        case 'select-project':
          setWorkspace((prev) => switchProject(prev, action.projectId));
          setExpanded(true);
          break;
        case 'create-project':
          setExpanded(true);
          setSidebarOpen(true);
          break;
        case 'select-thread': {
          const target = workspace.conversations.find((c) => c.id === action.conversationId);
          if (target) {
            setWorkspace((prev) => ({
              ...prev,
              activeProjectId: target.projectId,
              activeConversationId: target.id,
            }));
            setExpanded(true);
          }
          break;
        }
        case 'create-thread':
          setWorkspace((prev) => createConversation(prev, prev.activeProjectId));
          setExpanded(true);
          break;
        case 'select-lane':
          ratCore.setPinnedLane(action.lane);
          notify(`Lane set to ${action.lane}.`);
          break;
        case 'toggle-race':
          setRaceMode((v) => !v);
          break;
        case 'run-handoff':
          void handleRunHandoff();
          break;
        case 'run-trim':
          void handleRunTrim();
          break;
        case 'toggle-sheet':
          setExpanded((v) => !v);
          break;
        case 'toggle-theme':
          setTheme((t) => (t === 'light' ? 'dark' : 'light'));
          break;
        case 'open-tool':
          setExpanded(true);
          setDrawer({ kind: 'tool', toolId: action.toolId });
          break;
        case 'manage-tools':
          setExpanded(true);
          setDrawer({ kind: 'manage-tools' });
          break;
        case 'open-drawer':
          setExpanded(true);
          if (action.drawer === 'notebooks') {
            setSidebarOpen((v) => !v);
          } else if (action.drawer === 'inspector') {
            setDrawer({ kind: 'inspector' });
          } else if (action.drawer === 'vitals') {
            if (action.subTab === 'history' || action.subTab === 'evolve') {
              ratCore.setActiveSubView(action.subTab);
              setDrawer({ kind: 'vitals', tab: 'agent' });
            } else {
              setDrawer({ kind: 'vitals', tab: 'vitals' });
            }
          }
          break;
      }
    },
    [
      handleRunHandoff,
      handleRunTrim,
      notify,
      ratCore,
      setExpanded,
      setSidebarOpen,
      workspace.conversations,
    ]
  );

  const routeHint = useMemo(
    () =>
      computeRouteHint(
        composerText,
        ratCore.sessionMode,
        raceMode,
        raceLanes.length,
        enabledToolIds
      ),
    [composerText, enabledToolIds, raceLanes.length, raceMode, ratCore.sessionMode]
  );

  const activeRuntime = resolveActiveRuntime(ratCore.status, ratCore.pinnedLane);
  const companionRuntimeSummary = activeRuntime
    ? `${activeRuntime.name} · ${formatQuotaCompact(activeRuntime)}`
    : ratCore.pinnedLane === 'auto'
      ? ratCore.status?.route?.agent || 'auto'
      : ratCore.pinnedLane;

  const activeToolDrawerMeta =
    drawer.kind === 'tool'
      ? DEFAULT_EXTERNAL_TOOLS.find((t) => t.id === drawer.toolId) ?? null
      : null;

  const sharedComposer = (variant: 'companion' | 'docked') => (
    <MessageComposer
      value={composerText}
      onChange={setComposerText}
      onSubmit={() => void handleSendMessage()}
      onStopStreaming={handleStopStreaming}
      isBusy={isBusy}
      isStreaming={isStreaming}
      attachments={attachments}
      onAttachFiles={(files) => void handleAttachFiles(files)}
      onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
      routeHint={routeHint}
      sessionMode={ratCore.sessionMode}
      onChangeMode={ratCore.setSessionMode}
      onCycleMode={() => {
        const next = ratCore.cycleSessionMode();
        notify(`Mode: ${next}`);
      }}
      pinnedLane={ratCore.pinnedLane}
      onSelectLane={ratCore.setPinnedLane}
      selectedModel={ratCore.selectedModel}
      availableModels={ratCore.availableModels}
      onSelectModel={ratCore.setSelectedModel}
      effort={ratCore.effort}
      onSelectEffort={ratCore.setEffort}
      raceMode={raceMode}
      raceLanes={raceLanes}
      runtimes={ratCore.status?.runtimes ?? []}
      onToggleRaceMode={() => setRaceMode((v) => !v)}
      onToggleRaceLane={handleToggleRaceLane}
      toolSlashHints={toolSlashHints}
      onOpenPalette={() => {
        setPaletteScope('all');
        setPaletteOpen(true);
      }}
      textareaRef={composerRef}
      variant={variant}
    />
  );

  return (
    <div className="rat-desk-backdrop relative flex h-dvh w-full overflow-hidden text-[var(--ink)]">
      {/* ====================================================================
          STATE A: Folded Centered Companion Card (clean quick-focus entry)
         ==================================================================== */}
      {!expanded ? (
        <div className="flex h-full w-full flex-col items-center justify-center px-4 py-6">
          <div
            data-testid="companion-card"
            className="rat-companion-card rat-surface-expand w-full max-w-[720px] p-5 sm:p-6"
          >
            {/* Quiet single-line Companion Card header */}
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-[var(--hairline)] pb-3">
              <div className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
                <span className="font-display text-[16px] font-semibold tracking-tight text-[var(--ink)]">
                  desk
                </span>
                <span aria-hidden="true" className="text-[var(--border-ink)]">
                  ·
                </span>
                <span className="truncate font-mono-tabular text-[11.5px] text-[var(--muted)]">
                  {companionRuntimeSummary}
                </span>
                {ratCore.prepaidQuota && (
                  <>
                    <span aria-hidden="true" className="hidden text-[var(--border-ink)] sm:inline">
                      ·
                    </span>
                    <span className="hidden font-mono-tabular text-[11.5px] text-[var(--ok)] sm:inline">
                      prepaid {formatTokenCompact(ratCore.prepaidQuota.usedTokens)}/
                      {formatTokenCompact(ratCore.prepaidQuota.balanceTokens)}
                    </span>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-testid="theme-toggle"
                  onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                  aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)] cursor-pointer"
                >
                  {theme === 'light' ? (
                    <Moon className="h-3.5 w-3.5" />
                  ) : (
                    <Sun className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  data-testid="dock-fold-toggle"
                  onClick={() => setExpanded(true)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--border-ink)] bg-[var(--bg-elevated)]/70 px-2.5 text-[12px] font-medium text-[var(--ink)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer whitespace-nowrap"
                >
                  <Maximize2 className="h-3 w-3 text-[var(--accent)]" />
                  <span>Expand</span>
                </button>
              </div>
            </div>

            <div className="mb-3.5 space-y-1">
              <h1 className="font-display text-[20px] font-semibold tracking-tight text-[var(--ink)] sm:text-[22px]">
                What are we building or exploring?
              </h1>
              <p className="text-[12.5px] text-[var(--muted)]">
                Submit a prompt to expand into the full-height workbench, or press{' '}
                <kbd className="font-mono-tabular text-[11.5px] text-[var(--ink-secondary)]">
                  ⌘K
                </kbd>{' '}
                to jump to threads and external tools.
              </p>
            </div>

            {sharedComposer('companion')}
          </div>
        </div>
      ) : (
        /* ====================================================================
           STATE B: Unified Full-Height Workbench (100vh) with Collapsible Sidebar
           ==================================================================== */
        <div
          data-testid="expanded-workbench"
          className="rat-surface-expand flex h-full w-full overflow-hidden bg-[var(--bg-canvas)]"
        >
          {/* Collapsible 256px Left Sidebar */}
          <WorkspaceSidebar
            open={sidebarOpen}
            onCollapse={() => setSidebarOpen(false)}
            projects={workspace.projects}
            activeProject={activeProject}
            onSelectProject={(projectId) => setWorkspace((prev) => switchProject(prev, projectId))}
            onCreateProject={(name) => setWorkspace((prev) => createProject(prev, name))}
            conversations={workspace.conversations}
            activeConversationId={activeConversation?.id ?? ''}
            onSelectConversation={(conversationId) =>
              setWorkspace((prev) => ({ ...prev, activeConversationId: conversationId }))
            }
            onCreateConversation={() =>
              setWorkspace((prev) => createConversation(prev, prev.activeProjectId))
            }
            onRenameConversation={(conversationId, title) =>
              setWorkspace((prev) => renameConversation(prev, conversationId, title))
            }
            onArchiveConversation={(conversationId, archived) =>
              setWorkspace((prev) => setConversationArchived(prev, conversationId, archived))
            }
            onDeleteConversation={(conversationId) =>
              setWorkspace((prev) => deleteConversation(prev, conversationId))
            }
            recentRuns={ratCore.history?.entries ?? []}
            onInspectRun={(taskId) => {
              ratCore.setActiveSubView('history');
              setDrawer({ kind: 'vitals', tab: 'agent' });
              void ratCore.inspectRawLog(taskId);
            }}
            enabledTools={enabledTools}
            activeToolId={
              drawer.kind === 'tool'
                ? drawer.toolId
                : drawer.kind === 'manage-tools'
                  ? 'manage'
                  : null
            }
            onOpenTool={(toolId) => setDrawer({ kind: 'tool', toolId })}
            onManageTools={() => setDrawer({ kind: 'manage-tools' })}
          />

          {/* Main Full-Height Workspace Column */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Single Clean 3-Zone Top Bar */}
            <QuietStatusBar
              projectName={activeProject?.name ?? 'Local Workspace'}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((v) => !v)}
              status={ratCore.status}
              pinnedLane={ratCore.pinnedLane}
              prepaidQuota={ratCore.prepaidQuota}
              loadingQuota={ratCore.loadingQuota}
              quotaError={ratCore.quotaError}
              onMutatePrepaidQuota={ratCore.mutatePrepaidQuota}
              contextHealth={contextHealth}
              activeTask={ratCore.activeTask}
              lastRun={ratCore.lastRun}
              runningHandoff={ratCore.runningHandoff}
              runningTrim={ratCore.runningTrim}
              refreshing={ratCore.loadingStatus || loadingHealth}
              theme={theme}
              onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              onOpenPalette={() => {
                setPaletteScope('all');
                setPaletteOpen(true);
              }}
              onOpenVitals={() => {
                setDrawer({ kind: 'vitals', tab: 'vitals' });
                void ratCore.refreshStatusAndVitals();
              }}
              onOpenAgentRun={() => {
                ratCore.setActiveSubView('run');
                setDrawer({ kind: 'vitals', tab: 'agent' });
              }}
              onRunHandoff={() => void handleRunHandoff()}
              onRunTrim={() => void handleRunTrim()}
              onRefresh={() => {
                void ratCore.refreshStatusAndVitals();
                void ratCore.refreshHistory();
                void fetchServerHealth();
              }}
              onNewConversation={() =>
                setWorkspace((prev) => createConversation(prev, prev.activeProjectId))
              }
              onFoldToCompanion={() => setExpanded(false)}
            />

            {/* Main Thread & Diff Stream */}
            <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <ConversationView
                projectName={activeProject?.name ?? 'Local Workspace'}
                messages={activeConversation?.messages ?? []}
                activeTask={ratCore.activeTask}
                raceMode={raceMode}
                selectedTraceMessageId={selectedTraceMessageId}
                onInspectMessage={(messageId) => {
                  setSelectedTraceMessageId(messageId);
                  setDrawer({ kind: 'inspector' });
                }}
                onSaveToNote={(title, content, tags) => {
                  handleCreateNote(title, content, tags);
                  notify('Saved to Notes tool.');
                }}
                onOpenPage={() => {
                  if (enabledToolIds.includes('documents')) {
                    setDrawer({ kind: 'tool', toolId: 'documents' });
                  }
                }}
                onRunQuickPrompt={(prompt) => void handleSendMessage(prompt)}
                onOpenPalette={() => {
                  setPaletteScope('all');
                  setPaletteOpen(true);
                }}
                onToggleRaceMode={() => setRaceMode((v) => !v)}
                onOpenVitals={() => setDrawer({ kind: 'vitals', tab: 'vitals' })}
                onOpenKnowledge={(tab) => {
                  const targetTool: ExternalToolId = tab ?? 'documents';
                  if (enabledToolIds.includes(targetTool)) {
                    setDrawer({ kind: 'tool', toolId: targetTool });
                  } else {
                    setDrawer({ kind: 'manage-tools' });
                  }
                }}
                onCheckUndoPatch={(id, patch) => void handleCheckUndoPatch(id, patch)}
                onApplyUndoPatch={(id, patch) => void handleApplyUndoPatch(id, patch)}
                hasGeminiKey={Boolean(serverHealth?.hasGeminiKey)}
                docCount={docCount}
              />
            </main>

            {/* Integrated Bottom Composer (same surface, zero double-card gap) */}
            {sharedComposer('docked')}
          </div>
        </div>
      )}

      {/* ====================================================================
          Slide-Over Drawers: Vitals/Runs · External Tools · Manage Tools
         ==================================================================== */}
      <QuietSlideDrawer
        open={drawer.kind === 'vitals'}
        title="Vitals & Runs"
        subtitle="rat_core telemetry"
        icon={<Activity className="h-4 w-4 text-[var(--accent)]" />}
        testId="vitals-drawer"
        onClose={() => setDrawer({ kind: 'none' })}
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-[var(--hairline)] px-4 py-2 text-[12px]">
          <button
            type="button"
            onClick={() => setDrawer({ kind: 'vitals', tab: 'vitals' })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
              drawer.kind === 'vitals' && drawer.tab === 'vitals'
                ? 'bg-[var(--accent-subtle)] text-[var(--ink)]'
                : 'text-[var(--muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Diagnostics &amp; Quotas</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawer({ kind: 'vitals', tab: 'agent' })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
              drawer.kind === 'vitals' && drawer.tab === 'agent'
                ? 'bg-[var(--accent-subtle)] text-[var(--ink)]'
                : 'text-[var(--muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink)]'
            }`}
          >
            <Swords className="h-3.5 w-3.5" />
            <span>Runs, Diffs &amp; Evolve</span>
          </button>
        </div>

        {drawer.kind === 'vitals' && drawer.tab === 'vitals' ? (
          <DiagnosticsView
            core={ratCore}
            health={serverHealth}
            loadingHealth={loadingHealth}
            onRefreshAll={() => {
              void ratCore.refreshStatusAndVitals();
              void fetchServerHealth();
            }}
            onSaveToNote={(title, content, tags) => {
              handleCreateNote(title, content, tags);
              notify('Saved diagnostics note.');
            }}
          />
        ) : (
          <AgentWorkbench
            core={ratCore}
            onSaveToNote={(title, content, tags) => {
              handleCreateNote(title, content, tags);
              notify('Saved run note.');
            }}
            onOpenDiagnostics={() => setDrawer({ kind: 'vitals', tab: 'vitals' })}
          />
        )}
      </QuietSlideDrawer>

      {/* Lazy-Loaded External Tool Panel Drawer */}
      <QuietSlideDrawer
        open={drawer.kind === 'tool'}
        title={activeToolDrawerMeta?.name ?? 'External Tool'}
        subtitle="external tool"
        icon={
          drawer.kind === 'tool' && drawer.toolId === 'documents' ? (
            <BookOpen className="h-4 w-4 text-[var(--accent)]" />
          ) : drawer.kind === 'tool' && drawer.toolId === 'notes' ? (
            <StickyNote className="h-4 w-4 text-[var(--accent)]" />
          ) : drawer.kind === 'tool' && drawer.toolId === 'translate' ? (
            <Languages className="h-4 w-4 text-[var(--accent)]" />
          ) : (
            <Puzzle className="h-4 w-4 text-[var(--accent)]" />
          )
        }
        testId="external-tool-drawer"
        onClose={() => setDrawer({ kind: 'none' })}
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading external tool…</span>
            </div>
          }
        >
          {drawer.kind === 'tool' && drawer.toolId === 'documents' && (
            <DocumentsToolPanel
              initialQuery={drawer.initialQuery}
              host={toolHostBridge}
              onDocCountChange={setDocCount}
            />
          )}
          {drawer.kind === 'tool' && drawer.toolId === 'notes' && (
            <NotesToolPanel
              notes={notes}
              onCreateNote={handleCreateNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              host={toolHostBridge}
            />
          )}
          {drawer.kind === 'tool' && drawer.toolId === 'translate' && (
            <TranslateToolPanel initialText={drawer.initialQuery} host={toolHostBridge} />
          )}
        </Suspense>
      </QuietSlideDrawer>

      {/* Manage External Tool Modules Drawer */}
      <QuietSlideDrawer
        open={drawer.kind === 'manage-tools'}
        title="External Tools"
        subtitle="modular registry"
        icon={<Puzzle className="h-4 w-4 text-[var(--accent)]" />}
        testId="manage-tools-drawer"
        onClose={() => setDrawer({ kind: 'none' })}
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading tool registry…</span>
            </div>
          }
        >
          <ToolModulesManager
            tools={DEFAULT_EXTERNAL_TOOLS}
            enabledIds={enabledToolIds}
            onToggleTool={(toolId) => {
              setEnabledToolIds((prev) => toggleToolEnabled(prev, toolId));
            }}
            onOpenTool={(toolId) => setDrawer({ kind: 'tool', toolId })}
          />
        </Suspense>
      </QuietSlideDrawer>

      {/* Execution Trace Inspector */}
      <ExecutionInspector
        open={drawer.kind === 'inspector'}
        onClose={() => setDrawer({ kind: 'none' })}
        message={inspectedMessage}
        status={ratCore.status}
        pinnedLane={ratCore.pinnedLane}
        rawPreview={ratCore.rawPreview}
        loadingRaw={ratCore.loadingRaw}
        onFetchRawLog={(taskId) => void ratCore.inspectRawLog(taskId)}
      />

      {/* Global Command Palette (⌘K) */}
      <CommandPalette
        open={paletteOpen}
        initialScope={paletteScope}
        onClose={() => setPaletteOpen(false)}
        onExecute={handleExecutePaletteItem}
        projects={workspace.projects}
        activeProjectId={workspace.activeProjectId}
        conversations={workspace.conversations}
        activeConversationId={workspace.activeConversationId}
        pinnedLane={ratCore.pinnedLane}
        status={ratCore.status}
        raceMode={raceMode}
        raceLanes={raceLanes}
        sheetOpen={expanded}
        theme={theme}
        docCount={docCount}
        noteCount={notes.length}
        enabledTools={enabledTools}
      />

      {/* Subtle completion toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="desk-toast"
          className="rat-paper-sheet rat-popover-in fixed bottom-5 right-5 z-50 rounded-lg px-3 py-1.5 text-[12px] text-[var(--ink)]"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
