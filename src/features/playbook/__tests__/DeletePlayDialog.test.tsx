import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { makeInstall, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { freshDb, putStored, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { installsRepo, matchupsRepo, playsRepo } from '@/db/repos';
import { t } from '@/i18n/vi';
import { DeletePlayDialog } from '../DeletePlayDialog';

const o1 = makePlay('o1');
const d1 = makePlay('d1', { side: 'defense' });

async function clearAll(): Promise<void> {
  for (const m of await matchupsRepo.list()) await matchupsRepo.remove(m.id);
  for (const i of await installsRepo.list()) await installsRepo.remove(i.id);
  for (const p of await playsRepo.list()) await playsRepo.remove(p.id);
}

beforeEach(async () => {
  await clearAll();
  await playsRepo.bulkPut([o1, d1, makePlay('lonely')]);
});

describe('DeletePlayDialog (FR-DAT-02)', () => {
  it('unused play: confirm deletes it', async () => {
    const onClose = vi.fn();
    render(<DeletePlayDialog play={makePlay('lonely')} open onClose={onClose} />);
    await userEvent.setup().click(await screen.findByTestId('delete-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await playsRepo.get('lonely')).toBeUndefined();
  });

  it('used play: lists matchups and installs; cancel keeps everything', async () => {
    await matchupsRepo.put(makeMatchup('m1', 'o1', 'd1'));
    await installsRepo.put(makeInstall('iA', ['m1']));
    const onClose = vi.fn();
    render(<DeletePlayDialog play={o1} open onClose={onClose} />);
    expect(await screen.findByTestId('delete-impact-m1')).toBeInTheDocument();
    expect(screen.getByTestId('delete-install-iA')).toBeInTheDocument();
    expect(screen.queryByTestId('delete-confirm')).toBeNull();
    await userEvent.setup().click(screen.getByTestId('delete-cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(await playsRepo.get('o1')).toBeDefined();
    expect(await matchupsRepo.get('m1')).toBeDefined();
    expect((await installsRepo.get('iA'))?.items).toHaveLength(1);
  });

  it('cascade deletes play + matchups and removes install items', async () => {
    await matchupsRepo.bulkPut([makeMatchup('m1', 'o1', 'd1'), makeMatchup('m2', 'o1', 'd1')]);
    await installsRepo.put(makeInstall('iA', ['m1', 'm2']));
    const onClose = vi.fn();
    render(<DeletePlayDialog play={o1} open onClose={onClose} />);
    await userEvent.setup().click(await screen.findByTestId('delete-cascade'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await playsRepo.get('o1')).toBeUndefined();
    expect(await matchupsRepo.list()).toHaveLength(0);
    expect((await installsRepo.get('iA'))?.items).toHaveLength(0);
    expect(await playsRepo.get('d1')).toBeDefined();
  });
});

describe('DeletePlayDialog in a team (FR-TEAM-04)', () => {
  const TEAM = 'team-1';
  const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
  const member: SpaceInfo = { id: TEAM, kind: 'team', name: 'A', role: 'member', ownerId: 'boss' };
  const by = <T extends object>(rec: T, createdBy: string) => ({
    ...rec,
    spaceId: TEAM,
    createdBy,
    version: 1,
  });

  beforeEach(async () => {
    await freshDb();
    await setSessionSnapshot(ME, [member]);
    setActiveSpaceId(TEAM);
  });
  afterEach(async () => {
    setActiveSpaceId(LOCAL_SPACE_ID);
    await freshDb(); // team rows would hold the ids the local tests reuse
  });

  it("another member's matchup uses the play: explains that only the owner can delete, no cascade", async () => {
    await putStored({
      plays: [by(o1, 'u1'), by(d1, 'u2')],
      matchups: [by(makeMatchup('m1', 'o1', 'd1'), 'u2')],
    });
    render(<DeletePlayDialog play={o1} open onClose={vi.fn()} />);
    expect(await screen.findByTestId('delete-blocked')).toHaveTextContent(
      t.playbookActions.deleteDialog.blockedByOthers,
    );
    expect(screen.getByTestId('delete-impact-m1')).toBeInTheDocument();
    expect(screen.queryByTestId('delete-cascade')).toBeNull();
    expect(screen.queryByTestId('delete-confirm')).toBeNull();
  });

  it("another member's play: cannot be deleted", async () => {
    await putStored({ plays: [by(o1, 'u2')] });
    render(<DeletePlayDialog play={o1} open onClose={vi.fn()} />);
    expect(await screen.findByTestId('delete-blocked')).toHaveTextContent(
      t.playbookActions.deleteDialog.notYours,
    );
    expect(screen.queryByTestId('delete-confirm')).toBeNull();
  });

  it('a delete blocked after the dialog opened shows the explanation', async () => {
    await putStored({ plays: [by(o1, 'u1'), by(d1, 'u2')] });
    render(<DeletePlayDialog play={o1} open onClose={vi.fn()} />);
    const confirm = await screen.findByTestId('delete-confirm');
    await putStored({ matchups: [by(makeMatchup('m1', 'o1', 'd1'), 'u2')] });
    await userEvent.setup().click(confirm);
    expect(await screen.findByTestId('delete-blocked')).toHaveTextContent(
      t.playbookActions.deleteDialog.blockedByOthers,
    );
    expect(await playsRepo.get('o1')).toBeDefined();
  });
});
