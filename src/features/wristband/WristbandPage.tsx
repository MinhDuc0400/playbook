/**
 * Wristband print page (FR-IO-09, D-56): pick offense plays (filtered by formation / tag / name), order them
 * (call numbers follow the order), set the layout, preview the pages at real size scaled to fit, export a PDF.
 * Picks and layout are remembered in Settings.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select, TextInput } from '@/components/ui';
import { usePlays, useSettings } from '@/db/hooks';
import type { ID, Play } from '@/domain/types';
import { facets, filterPlays } from '@/features/playbook/filterPlays';
import { t } from '@/i18n/vi';
import { exportWristbandPdf } from '@/lib/export/wristbandPdf';
import {
  clampLayout,
  CSS_PX_PER_MM,
  MAX_COLS,
  pageSizeMm,
  PAPERS,
  type NumberSize,
  type WristbandLayout,
} from './layout';
import { sheetLayout } from './WristbandSheet';
import { useWristband } from './useWristband';
import { WristbandSheet } from './WristbandSheet';

const tw = t.wristband;
const PAGE_GAP_PX = 16;

export default function WristbandPage(): JSX.Element {
  const plays = usePlays();
  const settings = useSettings();
  const saved = useWristband();

  // Local copies keep inputs responsive; every change is also saved.
  const [picks, setPicks] = useState<ID[] | null>(null);
  const [layout, setLayoutLocal] = useState<WristbandLayout | null>(null);
  useEffect(() => {
    if (!saved.ready || picks !== null) return;
    setPicks(saved.playIds);
    setLayoutLocal(saved.layout);
  }, [saved.ready, saved.playIds, saved.layout, picks]);

  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [q, setQ] = useState('');
  const [formation, setFormation] = useState('');
  const [tag, setTag] = useState('');

  const offense = useMemo(() => (plays ?? []).filter((p) => p.side === 'offense'), [plays]);
  const { formations, tags } = useMemo(() => facets(offense), [offense]);
  const visible = useMemo(
    () =>
      filterPlays(offense, {
        side: 'offense',
        formation: formation || undefined,
        tag: tag || undefined,
        q: q || undefined,
        sort: 'name',
      }),
    [offense, formation, tag, q],
  );
  const byId = useMemo(() => new Map(offense.map((p) => [p.id, p])), [offense]);

  if (!plays || !settings || picks === null || layout === null) {
    return <p className="p-6">{t.common.loading}</p>;
  }

  const picked: Play[] = picks.map((id) => byId.get(id)).filter((p): p is Play => p !== undefined);
  const setPicksSaved = (next: ID[]): void => {
    setPicks(next);
    saved.setPlayIds(next);
  };
  const setLayout = (next: WristbandLayout): void => {
    const l = clampLayout(next);
    setLayoutLocal(l);
    saved.setLayout(l);
  };
  const toggle = (id: ID): void =>
    setPicksSaved(picks.includes(id) ? picks.filter((x) => x !== id) : [...picks, id]);
  const move = (id: ID, by: -1 | 1): void => {
    const i = picks.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= picks.length) return;
    const next = picks.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    setPicksSaved(next);
  };
  const pickAll = (): void =>
    setPicksSaved([...picks, ...visible.map((p) => p.id).filter((id) => !picks.includes(id))]);

  // Rows follow the drawing (D-67): the same grid the sheet draws.
  const perPage = sheetLayout(picked, layout, settings.fields).grid.cells.length;
  const rows = Math.ceil(perPage / Math.min(clampLayout(layout).cols, perPage));
  const pageCount = Math.ceil(picked.length / perPage);
  const onExport = async (): Promise<void> => {
    setExporting(true);
    setExportError(false);
    try {
      const els = pageEls.current.slice(0, pageCount).filter((el): el is HTMLDivElement => el !== null);
      await exportWristbandPdf(els, layout);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-start">
      <aside className="w-full lg:w-80 lg:flex-none">
        {/* Locked while exporting: the pages being captured must not change under the export. */}
        <fieldset disabled={exporting} className="flex min-w-0 flex-col gap-4">
          <header>
            <h1 className="text-xl font-semibold">{tw.title}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">{tw.intro}</p>
          </header>

          <section className="flex flex-col gap-2" aria-label={tw.plays}>
            <h2 className="font-medium">{tw.plays}</h2>
            <TextInput
              label={tw.search}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              data-testid="wb-q"
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                label={tw.formation}
                value={formation}
                onChange={(e) => setFormation(e.target.value)}
                data-testid="wb-formation"
              >
                <option value="">{tw.all}</option>
                {formations.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </Select>
              <Select
                label={tw.tag}
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                data-testid="wb-tag"
              >
                <option value="">{tw.all}</option>
                {tags.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={pickAll} data-testid="wb-pick-all">
                {tw.pickAll}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setPicksSaved([])} data-testid="wb-clear">
                {tw.clear}
              </Button>
            </div>
            <ul className="max-h-64 overflow-auto rounded-md border border-slate-200 dark:border-slate-700">
              {visible.length === 0 && <li className="p-2 text-sm text-slate-500">{tw.none}</li>}
              {visible.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                    <input
                      type="checkbox"
                      checked={picks.includes(p.id)}
                      onChange={() => toggle(p.id)}
                      data-testid={`wb-pick-${p.id}`}
                    />
                    <span className="flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-slate-500">{p.formation}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col gap-2" aria-label={tw.picked}>
            <h2 className="font-medium">
              {tw.picked} ({picked.length})
            </h2>
            {picked.length === 0 && <p className="text-sm text-slate-500">{tw.pickedEmpty}</p>}
            <ol className="flex flex-col gap-1">
              {picked.map((p, i) => (
                <li
                  key={p.id}
                  data-testid={`wb-picked-${p.id}`}
                  className="flex items-center gap-2 rounded-md bg-slate-100 px-2 py-1 text-sm dark:bg-slate-800"
                >
                  <span className="w-6 text-right font-bold">{i + 1}</span>
                  <span className="flex-1 truncate">{p.name}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${tw.up}: ${p.name}`}
                    disabled={i === 0}
                    onClick={() => move(p.id, -1)}
                    data-testid={`wb-up-${p.id}`}
                  >
                    ↑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${tw.down}: ${p.name}`}
                    disabled={i === picked.length - 1}
                    onClick={() => move(p.id, 1)}
                    data-testid={`wb-down-${p.id}`}
                  >
                    ↓
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${tw.remove}: ${p.name}`}
                    onClick={() => toggle(p.id)}
                    data-testid={`wb-remove-${p.id}`}
                  >
                    ✕
                  </Button>
                </li>
              ))}
            </ol>
          </section>

          <LayoutPanel layout={layout} rows={rows} onChange={setLayout} />
        </fieldset>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3" aria-label={tw.preview}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-medium">{tw.preview}</h2>
          <span className="text-sm text-slate-500" data-testid="wb-summary">
            {tw.perPage(perPage, pageCount)}
          </span>
          <Button
            className="ml-auto"
            disabled={picked.length === 0 || exporting}
            onClick={() => void onExport()}
            data-testid="wb-export"
          >
            {exporting ? tw.exporting : tw.export}
          </Button>
          {exportError && (
            <p
              role="alert"
              className="w-full text-sm text-red-700 dark:text-red-400"
              data-testid="wb-export-error"
            >
              {tw.exportError}
            </p>
          )}
        </div>
        <ScaledPreview layout={layout} pageCount={pageCount}>
          <WristbandSheet
            plays={picked}
            layout={layout}
            fields={settings.fields}
            onPageRef={(i, el) => {
              pageEls.current[i] = el;
            }}
          />
        </ScaledPreview>
      </section>
    </div>
  );
}

function LayoutPanel({
  layout,
  rows,
  onChange,
}: {
  layout: WristbandLayout;
  /** Computed from the columns and the drawing (D-67); shown, not set. */
  rows: number;
  onChange: (l: WristbandLayout) => void;
}): JSX.Element {
  const set = <K extends keyof WristbandLayout>(k: K, v: WristbandLayout[K]): void =>
    onChange({ ...layout, [k]: v });
  return (
    <section className="flex flex-col gap-2" aria-label={tw.layout}>
      <h2 className="font-medium">{tw.layout}</h2>
      <div className="grid grid-cols-2 gap-2">
        <Select
          label={tw.paper}
          value={layout.paper}
          onChange={(e) => set('paper', e.target.value as WristbandLayout['paper'])}
          data-testid="wb-paper"
        >
          {PAPERS.map((p) => (
            <option key={p} value={p}>
              {p.toUpperCase()}
            </option>
          ))}
        </Select>
        <Select
          label={tw.orientation}
          value={layout.orientation}
          onChange={(e) => set('orientation', e.target.value as WristbandLayout['orientation'])}
          data-testid="wb-orientation"
        >
          <option value="portrait">{tw.portrait}</option>
          <option value="landscape">{tw.landscape}</option>
        </Select>
        <CountInput
          label={tw.cols}
          max={MAX_COLS}
          value={layout.cols}
          onCommit={(n) => set('cols', n)}
          testId="wb-cols"
        />
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{tw.rows}</span>
          <output data-testid="wb-rows" className="min-h-10 py-2 lg:min-h-0 lg:py-1">
            {tw.rowsAuto(rows)}
          </output>
        </div>
        <Select
          label={tw.numberSize}
          value={layout.numberSize}
          onChange={(e) => set('numberSize', e.target.value as NumberSize)}
          data-testid="wb-number-size"
        >
          {(['sm', 'md', 'lg'] as const).map((s) => (
            <option key={s} value={s}>
              {tw.sizes[s]}
            </option>
          ))}
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={layout.showName}
          onChange={(e) => set('showName', e.target.checked)}
          data-testid="wb-show-name"
        />
        {tw.showName}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={layout.cutLines}
          onChange={(e) => set('cutLines', e.target.checked)}
          data-testid="wb-cut-lines"
        />
        {tw.cutLines}
      </label>
    </section>
  );
}

/**
 * Whole-number input that can be emptied while typing: the text is local, a valid number is committed at once
 * (the layout clamps it), and leaving the field shows the committed value again.
 */
function CountInput({
  label,
  max,
  value,
  onCommit,
  testId,
}: {
  label: string;
  max: number;
  value: number;
  onCommit: (n: number) => void;
  testId: string;
}): JSX.Element {
  const [text, setText] = useState<string | null>(null);
  return (
    <TextInput
      label={label}
      type="number"
      min={1}
      max={max}
      value={text ?? String(value)}
      onChange={(e) => {
        const v = e.target.value;
        const n = Number(v);
        if (v === '' || !Number.isFinite(n)) return setText(v);
        const c = Math.min(max, Math.max(1, Math.round(n)));
        setText(c === n ? v : String(c));
        onCommit(c);
      }}
      onBlur={() => setText(null)}
      data-testid={testId}
    />
  );
}

/** Shows the real-size pages scaled down to the available width (the pages themselves stay unscaled). */
function ScaledPreview({
  layout,
  pageCount,
  children,
}: {
  layout: WristbandLayout;
  pageCount: number;
  children: React.ReactNode;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const page = pageSizeMm(layout.paper, layout.orientation);
  const pageW = page.w * CSS_PX_PER_MM;
  const pageH = page.h * CSS_PX_PER_MM;
  const scale = Math.min(1, Math.max(0.05, (width - 8) / pageW));
  const fullH = pageCount * pageH + Math.max(0, pageCount - 1) * PAGE_GAP_PX;
  return (
    <div
      ref={box}
      className="w-full overflow-hidden rounded-md bg-slate-200 p-1 dark:bg-slate-800"
      data-testid="wb-preview"
    >
      <div style={{ height: fullH * scale + 8, position: 'relative' }}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: pageW, padding: 4 }}>
          {children}
        </div>
      </div>
    </div>
  );
}
