"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ApiError, dashboardPack } from "@/lib/api/client";
import { calculatedFor, joinFor, sampleFor } from "@/lib/api/tableTokens";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ExploreResponse, KindOverrides } from "@/lib/api/exploreTypes";
import { addableBlocks, queryToBlock } from "@/lib/dashboard/customBlocks";
import { downloadBlockPng, pngFilename } from "@/lib/dashboard/exportPng";
import {
  canChooseMeasures,
  chosenKeys,
  chosenMeasures,
  currentKeys,
  measuresLeftOut,
  measuresWith,
  packKeys,
  packMeasures,
  replaceLast,
  roomFor,
  type Choice,
} from "@/lib/dashboard/keys";
import { loadPack, loadSharedPack, rememberChoice, sharedRefused, type FetchPack } from "@/lib/dashboard/loadPack";
import type { PaletteItem } from "@/lib/dashboard/palette";
import { isAutoLayout, isPinId, PIN_PREFIX, sliceOf, type BlockState, type Note, type Pin } from "@/lib/dashboard/state";
import { describeFilter } from "@/lib/explore/filters";
import { SAMPLES } from "@/lib/explore/samples";
import { LOCALE_NAMES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/locale";
import { useLocale } from "@/lib/i18n/useLocale";
import { toClauses } from "@/lib/pack/clauses";
import type { PackCube } from "@/lib/pack/cube";
import { parseCandidate, rankFinding } from "@/lib/pack/findings";
import { useTheme } from "@/lib/useTheme";
import { draftFor, dropDraft, useDashboardState, type SharedSource } from "@/lib/dashboard/useDashboardState";
import { formatCount } from "@/lib/format";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { prepareCube } from "@/lib/pack/cube";
import { blockParts, headlineFinding } from "@/lib/pack/findings";
import type { SharedView } from "@/lib/share/link";

import { OverviewPage } from "../explorer/pages/OverviewPage";
import { AskDock, PinBody } from "./AskDock";
import { BlockFrame } from "./BlockFrame";
import type { MenuItem } from "./BlockMenu";
import { BlockChart } from "./charts/BlockChart";
import { blockText, labelText, type BlockText } from "./blockText";
import { CommandPalette } from "./CommandPalette";
import { DimensionsDialog } from "./DimensionsDialog";
import { MeasuresDialog } from "./MeasuresDialog";
import { NoteEditor, NoteList, type NoteTarget } from "./Notes";
import { Presentation, type Slide } from "./Presentation";
import { ShareDialog } from "./ShareDialog";
import { SharedBanner } from "./SharedBanner";
import { Simulator } from "./Simulator";
import { blockView } from "./blockView";
import { visibleToFull } from "./dropIndex";
import { FilterBar } from "./FilterBar";
import { Headline } from "./Headline";
import { HoverProvider } from "./HoverContext";
import { KpiStrip } from "./KpiStrip";
import { pairRho, useAssociation, type DashboardSource } from "./useAssociation";
import { useDragReorder } from "./useDragReorder";
import { useFlip } from "./useFlip";
import "./dashboard.css";
import "./tools.css";

type Props = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  /** Of the table, from its profile; null on a backend older than v0.15.0. */
  fingerprint: string | null;
  /** The first pack of the table is here, or it failed. */
  onSettled(): void;
  explore: ExploreResponse | null;
  onPickExplore(column: string, value: string): void;
  onClearExploreFilters(): void;
  onOpenAsk(): void;
  /** The view of the link this table was opened with, until it is kept or left. */
  shared: SharedView | null;
  onLeaveShared(kept: boolean): void;
  /** Opens the form for a calculated column (M20). */
  onAddColumn?: () => void;
};

type Load = {
  key: object;
  pack: DashboardPack | null;
  /** Stored or shared columns that could not be used, named once. */
  reset: string[];
  error: { code: string | null; message: string } | null;
};

const choiceOf = ({ keys, measures }: Choice): Choice => ({ keys, measures });

/** What a change of columns gave; null when it was cancelled. */
type Rebuilt = { pack: DashboardPack } | { error: string } | null;

/** The dashboard page: one /dashboard request per file, sheet and types
 * (and one per choice of keys or measures); every filter, drill and edit after
 * that is answered from the cube. A shared view (M19) loads with the columns of
 * its link and never touches the visitor's saved dashboard until it is kept. */
export function DashboardPage({
  file,
  sheet,
  overrides,
  fingerprint,
  onSettled,
  explore,
  onPickExplore,
  onClearExploreFilters,
  onOpenAsk,
  shared,
  onLeaveShared,
  onAddColumn,
}: Props) {
  const { t } = useAppText();
  const d = t.dashboard;
  // A new object per file/sheet/types or retry, so a late answer never wins.
  // It holds the view it loads: keeping a shared view must not load again.
  const [request, setRequest] = useState<{ view: SharedView | null }>({ view: shared });
  const [load, setLoad] = useState<Load | null>(null);
  const key = useMemo(() => ({ file, sheet, overrides, request }), [file, sheet, overrides, request]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchPack: FetchPack = (choice) => dashboardPack(file, { sheet, overrides, ...choice }, controller.signal);
    const { view } = request;
    const draft = view && draftFor(file);
    const loading = view
      ? loadSharedPack(draft ? choiceOf(draft) : choiceOf(view), fetchPack).then((pack) => ({
          pack,
          reset: draft ? [] : sharedRefused(view, pack),
        }))
      : loadPack(file, sheet, fingerprint, fetchPack);
    loading
      .then(({ pack, reset }) => {
        if (controller.signal.aborted) return;
        setLoad({ key, pack, reset, error: null });
        onSettled();
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const failure =
          error instanceof ApiError ? { code: error.code, message: error.message } : { code: null, message: "" };
        setLoad({ key, pack: null, reset: [], error: failure });
        onSettled();
      });
    return () => controller.abort();
  }, [file, sheet, overrides, fingerprint, onSettled, request, key]);

  // Other keys or measures: the old dashboard stays until the new pack is here.
  const rebuild = useRef<AbortController | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  useEffect(() => () => rebuild.current?.abort(), [key]);
  const cancelChoice = useCallback(() => rebuild.current?.abort(), []);
  const applyChoice = async (choice: Choice): Promise<Rebuilt> => {
    rebuild.current?.abort();
    const controller = new AbortController();
    rebuild.current = controller;
    setRebuilding(true);
    try {
      const pack = await dashboardPack(file, { sheet, overrides, ...choice }, controller.signal);
      if (controller.signal.aborted) return null;
      // a shared view keeps its columns in the draft until it is kept
      if (!shared) rememberChoice(file, sheet, choice);
      setLoad((l) => (l?.key === key ? { key, pack, reset: [], error: null } : l));
      return { pack };
    } catch (error) {
      if (controller.signal.aborted) return null;
      return { error: error instanceof ApiError ? errorText(t, error.code, error.message) : d.buildFailed };
    } finally {
      if (rebuild.current === controller) setRebuilding(false);
    }
  };

  const current = load && load.key === key ? load : null;
  const source = useMemo(() => ({ file, sheet, overrides }), [file, sheet, overrides]);
  const sharedSource = useMemo(() => shared && { view: shared, file }, [shared, file]);
  if (current?.error) {
    const message =
      current.error.code === null ? d.buildFailed : errorText(t, current.error.code, current.error.message);
    return (
      <div role="alert" className="mt-3 border border-warn/60 px-4 py-3">
        <p className="font-medium text-warn">{d.buildFailed}</p>
        {message !== d.buildFailed && <p className="mt-1 text-fg-soft">{message}</p>}
        <button type="button" className="btn-secondary mt-3" onClick={() => setRequest({ view: shared })}>
          {t.common.retry}
        </button>
      </div>
    );
  }
  if (!current?.pack) {
    return (
      <p aria-live="polite" className="mt-3 text-small text-fg-soft">
        {d.building}
      </p>
    );
  }
  return (
    <Dashboard
      pack={current.pack}
      reset={current.reset}
      rebuilding={rebuilding}
      onChoice={applyChoice}
      onCancelChoice={cancelChoice}
      source={source}
      explore={explore}
      onPickExplore={onPickExplore}
      onClearExploreFilters={onClearExploreFilters}
      onOpenAsk={onOpenAsk}
      onAddColumn={onAddColumn}
      shared={sharedSource}
      onKept={(choice) => {
        rememberChoice(file, sheet, choice);
        onLeaveShared(true);
      }}
      onOwn={() => {
        dropDraft(file);
        onLeaveShared(false);
        // the new request unmounts the shared dashboard, so its edits and undo history end with it
        setRequest({ view: null });
      }}
    />
  );
}

/** Joined tables whose hint about dimensions was closed. */
const closedHints = new WeakSet<File>();
/** Ctrl+K offers at most this many "Use … as a dimension". */
const KEY_COMMANDS_MAX = 10;

type NoteDraft = { blockId: string; column: string | null; code: number | null; id: string | null; text: string };

function newId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Every code of a dimension a note or filter can point at (values, then Other). */
function codesOf(cube: PackCube, column: string): number[] {
  const index = cube.dimIndex.get(column);
  if (index === undefined) return [];
  const dim = cube.dims[index];
  const codes = dim.values.map((_, i) => i);
  if (dim.has_other) codes.push(dim.values.length);
  return codes;
}

function Dashboard({
  pack,
  reset,
  rebuilding,
  onChoice,
  onCancelChoice,
  source,
  explore,
  onPickExplore,
  onClearExploreFilters,
  onOpenAsk,
  onAddColumn,
  shared,
  onKept,
  onOwn,
}: {
  pack: DashboardPack;
  reset: string[];
  rebuilding: boolean;
  onChoice(choice: Choice): Promise<Rebuilt>;
  onCancelChoice(): void;
  source: DashboardSource;
  explore: ExploreResponse | null;
  onPickExplore(column: string, value: string): void;
  onClearExploreFilters(): void;
  onOpenAsk(): void;
  onAddColumn?: () => void;
  shared: SharedSource | null;
  /** The shared view is saved as the visitor's own, with these columns. */
  onKept(choice: Choice): void;
  onOwn(): void;
}) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const tools = t.tools;
  const cube = useMemo(() => prepareCube(pack.cube), [pack]);
  const { state, auto, dispatch, canUndo, canRedo, announcement, keep } = useDashboardState(pack, shared);
  const reduced = usePrefersReducedMotion();
  const [theme, setTheme] = useTheme();
  const { setLocale } = useLocale();
  const grid = useRef<HTMLDivElement>(null);
  const askInput = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [simFor, setSimFor] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ code: number; value: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<{ text: string; n: number } | null>(null);
  const [toolMessage, setToolMessage] = useState("");
  const dimsButton = useRef<HTMLButtonElement>(null);
  const measuresButton = useRef<HTMLButtonElement>(null);
  /** The open dialog about columns: what to compare, or what to measure. */
  const [choosing, setChoosing] = useState<keyof Choice | null>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [hintClosed, setHintClosed] = useState(() => closedHints.has(source.file));

  const slice = sliceOf(state);
  const filtered = Object.keys(slice.where).length > 0 || slice.time !== null;
  const visible = state.blocks.filter((b) => !b.hidden);
  const hidden = state.blocks.filter((b) => b.hidden);
  const cubeBlocks = visible.filter((b) => !isPinId(b.id));
  const pins = new Map(state.pins.map((p) => [p.id, p]));
  const pairOf = (id: string) => {
    const parts = blockParts(pack, id);
    return parts.type === "association"
      ? pack.associations.find((a) => a.a === parts.measure && a.b === parts.second)
      : undefined;
  };
  const hasAssociation = cubeBlocks.some((b) => pairOf(b.id) !== undefined);
  const assoc = useAssociation(source, cube, slice, pack.facts.grain, hasAssociation);
  const assocOf = (id: string) => {
    const pair = pairOf(id);
    return assoc.status === "ready" && assoc.explore && pair ? pairRho(assoc.explore, pair) : null;
  };
  const views = new Map(cubeBlocks.map((b) => [b.id, blockView(pack, cube, b, state)]));
  const texts = new Map(
    cubeBlocks.map((b) => {
      const view = views.get(b.id)!;
      return [b.id, blockText(t, locale, pack, cube, b, view.slice, assocOf(b.id), view.parts)];
    }),
  );
  const clauses = toClauses(cube, slice, pack.facts.grain);
  const pinText = (pin: Pin): BlockText => ({
    title: pin.question,
    why: "",
    source: fill(tools.pinSource, {
      filters: pin.clauses.length > 0 ? pin.clauses.map(describeFilter).join(" · ") : tools.allRows,
    }),
    words: [],
    empty: false,
    allRows: false,
  });
  const textOf = (block: BlockState): BlockText => {
    const pin = pins.get(block.id);
    if (pin) return pinText(pin);
    return texts.get(block.id) ?? blockText(t, locale, pack, cube, block, slice);
  };

  const head = headlineFinding(
    pack,
    cube,
    slice,
    cubeBlocks.map((b) => b.id),
  );
  const headline = head ? (texts.get(head.blockId)?.title ?? t.findings.empty) : t.findings.empty;
  const summary = cubeBlocks
    .filter((b) => b.id !== head?.blockId)
    .map((b) => texts.get(b.id)!)
    .filter((x) => !x.empty)
    .slice(0, 3)
    .map((x) => ({ text: x.title, words: x.words }));
  const isAuto = isAutoLayout(state, auto);
  const visibleIds = visible.map((b) => b.id);
  const moveTo = (id: string, slot: number) => {
    const to = visibleToFull(state.blocks, id, slot);
    if (to !== -1) dispatch({ type: "move", id, to });
  };
  const dnd = useDragReorder(grid, visibleIds, moveTo);
  useFlip(grid, visibleIds, reduced);
  const said = announcement
    ? fill(announcement.redo ? d.redone : d.undone, { action: d.changes[announcement.kind] })
    : "";

  const labelOf = useCallback(
    (column: string, code: number) => {
      const index = cube.dimIndex.get(column);
      return index === undefined ? String(code) : labelText(t, locale, cube.dims[index], code, pack.facts.grain);
    },
    [cube, t, locale, pack.facts.grain],
  );

  // notes: anchored to a block and, optionally, one code of a column
  const blockIds = new Set(state.blocks.map((b) => b.id));
  const anchored = (note: Note) =>
    blockIds.has(note.blockId) &&
    (note.code === null ||
      (note.column !== null && cube.dimIndex.has(note.column) && codesOf(cube, note.column).concat(-1).includes(note.code)));
  const looseNotes = state.notes.filter((n) => !anchored(n));
  const notesOf = (blockId: string) => state.notes.filter((n) => n.blockId === blockId && anchored(n));
  const noteAbout = (note: Note) =>
    note.code === null || note.column === null ? null : `${note.column} = ${labelOf(note.column, note.code)}`;
  const notedFor = (blockId: string) => (column: string) =>
    new Set(notesOf(blockId).filter((n) => n.column === column && n.code !== null).map((n) => n.code as number));
  const noteTargets = (blockId: string, column: string | null): NoteTarget[] => [
    { code: null, label: tools.noteWhole },
    ...(column === null ? [] : codesOf(cube, column).map((code) => ({ code, label: labelOf(column, code) }))),
  ];
  const startNote = (blockId: string, column: string | null, code: number | null) =>
    setNoteDraft({ blockId, column, code, id: null, text: "" });
  const saveNote = (draft: NoteDraft, code: number | null, text: string) => {
    if (draft.id === null)
      dispatch({
        type: "addNote",
        note: { id: newId("n"), blockId: draft.blockId, column: code === null ? null : draft.column, code, text },
      });
    else dispatch({ type: "editNote", id: draft.id, text });
    setNoteDraft(null);
  };

  const sectionOf = (id: string) =>
    grid.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`) ?? null;
  const goToBlock = (id: string) => {
    requestAnimationFrame(() => {
      const el = sectionOf(id);
      if (!el) return;
      el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
      el.focus({ preventScroll: true });
      setFlash(id);
      window.setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
    });
  };
  const withTransition = (update: () => void) => {
    if (!reduced && typeof document.startViewTransition === "function") document.startViewTransition(() => flushSync(update));
    else update();
  };
  const openZoom = (id: string) => withTransition(() => setZoom(id));
  const closeZoom = () => {
    const id = zoom;
    withTransition(() => setZoom(null));
    if (id) requestAnimationFrame(() => sectionOf(id)?.focus());
  };
  const savePng = (id: string, title: string) => {
    const el = sectionOf(id);
    if (!el) return;
    setToolMessage("");
    downloadBlockPng(el, pngFilename(pack.facts.filename, title)).catch(() => setToolMessage(tools.pngFailed));
  };
  const askFrom = (text: string) => {
    setIncoming((prev) => ({ text, n: (prev?.n ?? 0) + 1 }));
    requestAnimationFrame(() => {
      askInput.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
      askInput.current?.focus({ preventScroll: true });
    });
  };
  const onPin = (pin: Omit<Pin, "id">) => {
    const block = queryToBlock(pack, pin.query);
    if (block) {
      dispatch({ type: "addBlock", id: block.id, agg: block.agg });
      setToolMessage(tools.pinFollows);
      goToBlock(block.id);
    } else {
      const id = newId(PIN_PREFIX);
      dispatch({ type: "addPin", pin: { ...pin, id } });
      setToolMessage(tools.pinFixed);
      goToBlock(id);
    }
  };
  const openPalette = () => {
    // one dialog at a time
    if (presenting || choosing !== null || shareOpen || paletteOpen) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPaletteOpen(true);
  };
  const closePalette = () => setPaletteOpen(false);
  // read when a dialog closes, so a palette command can still redirect it
  const toOpener = () => opener.current;
  const toDims = () => dimsButton.current;
  const toMeasures = () => measuresButton.current;
  const toShare = () => shareButton.current;
  const present = () => setPresenting(true);
  const spareOptions = (pack.key_options ?? []).filter((option) => !currentKeys(pack).includes(option.column));
  const canChoose = (pack.key_options ?? []).length > 0;
  const joined = joinFor(source.file) !== undefined;
  const joinHint = joined && pack.keys_source !== "user" && spareOptions.length > 0;
  const dropped = pack.keys_source === "user" ? pack.cube.dropped_dimensions : [];
  const spareMeasures = (pack.measure_options ?? []).filter((option) => !packMeasures(pack).includes(option.column));
  const canMeasure = canChooseMeasures(pack);
  const leftOut = measuresLeftOut(pack);
  const openChoice = (part: keyof Choice) => {
    if (presenting) return;
    // the dialog is about the whole page, and a zoomed block covers it
    setZoom(null);
    setChoiceError(null);
    setChoosing(part);
  };
  const openDims = () => openChoice("keys");
  const openMeasures = () => openChoice("measures");
  const closeChoice = () => {
    onCancelChoice();
    setChoosing(null);
  };
  const sample = SAMPLES.find((s) => s.id === sampleFor(source.file))?.id ?? null;
  const openShare = () => {
    setZoom(null);
    setShareOpen(true);
  };
  /** Another choice for one part; the other part stays as it is. */
  const changeChoice = async (part: keyof Choice, columns: string[] | null) => {
    setChoiceError(null);
    setToolMessage("");
    const result = await onChoice({ keys: chosenKeys(pack), measures: chosenMeasures(pack), [part]: columns });
    if (result === null) return;
    if ("error" in result) {
      setChoiceError(result.error);
      setToolMessage(result.error);
      return;
    }
    // these point at blocks and bars of the old pack
    setZoom(null);
    setSimFor(null);
    setGhost(null);
    setChoosing(null);
    // a frame later: a live region does not speak while the page is inert
    const done =
      part === "keys"
        ? fill(d.dimensionsDone, { columns: packKeys(result.pack).join(", ") })
        : fill(d.measuresDone, { columns: packMeasures(result.pack).join(", ") });
    requestAnimationFrame(() => setToolMessage(done));
  };
  const closeHint = () => {
    closedHints.add(source.file);
    setHintClosed(true);
    dimsButton.current?.focus();
  };
  const closePresentation = useCallback(() => setPresenting(false), []);
  const latestOpen = useRef(openPalette);
  useEffect(() => {
    latestOpen.current = openPalette;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        latestOpen.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // a zoomed block or the presentation covers the page: no page scroll behind it
  useEffect(() => {
    if (zoom === null && !presenting) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [zoom, presenting]);

  const simOk = (block: BlockState) => {
    const view = views.get(block.id);
    return (
      view !== undefined &&
      view.parts.type === "rank_bars" &&
      block.agg === "mean" &&
      view.parts.measure !== null &&
      view.parts.dimension !== null &&
      !texts.get(block.id)?.empty
    );
  };

  const paletteItems = (query: string): PaletteItem[] => {
    const items: PaletteItem[] = [
      { id: "a:present", group: "actions", label: tools.present, run: present },
      { id: "a:pdf", group: "actions", label: tools.pdf, run: () => window.print() },
      { id: "a:theme", group: "actions", label: tools.theme, run: () => setTheme(theme === "dark" ? "light" : "dark") },
      ...(["en", "es", "fr"] as Locale[])
        .filter((l) => l !== locale)
        .map((l) => ({
          id: `a:lang:${l}`,
          group: "actions" as const,
          label: fill(tools.language, { language: LOCALE_NAMES[l] }),
          run: () => setLocale(l),
        })),
    ];
    // while other columns load, the state is still that of the old ones
    if (!rebuilding) items.splice(1, 0, { id: "a:share", group: "actions", label: t.share.command, run: openShare });
    if (canChoose) items.push({ id: "a:dims", group: "actions", label: d.chooseDimensions, run: openDims });
    if (canMeasure) items.push({ id: "a:measures", group: "actions", label: d.chooseMeasures, run: openMeasures });
    if (onAddColumn) items.push({ id: "a:column", group: "actions", label: t.calculated.command, run: onAddColumn });
    for (const { column } of spareOptions.slice(0, KEY_COMMANDS_MAX))
      items.push({
        id: `k:${column}`,
        group: "actions",
        label: fill(d.useAsDimension, { column }),
        run: () => {
          opener.current = dimsButton.current;
          void changeChoice("keys", replaceLast(currentKeys(pack), column, roomFor(pack)));
        },
      });
    if (canUndo) items.push({ id: "a:undo", group: "actions", label: d.undo, run: () => dispatch({ type: "undo" }) });
    if (canRedo) items.push({ id: "a:redo", group: "actions", label: d.redo, run: () => dispatch({ type: "redo" }) });
    if (!isAuto) items.push({ id: "a:restore", group: "actions", label: d.restore, run: () => dispatch({ type: "restore" }) });
    if (filtered || state.drill)
      items.push({ id: "a:clear", group: "actions", label: tools.clearAll, run: () => dispatch({ type: "clearFilters" }) });
    for (const block of cubeBlocks)
      if (simOk(block))
        items.push({
          id: `a:sim:${block.id}`,
          group: "actions",
          label: fill(tools.simulateFor, { title: textOf(block).title }),
          run: () => {
            setSimFor(block.id);
            goToBlock(block.id);
          },
        });
    for (const block of visible)
      items.push({
        id: `b:${block.id}`,
        group: "blocks",
        label: fill(tools.goTo, { title: textOf(block).title }),
        run: () => goToBlock(block.id),
      });
    for (const block of hidden)
      items.push({
        id: `b:${block.id}`,
        group: "blocks",
        label: fill(tools.goTo, { title: textOf(block).title }),
        run: () => {
          dispatch({ type: "addBlock", id: block.id });
          goToBlock(block.id);
        },
      });
    const time = cube.dims[0]?.kind === "time" ? cube.dims[0].column : null;
    for (const dim of cube.dims) {
      if (dim.column === time) continue;
      for (const code of codesOf(cube, dim.column)) {
        const on = (state.where[dim.column] ?? []).includes(code);
        items.push({
          id: `v:${dim.column}:${code}`,
          group: "values",
          label: fill(on ? tools.unfilterBy : tools.filterBy, { column: dim.column, value: labelOf(dim.column, code) }),
          run: () => dispatch({ type: "toggleFilter", column: dim.column, code }),
        });
      }
    }
    const shown = new Set(visibleIds);
    for (const id of addableBlocks(pack)) {
      if (shown.has(id)) continue;
      const parts = parseCandidate(id);
      const label =
        parts.type === "rank_bars"
          ? fill(tools.addRank, { measure: parts.measure ?? "", dimension: parts.dimension ?? "" })
          : parts.type === "share"
            ? fill(tools.addShare, { dimension: parts.dimension ?? "" })
            : parts.measure === null
              ? tools.addTrendRows
              : fill(tools.addTrend, { measure: parts.measure });
      items.push({
        id: `add:${id}`,
        group: "add",
        label,
        run: () => {
          dispatch({ type: "addBlock", id });
          goToBlock(id);
        },
      });
    }
    for (const { column } of canMeasure ? spareMeasures : [])
      items.push({
        id: `m:${column}`,
        group: "add",
        label: fill(d.useAsMeasure, { column }),
        run: () => {
          opener.current = measuresButton.current;
          void changeChoice("measures", measuresWith(pack, column));
        },
      });
    const question = query.trim();
    if (question !== "")
      items.push({ id: "ask", group: "ask", label: fill(tools.askThis, { question }), run: () => askFrom(question) });
    return items;
  };

  const chartFor = (block: BlockState) => {
    const pin = pins.get(block.id);
    if (pin) return <PinBody pin={pin} source={source} onOpenAsk={onOpenAsk} />;
    const view = views.get(block.id)!;
    return (
      <BlockChart
        pack={pack}
        cube={cube}
        block={block}
        view={view}
        state={state}
        title={texts.get(block.id)!.title}
        explore={explore}
        association={{ status: assoc.status, value: assocOf(block.id) }}
        source={source}
        dispatch={dispatch}
        notedFor={notedFor(block.id)}
        onNote={(column, code) => startNote(block.id, column, code)}
        ghost={simFor === block.id ? ghost : null}
      />
    );
  };

  const slides: Slide[] = presenting
    ? [
        {
          key: "intro",
          title: headline,
          why: summary.map((x) => x.text).join(" "),
          body: <KpiStrip pack={pack} cube={cube} slice={slice} filtered={filtered} />,
        },
        ...visible.map((block) => {
          const text = textOf(block);
          return {
            key: block.id,
            title: text.title,
            why: text.why,
            body: text.empty ? <p className="dv-block__empty">{d.emptyBlock}</p> : chartFor(block),
            notes: <NoteList notes={notesOf(block.id)} about={noteAbout} />,
            source: text.source,
          };
        }),
      ]
    : [];

  return (
    <HoverProvider>
      <div className="dv-page" aria-busy={rebuilding}>
        <p className="dv-print-only">{fill(tools.printTitle, { file: pack.facts.filename })}</p>
        <p className="text-small text-fg-mute tabular-nums">
          {fill(d.facts, {
            rows: formatCount(pack.facts.rows, locale),
            columns: formatCount(pack.facts.columns, locale),
          })}
        </p>
        {shared && (
          <SharedBanner
            filename={pack.facts.filename}
            fingerprint={pack.facts.fingerprint}
            busy={rebuilding}
            onKeep={() => {
              keep();
              onKept(choiceOf(state));
              setToolMessage(t.share.kept);
            }}
            onOwn={onOwn}
          />
        )}
        {reset.length > 0 && (
          <p role="status" className="dv-keynote" data-no-print>
            {fill(d.keysReset, { columns: reset.join(", ") })}
          </p>
        )}
        <Headline
          headline={headline}
          summary={summary}
          selected={(column, code) => (state.where[column] ?? []).includes(code)}
          onPick={(column, code) => dispatch({ type: "toggleFilter", column, code })}
        />
        <div className="dv-toolbar" data-no-print>
          <button
            type="button"
            className="btn-secondary dv-toolbtn dv-toolbtn--search"
            aria-keyshortcuts="Control+K"
            aria-haspopup="dialog"
            onClick={openPalette}
          >
            {tools.paletteButton}
            <kbd aria-hidden="true">Ctrl K</kbd>
          </button>
          <button
            type="button"
            className="btn-secondary dv-toolbtn"
            onClick={(event) => {
              opener.current = event.currentTarget;
              present();
            }}
          >
            {tools.present}
          </button>
          <button
            ref={shareButton}
            type="button"
            className="btn-secondary dv-toolbtn"
            aria-haspopup="dialog"
            disabled={rebuilding}
            onClick={openShare}
          >
            {t.share.button}
          </button>
          {canChoose && (
            <button
              ref={dimsButton}
              type="button"
              className="btn-secondary dv-toolbtn"
              aria-haspopup="dialog"
              onClick={openDims}
            >
              {d.dimensions}
            </button>
          )}
          {canMeasure && (
            <button
              ref={measuresButton}
              type="button"
              className="btn-secondary dv-toolbtn"
              aria-haspopup="dialog"
              onClick={openMeasures}
            >
              {d.measures}
            </button>
          )}
          {onAddColumn && (
            <button type="button" className="btn-secondary dv-toolbtn" onClick={onAddColumn}>
              {t.calculated.button}
            </button>
          )}
          <button type="button" className="btn-secondary dv-toolbtn" onClick={() => window.print()}>
            {tools.pdf}
          </button>
          <button
            type="button"
            className="btn-secondary dv-toolbtn"
            disabled={!canUndo}
            aria-keyshortcuts="Control+Z"
            onClick={() => dispatch({ type: "undo" })}
          >
            {d.undo}
          </button>
          <button
            type="button"
            className="btn-secondary dv-toolbtn"
            disabled={!canRedo}
            aria-keyshortcuts="Control+Y"
            onClick={() => dispatch({ type: "redo" })}
          >
            {d.redo}
          </button>
          <p className="dv-toolbar__said" aria-live="polite">
            <span key={announcement?.n}>{said}</span>
            {rebuilding && choosing === null && <span className="dv-toolbar__msg">{d.building}</span>}
            {toolMessage && <span className="dv-toolbar__msg">{toolMessage}</span>}
          </p>
        </div>
        <FilterBar pack={pack} cube={cube} state={state} dispatch={dispatch} />
        {dropped.length > 0 && (
          <p role="status" className="dv-keynote" data-no-print>
            {fill(d.keysDropped, { columns: dropped.join(", ") })}
          </p>
        )}
        {joinHint && !hintClosed && (
          <div className="dv-keynote" data-no-print>
            <p>{d.joinHint}</p>
            <button type="button" className="link-quiet" aria-haspopup="dialog" onClick={openDims}>
              {d.joinHintAction}
            </button>
            <button type="button" className="dv-keynote__close" aria-label={d.joinHintClose} onClick={closeHint}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        )}
        {leftOut && (
          <div className="dv-keynote" data-no-print>
            <p>
              {fill(d.measuresLeftOut, {
                used: formatCount(leftOut.used, locale),
                total: formatCount(leftOut.total, locale),
              })}
            </p>
            <button type="button" className="link-quiet" aria-haspopup="dialog" onClick={openMeasures}>
              {d.measuresTitle}
            </button>
          </div>
        )}
        <KpiStrip pack={pack} cube={cube} slice={slice} filtered={filtered} />

        <div ref={grid} className="dv-grid" aria-label={d.blocks} role="region">
          {visible.map((block, index) => {
            const pin = pins.get(block.id);
            const view = views.get(block.id);
            const text = textOf(block);
            const drag = dnd.drag;
            const rest = drag ? visibleIds.filter((id) => id !== drag.id) : [];
            const dragClass = !drag
              ? ""
              : drag.id === block.id
                ? "is-dragging"
                : drag.slot !== drag.from && rest[drag.slot] === block.id
                  ? "is-drop-before"
                  : drag.slot !== drag.from && drag.slot === rest.length && rest[rest.length - 1] === block.id
                    ? "is-drop-after"
                    : "";
            const type = view?.parts.type;
            const column = view?.column ?? null;
            const extra: MenuItem[] = [
              ...(zoom === block.id ? [] : [{ key: "zoom", label: tools.zoom, run: () => openZoom(block.id) }]),
              { key: "png", label: tools.png, run: () => savePng(block.id, text.title) },
              { key: "note", label: tools.addNote, run: () => startNote(block.id, column, null) },
              ...(simOk(block) && simFor !== block.id
                ? [{ key: "sim", label: tools.simulate, run: () => setSimFor(block.id) }]
                : []),
            ];
            const draft = noteDraft?.blockId === block.id ? noteDraft : null;
            const sim = simFor === block.id && simOk(block) && view ? view : null;
            return (
              <BlockFrame
                key={block.id}
                block={block}
                text={text}
                dispatch={dispatch}
                first={index === 0}
                last={index === visible.length - 1}
                aggOk={!pin && (type === "rank_bars" || (type === "trend" && view?.parts.measure !== null))}
                onMove={(delta) => moveTo(block.id, index + delta)}
                handle={dnd.enabled ? dnd.handle(block.id) : null}
                dragClass={dragClass}
                extra={extra}
                removable={state.custom.includes(block.id) || pin !== undefined}
                zoomed={zoom === block.id}
                onCloseZoom={closeZoom}
                flash={flash === block.id}
                after={
                  <>
                    {sim && sim.parts.measure && sim.parts.dimension && (
                      <Simulator
                        cube={cube}
                        slice={sim.slice}
                        measure={sim.parts.measure}
                        dimension={sim.parts.dimension}
                        groups={rankFinding(cube, sim.slice, sim.parts.measure, sim.parts.dimension, "mean").groups}
                        bounds={{
                          min: pack.extras[sim.parts.measure]?.min ?? null,
                          max: pack.extras[sim.parts.measure]?.max ?? null,
                        }}
                        label={(code) => labelOf(sim.parts.dimension!, code)}
                        onGhost={setGhost}
                        onClose={() => setSimFor(null)}
                      />
                    )}
                    <NoteList
                      notes={notesOf(block.id)}
                      about={noteAbout}
                      onEdit={(note) =>
                        setNoteDraft({ blockId: block.id, column: note.column, code: note.code, id: note.id, text: note.text })
                      }
                      onDelete={(note) => dispatch({ type: "deleteNote", id: note.id })}
                    />
                    {draft && (
                      <NoteEditor
                        key={`${draft.id ?? "new"}:${draft.code ?? "all"}`}
                        targets={draft.id === null ? noteTargets(block.id, draft.column) : []}
                        initialCode={draft.code}
                        initialText={draft.text}
                        onSave={(code, text) => saveNote(draft, draft.id === null ? code : draft.code, text)}
                        onCancel={() => setNoteDraft(null)}
                      />
                    )}
                  </>
                }
              >
                {chartFor(block)}
              </BlockFrame>
            );
          })}
        </div>

        {looseNotes.length > 0 && (
          <section className="dv-hidden" aria-labelledby="dv-loose-title">
            <h3 id="dv-loose-title" className="text-small font-semibold text-fg-soft">
              {tools.looseNotes}
            </h3>
            <p className="text-small text-fg-mute">{tools.looseHint}</p>
            <NoteList
              notes={looseNotes}
              about={() => null}
              title={tools.looseNotes}
              onDelete={(note) => dispatch({ type: "deleteNote", id: note.id })}
            />
          </section>
        )}
        {hidden.length > 0 && (
          <section className="dv-hidden" aria-label={d.hiddenBlocks} data-no-print>
            <h3 className="text-small font-semibold text-fg-soft">{d.hiddenBlocks}</h3>
            <ul className="mt-2 flex flex-col gap-1">
              {hidden.map((block) => (
                <li key={block.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-small text-fg-soft">{textOf(block).title}</span>
                  <button
                    type="button"
                    className="link-quiet text-small"
                    onClick={() => dispatch({ type: "show", id: block.id })}
                  >
                    {d.show}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!isAuto && (
          <button
            type="button"
            className="link-quiet mt-4 text-small"
            data-no-print
            onClick={() => dispatch({ type: "restore" })}
          >
            {d.restore}
          </button>
        )}

        <AskDock
          ref={askInput}
          source={source}
          clauses={clauses}
          columns={explore?.profile.columns ?? null}
          incoming={incoming}
          onPin={onPin}
          onOpenAsk={onOpenAsk}
        />

        {explore && (
          <section className="dv-about" aria-labelledby="dv-about-title" data-no-print>
            <h3 id="dv-about-title" className="text-lg font-semibold">
              {d.about}
            </h3>
            {explore.filters.length === 0 ? (
              <div className="mt-3">
                <OverviewPage data={explore} filters={[]} onPick={onPickExplore} onClear={onClearExploreFilters} />
              </div>
            ) : (
              <p className="mt-2 text-small text-fg-soft">
                {d.aboutFiltered}{" "}
                <button type="button" className="link-quiet" onClick={onClearExploreFilters}>
                  {d.clearExploreFilters}
                </button>
              </p>
            )}
          </section>
        )}
        {paletteOpen && (
          <CommandPalette items={paletteItems} onAsk={askFrom} onClose={closePalette} returnFocus={toOpener} />
        )}
        {choosing === "keys" && (
          <DimensionsDialog
            pack={pack}
            busy={rebuilding}
            error={choiceError}
            onApply={(columns) => void changeChoice("keys", columns)}
            onClose={closeChoice}
            returnFocus={toDims}
          />
        )}
        {choosing === "measures" && (
          <MeasuresDialog
            pack={pack}
            busy={rebuilding}
            error={choiceError}
            onApply={(columns) => void changeChoice("measures", columns)}
            onClose={closeChoice}
            returnFocus={toMeasures}
          />
        )}
        {shareOpen && (
          <ShareDialog
            pack={pack}
            overrides={source.overrides}
            calculated={calculatedFor(source.file)}
            state={state}
            sample={sample}
            joined={joined}
            onClose={() => setShareOpen(false)}
            returnFocus={toShare}
          />
        )}
        {presenting && <Presentation slides={slides} onClose={closePresentation} returnFocus={toOpener} />}
      </div>
    </HoverProvider>
  );
}
