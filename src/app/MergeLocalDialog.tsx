/**
 * Second device (FR-ACC-02, spec "First sign-in on a device", step 3): the account already has data, so the user
 * chooses to merge this device's playbook into it or leave it out. Closing without a choice changes nothing; the
 * question comes back on the next start.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { SpaceId } from '@/domain/spaces';
import { t } from '@/i18n/vi';
import type { ApiClient } from '@/sync/apiClient';
import { migrateLocalToPersonal, type MigrationResult } from '@/sync/firstSignIn';

export interface MergeLocalDialogProps {
  api: ApiClient;
  personalSpaceId: SpaceId;
  onDone: (result: MigrationResult | null) => void;
}

export function MergeLocalDialog({ api, personalSpaceId, onDone }: MergeLocalDialogProps): JSX.Element {
  const s = t.account.mergeLocal;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const choose = async (choice: 'merge' | 'drop'): Promise<void> => {
    setBusy(true);
    setFailed(false);
    try {
      onDone(await migrateLocalToPersonal({ api, personalSpaceId, choice }));
    } catch (e) {
      console.warn('migrateLocalToPersonal failed', e);
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Dialog open title={s.title} onClose={() => !busy && onDone(null)}>
      <p className="mb-4 text-sm">{s.message}</p>
      {failed ? (
        <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-300">
          {s.failed}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={busy} onClick={() => void choose('drop')}>
          {s.drop}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void choose('merge')}>
          {s.merge}
        </Button>
      </div>
    </Dialog>
  );
}
