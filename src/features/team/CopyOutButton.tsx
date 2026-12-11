/**
 * "Nhân bản về của tôi" (FR-TEAM-06): copies a team record and what it needs into the personal space (mode 'new',
 * matched dependencies reused), switches to the personal space and opens the copy. Shown on any team record, not
 * only read-only ones; renders nothing outside a team or without a personal space.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, type ButtonSize } from '@/components/ui';
import { setActiveSpaceId } from '@/db/activeSpace';
import { copyRecord } from '@/db/repos/copy';
import type { RecordRef } from '@/domain/copy';
import { t } from '@/i18n/vi';
import { CopySpacesProvider, pathOf, useCopySpaces } from './copySpaces';

export interface CopyOutButtonProps {
  root: RecordRef;
  'data-testid'?: string;
  size?: ButtonSize;
  /** Runs first, e.g. flush the editor's pending auto-save so the copy has the latest content. */
  before?: () => Promise<void>;
  /** Show the button disabled while the spaces load (where a team record is certain, e.g. the read-only banner). */
  showWhileLoading?: boolean;
}

/** Reads the spaces from the page's CopySpacesProvider, or its own when there is none. */
export function CopyOutButton(props: CopyOutButtonProps): JSX.Element {
  return (
    <CopySpacesProvider>
      <CopyOut {...props} />
    </CopySpacesProvider>
  );
}

function CopyOut({
  root,
  'data-testid': testId = 'btn-copy-out',
  size = 'sm',
  before,
  showWhileLoading = false,
}: CopyOutButtonProps): JSX.Element | null {
  const { active, personal, loading } = useCopySpaces();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (loading && showWhileLoading) {
    return (
      <Button size={size} data-testid={testId} disabled>
        {t.team.copy.copyOut}
      </Button>
    );
  }
  if (active?.kind !== 'team' || personal === undefined) return null;

  const run = async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      await before?.();
      const { targetId } = await copyRecord({ root, from: active.id, to: personal.id, mode: 'new' });
      setActiveSpaceId(personal.id);
      navigate(pathOf(root.kind, targetId));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <>
      <Button size={size} data-testid={testId} disabled={busy} onClick={() => void run()}>
        {t.team.copy.copyOut}
      </Button>
      {failed ? (
        <span role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t.team.copy.copyOutFailed}
        </span>
      ) : null}
    </>
  );
}
