/** Read-only team install (FR-TEAM-04): present works, nothing that edits the install is enabled. */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { makeInstall, makeMatchup, makePlay } from '@/db/__tests__/fixtures';
import { freshDb, outboxCount, putStored, setSessionSnapshot } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { installsRepo } from '@/db/repos/installs';
import { t } from '@/i18n/vi';
import { AddToInstallButton } from '../AddToInstallButton';
import InstallDetailPage from '../InstallDetailPage';
import InstallListPage from '../InstallListPage';

const TEAM = 'team-1';
const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const member: SpaceInfo = { id: TEAM, kind: 'team', name: 'A', role: 'member', ownerId: 'boss' };
const by = <T extends object>(rec: T, createdBy: string) => ({
  ...rec,
  spaceId: TEAM,
  createdBy,
  version: 1,
});

async function seed(installBy: string): Promise<void> {
  await putStored({
    plays: [by(makePlay('o'), 'u2'), by(makePlay('d', { side: 'defense' }), 'u2')],
    matchups: [by(makeMatchup('m', 'o', 'd'), 'u2')],
    installs: [by(makeInstall('i', ['m']), installBy)],
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/install/i']}>
      <Routes>
        <Route path="/install/:id" element={<InstallDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await freshDb();
  await setSessionSnapshot(ME, [member]);
  setActiveSpaceId(TEAM);
});

afterEach(() => {
  vi.restoreAllMocks();
  setActiveSpaceId(LOCAL_SPACE_ID);
});

describe('install in a team', () => {
  it("another member's install: present works, editing is disabled and nothing is saved", async () => {
    await seed('u2');
    const put = vi.spyOn(installsRepo, 'put');
    renderPage();
    expect(await screen.findByTestId('install-readonly')).toHaveTextContent(t.install.readOnly);
    expect(screen.getByTestId('install-present')).toHaveAttribute('href', '/install/i/present');
    expect(screen.getByTestId('install-name')).toBeDisabled();
    expect(screen.getByTestId('install-add')).toBeDisabled();
    expect(screen.getByTestId('install-remove-i-i0')).toBeDisabled();
    expect(screen.getByTestId('install-note-i-i0')).toBeDisabled();
    expect(screen.getByTestId('install-item-i-i0')).toHaveAttribute('draggable', 'false');
    expect(screen.queryByTestId('install-save-status')).toBeNull();
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    expect(put).not.toHaveBeenCalled();
    expect(await outboxCount()).toBe(0);
  });

  it("the member's own install stays editable", async () => {
    await seed('u1');
    renderPage();
    await waitFor(() => expect(screen.getByTestId('install-name')).toBeEnabled());
    expect(screen.queryByTestId('install-readonly')).toBeNull();
    expect(screen.getByTestId('install-save-status')).toBeInTheDocument();
  });

  it('the add-to-install picker lists only installs the user may write', async () => {
    await putStored({
      installs: [by(makeInstall('mine', []), 'u1'), by(makeInstall('lan', []), 'u2')],
    });
    await installsRepo.put(makeInstall('fresh', [])); // created here, not pushed yet: no createdBy
    const user = userEvent.setup();
    render(<AddToInstallButton matchupId="m" />);
    await user.click(screen.getByTestId('btn-add-to-install'));
    await waitFor(() => expect(screen.getByTestId('add-to-install-mine')).toBeInTheDocument());
    expect(screen.getByTestId('add-to-install-fresh')).toBeInTheDocument();
    expect(screen.queryByTestId('add-to-install-lan')).toBeNull();
  });

  it('the install list offers delete only on installs the user may write', async () => {
    await putStored({
      installs: [by(makeInstall('mine', []), 'u1'), by(makeInstall('lan', []), 'u2')],
    });
    render(
      <MemoryRouter>
        <InstallListPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByTestId('install-delete-mine')).toBeInTheDocument());
    expect(screen.getByTestId('install-row-lan')).toBeInTheDocument();
    expect(screen.queryByTestId('install-delete-lan')).toBeNull();
  });
});
