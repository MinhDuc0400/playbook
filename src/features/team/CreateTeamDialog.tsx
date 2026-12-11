/** "Tạo đội" (FR-TEAM-01): name the team; on success it becomes the active space. */
import { useState, type FormEvent } from 'react';
import { Button, Dialog, TextInput } from '@/components/ui';
import { t } from '@/i18n/vi';
import type { AppApi } from '@/sync/apiClient';
import { enterSpace, errorText, TEAM_NAME_MAX, validTeamName } from './teamActions';

export interface CreateTeamDialogProps {
  open: boolean;
  onClose: () => void;
  api: AppApi;
  /** Called with the new team's id once it is the active space. */
  onCreated: (spaceId: string) => void;
}

export function CreateTeamDialog({ open, onClose, api, onCreated }: CreateTeamDialogProps): JSX.Element {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Set once the server created the team. A submit after "not ready" only retries entering it: createTeam is
   * never called twice from one dialog (no duplicate team).
   */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const valid = validTeamName(name);

  const close = (): void => {
    if (busy) return;
    setName('');
    setError(null);
    setCreatedId(null);
    onClose();
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if ((!valid && !createdId) || busy) return;
    setBusy(true);
    setError(null);
    try {
      let id = createdId;
      if (id === null && valid) {
        id = (await api.createTeam(valid)).id;
        setCreatedId(id);
      }
      if (id === null) return;
      if (!(await enterSpace(api, id))) {
        setError(t.team.errors.notReady);
        return;
      }
      setName('');
      setCreatedId(null);
      onClose();
      onCreated(id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={close} title={t.team.create.title}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        <TextInput
          label={t.team.create.name}
          value={name}
          maxLength={TEAM_NAME_MAX}
          autoComplete="off"
          readOnly={createdId !== null}
          onChange={(e) => setName(e.target.value)}
        />
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={close} disabled={busy}>
            {t.team.create.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={(!valid && !createdId) || busy}>
            {t.team.create.submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
