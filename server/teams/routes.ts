/** Team and member routes (FR-TEAM-01, FR-TEAM-02). Registered on import; routeModules.ts imports this module. */
import { registerRoutes } from '../http/app';
import type { Handler, HandlerCtx } from '../http/app';
import { requireUser } from '../http/guards';
import { errorResponse, json, noContent } from '../http/respond';
import {
  acceptInvite,
  createInvite,
  listInvites,
  lookupInvite,
  previewInvite,
  revokeInvite,
} from './invites';
import { listMembers, memberRole, removeMembership } from './members';
import { TeamNameSchema, createTeam, deleteTeam, renameTeam, teamRole } from './teams';

async function readName(req: Request): Promise<string | null> {
  const raw: unknown = await req.json().catch(() => null);
  const parsed = TeamNameSchema.safeParse(raw);
  return parsed.success ? parsed.data.name : null;
}

const createTeamHandler: Handler = async ({ req, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const name = await readName(req);
  if (name === null) return errorResponse('bad-request');
  return json(await createTeam(deps.db, u.id, name), 201);
};

const renameTeamHandler: Handler = async ({ req, params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const role = await teamRole(deps.db, id, u.id);
  if (!role) return errorResponse('not-found');
  if (role !== 'owner') return errorResponse('forbidden');
  const name = await readName(req);
  if (name === null) return errorResponse('bad-request');
  const renamed = await renameTeam(deps.db, id, name);
  return renamed ? json(renamed) : errorResponse('not-found');
};

const deleteTeamHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const role = await teamRole(deps.db, id, u.id);
  if (!role) return errorResponse('not-found');
  if (role !== 'owner') return errorResponse('forbidden');
  return (await deleteTeam(deps.db, id, deps.now())) ? noContent() : errorResponse('not-found');
};

const membersHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  if (!(await teamRole(deps.db, id, u.id))) return errorResponse('not-found');
  return json(await listMembers(deps.db, id));
};

const removeMemberHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const role = await teamRole(deps.db, id, u.id);
  if (!role) return errorResponse('not-found');
  if (role !== 'owner') return errorResponse('forbidden');
  const target = await memberRole(deps.db, id, params.userId ?? '');
  if (!target) return errorResponse('not-found');
  if (target === 'owner') return errorResponse('conflict');
  await removeMembership(deps.db, id, params.userId ?? '');
  return noContent();
};

const leaveHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const role = await teamRole(deps.db, id, u.id);
  if (!role) return errorResponse('not-found');
  if (role === 'owner') return errorResponse('conflict');
  await removeMembership(deps.db, id, u.id);
  return noContent();
};

async function ownerOnly(deps: HandlerCtx['deps'], teamId: string, userId: string): Promise<Response | null> {
  const role = await teamRole(deps.db, teamId, userId);
  if (!role) return errorResponse('not-found');
  if (role !== 'owner') return errorResponse('forbidden');
  return null;
}

const createInviteHandler: Handler = async ({ req, params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const denied = await ownerOnly(deps, id, u.id);
  if (denied) return denied;
  // origin comes from the request URL; server env has no public base URL besides the auth one
  return json(await createInvite(deps.db, id, u.id, deps.now(), new URL(req.url).origin), 201);
};

const listInvitesHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const denied = await ownerOnly(deps, id, u.id);
  if (denied) return denied;
  return json(await listInvites(deps.db, id, deps.now()));
};

const revokeInviteHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const id = params.id ?? '';
  const denied = await ownerOnly(deps, id, u.id);
  if (denied) return denied;
  return (await revokeInvite(deps.db, id, params.inviteId ?? '', deps.now()))
    ? noContent()
    : errorResponse('not-found');
};

const previewInviteHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const found = await lookupInvite(deps.db, params.token ?? '', deps.now());
  if (found.status !== 'ok') return errorResponse(found.status);
  return json(await previewInvite(deps.db, found, u.id));
};

const acceptInviteHandler: Handler = async ({ params, user, deps }) => {
  const u = requireUser(user);
  if (u instanceof Response) return u;
  const found = await lookupInvite(deps.db, params.token ?? '', deps.now());
  if (found.status !== 'ok') return errorResponse(found.status);
  return json(await acceptInvite(deps.db, found, u.id));
};

registerRoutes({
  createInvite: createInviteHandler,
  listInvites: listInvitesHandler,
  revokeInvite: revokeInviteHandler,
  previewInvite: previewInviteHandler,
  acceptInvite: acceptInviteHandler,
  createTeam: createTeamHandler,
  renameTeam: renameTeamHandler,
  deleteTeam: deleteTeamHandler,
  members: membersHandler,
  removeMember: removeMemberHandler,
  leave: leaveHandler,
});
