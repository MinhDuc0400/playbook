/** Shared sync/teams/shares API contract (FR-SYNC-01, FR-TEAM, FR-SHR). Used by server and client. */
import { z } from 'zod';

export const LOCAL_SPACE_ID = 'local';

export const RecordKindSchema = z.enum(['play', 'matchup', 'install', 'athlete', 'lineup', 'settings']);
export type RecordKind = z.infer<typeof RecordKindSchema>;

export const SpaceKindSchema = z.enum(['personal', 'team']);
export type SpaceKind = z.infer<typeof SpaceKindSchema>;

/** Not `Role`: the domain already has a player Role. */
export const SpaceRoleSchema = z.enum(['owner', 'member']);
export type SpaceRole = z.infer<typeof SpaceRoleSchema>;

export const SessionUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().optional(),
});
export type SessionUser = z.infer<typeof SessionUserSchema>;

export const SpaceInfoSchema = z.object({
  id: z.string(),
  kind: SpaceKindSchema,
  name: z.string(),
  role: SpaceRoleSchema,
  ownerId: z.string(),
});
export type SpaceInfo = z.infer<typeof SpaceInfoSchema>;

export const MeResponseSchema = z.object({
  user: SessionUserSchema,
  spaces: z.array(SpaceInfoSchema),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const PushChangeSchema = z.object({
  id: z.string(),
  kind: RecordKindSchema,
  spaceId: z.string(),
  op: z.enum(['put', 'delete']),
  baseVersion: z.number().int().nullable(),
  data: z.unknown().optional(),
  originId: z.string().optional(),
});
export type PushChange = z.infer<typeof PushChangeSchema>;

export const PushRequestSchema = z.object({
  schemaVersion: z.number().int(),
  changes: z.array(PushChangeSchema).max(200),
});
export type PushRequest = z.infer<typeof PushRequestSchema>;

export const RejectReasonSchema = z.enum([
  'stale',
  'deleted',
  'forbidden',
  'invalid',
  'missing-ref',
  'id-taken',
  'not-member',
]);
export type RejectReason = z.infer<typeof RejectReasonSchema>;

export const ServerRecordSchema = z.object({
  id: z.string(),
  kind: RecordKindSchema,
  spaceId: z.string(),
  data: z.unknown().nullable(),
  schemaVersion: z.number().int(),
  originId: z.string().nullable(),
  createdBy: z.string(),
  version: z.number().int(),
  deleted: z.boolean(),
});
export type ServerRecord = z.infer<typeof ServerRecordSchema>;

export const PushResponseSchema = z.object({
  accepted: z.array(z.object({ id: z.string(), version: z.number().int() })),
  rejected: z.array(
    z.object({ id: z.string(), reason: RejectReasonSchema, current: ServerRecordSchema.optional() }),
  ),
});
export type PushResponse = z.infer<typeof PushResponseSchema>;

export const PullRequestSchema = z.object({
  schemaVersion: z.number().int(),
  cursors: z.record(z.number().int()),
});
export type PullRequest = z.infer<typeof PullRequestSchema>;

export const PullResponseSchema = z.object({
  spaces: z.array(SpaceInfoSchema),
  records: z.array(ServerRecordSchema),
  cursors: z.record(z.number().int()),
  hasMore: z.boolean(),
});
export type PullResponse = z.infer<typeof PullResponseSchema>;

export const ApiErrorCodeSchema = z.enum([
  'unauthorized',
  'forbidden',
  'not-found',
  'bad-request',
  'too-large',
  'unsupported-media-type',
  'update-required',
  'gone',
  'conflict',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorSchema = z.object({ error: ApiErrorCodeSchema, message: z.string().optional() });
export type ApiError = z.infer<typeof ApiErrorSchema>;

// teams
export const MemberInfoSchema = z.object({
  userId: z.string(),
  name: z.string(),
  image: z.string().optional(),
  role: SpaceRoleSchema,
  joinedAt: z.string(),
});
export type MemberInfo = z.infer<typeof MemberInfoSchema>;

/** `url` is only present on create. */
export const InviteInfoSchema = z.object({
  id: z.string(),
  url: z.string(),
  expiresAt: z.string(),
  uses: z.number().int(),
});
export type InviteInfo = z.infer<typeof InviteInfoSchema>;

export const InvitePreviewSchema = z.object({
  teamName: z.string(),
  spaceId: z.string(),
  alreadyMember: z.boolean(),
});
export type InvitePreview = z.infer<typeof InvitePreviewSchema>;

// shares
export const ShareKindSchema = z.enum(['plays', 'install']);
export type ShareKind = z.infer<typeof ShareKindSchema>;

export const ShareInfoSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  title: z.string(),
  kind: ShareKindSchema,
  recordIds: z.array(z.string()),
  createdBy: z.string(),
  createdAt: z.string(),
  url: z.string(),
});
export type ShareInfo = z.infer<typeof ShareInfoSchema>;

export const PublicShareSchema = z.object({
  title: z.string(),
  kind: ShareKindSchema,
  plays: z.array(z.unknown()),
  matchups: z.array(z.unknown()),
  install: z.unknown().nullable(),
  field: z.object({ fields: z.unknown(), defaultFormat: z.string() }),
});
export type PublicShare = z.infer<typeof PublicShareSchema>;
