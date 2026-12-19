/** Freestyle save plan (FR-FS-10, D-81): per side, what a save can do. Pure TS. */
import { nanoid } from 'nanoid';
import { boardDiffers, playContent, type BoardSources, type PlaySource } from '@/domain/playContent';
import { suggestPlayNames } from '@/domain/playName';
import { stripMeta, type SpaceId, type Stored } from '@/domain/spaces';
import type { Play, Side } from '@/domain/types';
import { t } from '@/i18n/vi';

export type RowMode = 'edited' | 'unchanged' | 'fresh';
export type OverwriteBlock = 'otherSpace' | 'deleted' | 'notWritable' | null;

export interface SaveRow {
  side: Side;
  mode: RowMode;
  source?: PlaySource;
  block: OverwriteBlock;
  defaultName: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** 'Freestyle dd/MM HH:mm'. */
export function freestyleName(now: number): string {
  const d = new Date(now);
  return `${t.freestyle.boardName} ${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface SaveContext {
  activeSpaceId: SpaceId;
  /** The saved play the side came from, if it still exists in the active space. */
  original(side: Side): Play | undefined;
  canWrite(play: Play): boolean;
}

export function planSave(
  board: { offense: Play | null; defense: Play | null },
  sources: BoardSources,
  ctx: SaveContext,
  now: number,
  takenNames: string[],
): SaveRow[] {
  const rows: SaveRow[] = [];
  for (const side of ['offense', 'defense'] as const) {
    const play = board[side];
    if (!play || play.players.length === 0) continue;
    const source = sources[side];
    const mode: RowMode = !source ? 'fresh' : boardDiffers(source.baseline, play) ? 'edited' : 'unchanged';
    let block: OverwriteBlock = null;
    if (source) {
      const original = ctx.original(side);
      if (source.spaceId !== ctx.activeSpaceId) block = 'otherSpace';
      else if (!original) block = 'deleted';
      else if (!ctx.canWrite(original)) block = 'notWritable';
    }
    const defaultName =
      side === 'offense'
        ? (suggestPlayNames(play, takenNames)[0] ?? `${freestyleName(now)} · ${t.freestyle.sideOffense}`)
        : `${freestyleName(now)} · ${t.freestyle.sideDefense}`;
    rows.push({ side, mode, ...(source ? { source } : {}), block, defaultName });
  }
  return rows;
}

/** The original play with the board's content; id, name, tags, notes and createdAt stay. */
export function overwritten(original: Play, board: Play, now: number): Play {
  // Drop the original's optional content keys first: the board may have none of them.
  const rest: Partial<Play> = { ...original };
  for (const key of ['strength', 'strengthOverridden', 'progression', 'readPlan', 'alignTo'] as const)
    delete rest[key];
  return { ...(rest as Play), ...playContent(board), updatedAt: now };
}

/** A new record: no sync meta of the board (it lands in the active space), `freestyle` tag once. */
export function freshPlay(board: Play, name: string, now: number, idGen: () => string = nanoid): Play {
  const tags = board.tags.includes('freestyle') ? board.tags : [...board.tags, 'freestyle'];
  const plain = stripMeta(board as Stored<Play>);
  return { ...structuredClone(plain), id: idGen(), name, tags, createdAt: now, updatedAt: now };
}
