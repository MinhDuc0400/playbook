/**
 * "Đưa vào đội" (FR-TEAM-05, spec "Copy rules"): copies a personal play, matchup or install and what it needs into
 * a team. Steps: pick a team (the picker shows even with one team); when the team already holds a match the user
 * may write, ask "Cập nhật bản trong đội" / "Thêm bản mới"; a match the user may not write is not offered for
 * update (a new copy is added, with a notice). Afterwards the user stays in the personal space; the notice lists
 * records an update left as they were and links "Mở trong đội".
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { SpaceInfo } from '@/api/contract';
import { Button, Dialog, type ButtonSize } from '@/components/ui';
import { setActiveSpaceId } from '@/db/activeSpace';
import { checkCopy, copyRecord, type BlockedRecord } from '@/db/repos/copy';
import type { RecordRef } from '@/domain/copy';
import type { ID } from '@/domain/types';
import { t } from '@/i18n/vi';
import { CopySpacesProvider, pathOf, useCopySpaces } from './copySpaces';

type Step =
  | { kind: 'pick' }
  | { kind: 'working' }
  | { kind: 'ask'; team: SpaceInfo }
  | {
      kind: 'done';
      team: SpaceInfo;
      targetId: ID;
      updated: boolean;
      notWritable: boolean;
      blocked: BlockedRecord[];
    }
  | { kind: 'failed' };

const noop = (): void => undefined;

export interface CopyToTeamDialogProps {
  root: RecordRef;
  /** The personal space the record is in. */
  from: string;
  teams: SpaceInfo[];
  onClose: () => void;
  /** Runs before the copy is planned, e.g. flush a pending auto-save. */
  before?: () => Promise<void>;
}

export function CopyToTeamDialog({ root, from, teams, onClose, before }: CopyToTeamDialogProps): JSX.Element {
  const s = t.team.copy;
  const [step, setStep] = useState<Step>({ kind: 'pick' });

  const copy = async (team: SpaceInfo, mode: 'new' | 'update', notWritable: boolean): Promise<void> => {
    setStep({ kind: 'working' });
    try {
      const { targetId, blocked } = await copyRecord({ root, from, to: team.id, mode });
      setStep({ kind: 'done', team, targetId, updated: mode === 'update', notWritable, blocked });
    } catch {
      setStep({ kind: 'failed' });
    }
  };

  const pick = async (team: SpaceInfo): Promise<void> => {
    setStep({ kind: 'working' });
    try {
      await before?.();
      const check = await checkCopy(root, from, team.id);
      if (check.canUpdate) {
        setStep({ kind: 'ask', team });
        return;
      }
      await copy(team, 'new', check.topMatch !== undefined);
    } catch {
      setStep({ kind: 'failed' });
    }
  };

  const notice = 'rounded-md border px-3 py-2 text-sm';
  // a copy in flight is not cancelable: Escape and the backdrop do nothing until it ends
  return (
    <Dialog
      open
      onClose={step.kind === 'working' ? noop : onClose}
      title={step.kind === 'ask' ? s.askTitle : s.title}
    >
      <div className="flex flex-col gap-3" data-testid="copy-dialog">
        {step.kind === 'pick' ? (
          <>
            <p>{s.pickTeam}</p>
            <ul className="flex flex-col gap-1">
              {teams.map((team) => (
                <li key={team.id}>
                  <Button
                    className="w-full justify-start"
                    data-testid={`copy-team-${team.id}`}
                    onClick={() => void pick(team)}
                  >
                    {team.name}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {step.kind === 'working' ? <p role="status">{s.working}</p> : null}
        {step.kind === 'ask' ? (
          <>
            <p>{s.ask(step.team.name)}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button data-testid="copy-new" onClick={() => void copy(step.team, 'new', false)}>
                {s.addNew}
              </Button>
              <Button
                variant="primary"
                data-testid="copy-update"
                onClick={() => void copy(step.team, 'update', false)}
              >
                {s.update}
              </Button>
            </div>
          </>
        ) : null}
        {step.kind === 'done' ? (
          <>
            <p
              role="status"
              data-testid="copy-done"
              className={`${notice} border-green-400 bg-green-50 text-green-950 dark:border-green-700 dark:bg-green-950 dark:text-green-100`}
            >
              {step.updated ? s.updated(step.team.name) : s.copied(step.team.name)}{' '}
              <Link
                to={pathOf(root.kind, step.targetId)}
                data-testid="copy-open"
                className="font-medium text-blue-700 underline dark:text-blue-300"
                onClick={() => setActiveSpaceId(step.team.id)}
              >
                {s.open}
              </Link>
            </p>
            {step.notWritable ? (
              <p
                data-testid="copy-not-writable"
                className={`${notice} border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100`}
              >
                {s.notWritable}
              </p>
            ) : null}
            {step.blocked.length > 0 ? (
              <div
                data-testid="copy-blocked"
                className={`${notice} border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100`}
              >
                <p>{s.blocked}</p>
                <ul className="list-disc pl-5">
                  {step.blocked.map((b) => (
                    <li key={b.id}>{`${s.kinds[b.kind]}: ${b.name || s.unnamed}`}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
        {step.kind === 'failed' ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {s.failed}
          </p>
        ) : null}
        {step.kind !== 'working' ? (
          <div className="flex justify-end">
            <Button data-testid="copy-close" onClick={onClose}>
              {step.kind === 'done' || step.kind === 'failed' ? s.close : s.cancel}
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export interface CopyToTeamButtonProps {
  root: RecordRef;
  'data-testid'?: string;
  size?: ButtonSize;
  before?: () => Promise<void>;
}

/**
 * The "Đưa vào đội" button and its dialog; renders nothing outside the personal space or without a team. Reads the
 * spaces from the page's CopySpacesProvider, or its own when there is none.
 */
export function CopyToTeamButton(props: CopyToTeamButtonProps): JSX.Element {
  return (
    <CopySpacesProvider>
      <CopyToTeam {...props} />
    </CopySpacesProvider>
  );
}

function CopyToTeam({
  root,
  'data-testid': testId = 'btn-copy-in',
  size = 'sm',
  before,
}: CopyToTeamButtonProps): JSX.Element | null {
  const { active, teams } = useCopySpaces();
  const [open, setOpen] = useState(false);
  if (active?.kind !== 'personal' || teams.length === 0) return null;
  return (
    <>
      <Button size={size} data-testid={testId} onClick={() => setOpen(true)}>
        {t.team.copy.toTeam}
      </Button>
      {open ? (
        <CopyToTeamDialog
          root={root}
          from={active.id}
          teams={teams}
          onClose={() => setOpen(false)}
          before={before}
        />
      ) : null}
    </>
  );
}
