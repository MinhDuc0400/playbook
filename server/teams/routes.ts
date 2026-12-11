/** Team and member routes (FR-TEAM-01, FR-TEAM-02). Registered on import; routeModules.ts imports this module. */
import { registerRoutes } from '../http/app';
import type { Handler } from '../http/app';
import { requireUser } from '../http/guards';
import { errorResponse, json, noContent } from '../http/respond';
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

registerRoutes({
  createTeam: createTeamHandler,
  renameTeam: renameTeamHandler,
  deleteTeam: deleteTeamHandler,
  members: membersHandler,
  removeMember: removeMemberHandler,
  leave: leaveHandler,
});
