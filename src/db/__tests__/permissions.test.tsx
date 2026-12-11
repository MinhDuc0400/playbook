/** Local write rights (FR-TEAM-04): the server's rule applied to stored rows, the session snapshot and `spaces`. */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_SPACE_ID, type SpaceInfo } from '@/api/contract';
import { setActiveSpaceId } from '../activeSpace';
import { canWriteLocal, useCanWrite, useCanWriteSpaceSettings } from '../permissions';
import { freshDb, setSessionSnapshot } from './spaceFixtures';

const ME = { id: 'u1', name: 'Coach', email: 'coach@example.com' };
const PERSONAL: SpaceInfo = { id: 'sp-u1', kind: 'personal', name: 'Coach', role: 'owner', ownerId: 'u1' };
const MEMBER_TEAM: SpaceInfo = { id: 'team-m', kind: 'team', name: 'A', role: 'member', ownerId: 'boss' };
const OWNER_TEAM: SpaceInfo = { id: 'team-o', kind: 'team', name: 'B', role: 'owner', ownerId: 'u1' };

const rec = (spaceId: string, createdBy?: string) => ({ id: 'r', spaceId, createdBy });

beforeEach(async () => {
  setActiveSpaceId(LOCAL_SPACE_ID);
  await freshDb();
});

describe('canWriteLocal', () => {
  it('local space and signed out: always writable', async () => {
    expect(await canWriteLocal(rec(LOCAL_SPACE_ID, 'someone'))).toBe(true);
    expect(await canWriteLocal(rec(MEMBER_TEAM.id, 'someone'))).toBe(true);
  });

  it('personal space: writable', async () => {
    await setSessionSnapshot(ME, [PERSONAL]);
    expect(await canWriteLocal(rec(PERSONAL.id, 'u1'))).toBe(true);
  });

  it('team owner: writable even when another member created it', async () => {
    await setSessionSnapshot(ME, [OWNER_TEAM]);
    expect(await canWriteLocal(rec(OWNER_TEAM.id, 'u2'))).toBe(true);
  });

  it("team member: own and not-yet-pushed records writable, another member's not", async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM]);
    expect(await canWriteLocal(rec(MEMBER_TEAM.id, 'u1'))).toBe(true);
    expect(await canWriteLocal(rec(MEMBER_TEAM.id, undefined))).toBe(true);
    expect(await canWriteLocal(rec(MEMBER_TEAM.id, 'u2'))).toBe(false);
  });

  it('a synced space without a row is read as a team the user does not own', async () => {
    await setSessionSnapshot(ME, []);
    expect(await canWriteLocal(rec('team-unknown', 'u2'))).toBe(false);
  });

  it('a record without spaceId belongs to the active space', async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM]);
    setActiveSpaceId(MEMBER_TEAM.id);
    expect(await canWriteLocal({ id: 'r', createdBy: 'u2' })).toBe(false);
  });
});

describe('useCanWrite', () => {
  it('local: true on the first render (no loading state)', () => {
    const { result } = renderHook(() => useCanWrite(rec(LOCAL_SPACE_ID, 'u2')));
    expect(result.current).toBe(true);
  });

  it('team: undefined while loading, then the answer; follows the role', async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM]);
    const { result } = renderHook(() => useCanWrite(rec(MEMBER_TEAM.id, 'u2')));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe(false));
    await act(async () => {
      await setSessionSnapshot(ME, [{ ...MEMBER_TEAM, role: 'owner' }]);
    });
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('no record: undefined', () => {
    const { result } = renderHook(() => useCanWrite(null));
    expect(result.current).toBeUndefined();
  });
});

describe('useCanWriteSpaceSettings', () => {
  it('local: true at once', () => {
    const { result } = renderHook(() => useCanWriteSpaceSettings());
    expect(result.current).toBe(true);
  });

  it('team member: false; team owner: true; personal: true', async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM, OWNER_TEAM, PERSONAL]);
    setActiveSpaceId(MEMBER_TEAM.id);
    const { result, rerender } = renderHook(() => useCanWriteSpaceSettings());
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe(false));
    act(() => setActiveSpaceId(OWNER_TEAM.id));
    rerender();
    await waitFor(() => expect(result.current).toBe(true));
    act(() => setActiveSpaceId(PERSONAL.id));
    rerender();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("right after a space switch the previous space's rights never show (no stale owner tick)", async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM, OWNER_TEAM]);
    setActiveSpaceId(OWNER_TEAM.id);
    const seen: (boolean | undefined)[] = [];
    const { rerender } = renderHook(() => {
      const v = useCanWriteSpaceSettings();
      seen.push(v);
      return v;
    });
    await waitFor(() => expect(seen.at(-1)).toBe(true));
    const from = seen.length;
    act(() => setActiveSpaceId(MEMBER_TEAM.id));
    rerender();
    await waitFor(() => expect(seen.at(-1)).toBe(false));
    expect(seen.slice(from)).not.toContain(true);
  });

  it('useCanWrite: a record of the new space is read-only until its rights load', async () => {
    await setSessionSnapshot(ME, [MEMBER_TEAM, OWNER_TEAM]);
    setActiveSpaceId(OWNER_TEAM.id);
    const seen: (boolean | undefined)[] = [];
    const { rerender } = renderHook(() => {
      const v = useCanWrite({ id: 'r', createdBy: 'u2' });
      seen.push(v);
      return v;
    });
    await waitFor(() => expect(seen.at(-1)).toBe(true));
    const from = seen.length;
    act(() => setActiveSpaceId(MEMBER_TEAM.id));
    rerender();
    await waitFor(() => expect(seen.at(-1)).toBe(false));
    expect(seen.slice(from)).not.toContain(true);
  });
});
