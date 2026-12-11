/** Settings → Dữ liệu in each kind of space (FR-IO-03, FR-SYNC-04). */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { makePlay, makeSettings } from '@/db/__tests__/fixtures';
import { freshDbWithSpaces } from '@/db/__tests__/spaceFixtures';
import { setActiveSpaceId } from '@/db/activeSpace';
import { settingsRepo } from '@/db/repos';
import { SCHEMA_VERSION } from '@/domain/types';
import { t } from '@/i18n/vi';
import { DataSection } from '../DataSection';

const PERSONAL = 'personal-1';
const TEAM = 'team-1';

function space(id: string, kind: SpaceInfo['kind'], role: SpaceInfo['role'] = 'owner'): SpaceInfo {
  return { id, kind, name: id, role, ownerId: 'u1' };
}

// jsdom's File lacks text(); polyfill it for the tests.
if (typeof File.prototype.text !== 'function') {
  File.prototype.text = function text(this: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(this);
    });
  };
}

beforeEach(async () => {
  localStorage.removeItem('flagbook.space');
  setActiveSpaceId(LOCAL_SPACE_ID);
  await freshDbWithSpaces([space(PERSONAL, 'personal'), space(TEAM, 'team')]);
  await settingsRepo.put(makeSettings());
});

describe('T-SYNC-34 DataSection hides replace in a team', () => {
  it('team: no replace option, the new-id note shows', async () => {
    setActiveSpaceId(TEAM);
    render(<DataSection />);
    expect(await screen.findByTestId('import-rekey-note')).toHaveTextContent(t.settings.data.rekeyNote);
    expect(screen.getByTestId('import-mode-merge')).toBeInTheDocument();
    expect(screen.queryByTestId('import-mode-replace')).toBeNull();
  });

  it('personal: replace is offered and the new-id note shows', async () => {
    setActiveSpaceId(PERSONAL);
    render(<DataSection />);
    expect(await screen.findByTestId('import-mode-replace')).toBeInTheDocument();
    expect(screen.getByTestId('import-rekey-note')).toHaveTextContent('Bản ghi được nhập sẽ có id mới');
  });

  it('local: replace is offered, no new-id note', async () => {
    render(<DataSection />);
    expect(await screen.findByTestId('import-mode-replace')).toBeInTheDocument();
    expect(screen.queryByTestId('import-rekey-note')).toBeNull();
  });
});

describe('import report in a team', () => {
  it('a member sees that the file settings were not applied', async () => {
    await freshDbWithSpaces([space(TEAM, 'team', 'member')]);
    await settingsRepo.put(makeSettings());
    setActiveSpaceId(TEAM);
    const user = userEvent.setup();
    render(<DataSection />);
    const file = {
      app: 'flagbook',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: { plays: [makePlay('p1')], settings: makeSettings({ defaultFormat: '7v7' }) },
    };
    await user.upload(
      await screen.findByTestId('import-file'),
      new File([JSON.stringify(file)], 'backup.json', { type: 'application/json' }),
    );
    await user.click(screen.getByTestId('btn-import'));
    expect(await screen.findByTestId('import-note-space-settings-skipped')).toHaveTextContent(
      t.settings.data.notes['space-settings-skipped'],
    );
  });
});

describe('replace confirmation names what is replaced', () => {
  for (const [label, id, text] of [
    ['local', LOCAL_SPACE_ID, 'Toàn bộ dữ liệu trên máy này sẽ bị thay bằng nội dung file.'],
    [
      'personal',
      PERSONAL,
      'Toàn bộ dữ liệu trong không gian của bạn sẽ bị thay, kể cả trên máy chủ và các máy khác.',
    ],
  ] as const) {
    it(label, async () => {
      setActiveSpaceId(id);
      const user = userEvent.setup();
      render(<DataSection />);
      await user.upload(
        await screen.findByTestId('import-file'),
        new File(['{}'], 'backup.json', { type: 'application/json' }),
      );
      await user.click(await screen.findByTestId('import-mode-replace'));
      await user.click(screen.getByTestId('btn-import'));
      expect(await screen.findByTestId('import-confirm')).toHaveTextContent(text);
    });
  }
});
