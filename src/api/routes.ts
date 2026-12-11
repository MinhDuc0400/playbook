/** One route table used by both server and client. */
export const API = {
  me: 'GET /api/me',
  push: 'POST /api/sync/push',
  pull: 'POST /api/sync/pull',
  createTeam: 'POST /api/teams',
  renameTeam: 'PATCH /api/teams/:id',
  deleteTeam: 'DELETE /api/teams/:id',
  members: 'GET /api/teams/:id/members',
  removeMember: 'DELETE /api/teams/:id/members/:userId',
  leave: 'POST /api/teams/:id/leave',
  createInvite: 'POST /api/teams/:id/invites',
  listInvites: 'GET /api/teams/:id/invites',
  revokeInvite: 'DELETE /api/teams/:id/invites/:inviteId',
  previewInvite: 'GET /api/invites/:token',
  acceptInvite: 'POST /api/invites/:token/accept',
  createShare: 'POST /api/shares',
  myShares: 'GET /api/shares',
  revokeShare: 'DELETE /api/shares/:id',
  publicShare: 'GET /api/shares/:id', // no auth
  testSignIn: 'POST /api/test/sign-in',
} as const;
// Request bodies: createTeam {name}, renameTeam {name}, createShare {spaceId, kind, recordIds, title}.
// Status codes: 200 ok, 201 created, 204 no body; errors use ApiError with 400/401/403/404/409/410/413/415/426.
