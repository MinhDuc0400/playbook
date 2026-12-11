import type { RecordKind, SpaceKind, SpaceRole } from '../../src/api/contract';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const ts = (name: string) => timestamp(name, { withTimezone: true });

// Better Auth core tables (field names match the Drizzle adapter defaults).
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: ts('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// App tables.
export const spaces = pgTable(
  'spaces',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<SpaceKind>().notNull(),
    name: text('name').notNull(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    uniqueIndex('spaces_personal_owner')
      .on(t.ownerId)
      .where(sql`${t.kind} = 'personal'`),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    spaceId: text('space_id')
      .notNull()
      .references(() => spaces.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    role: text('role').$type<SpaceRole>().notNull(),
    joinedAt: ts('joined_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId] })],
);

export const invites = pgTable('invites', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  spaceId: text('space_id')
    .notNull()
    .references(() => spaces.id),
  createdBy: text('created_by')
    .notNull()
    .references(() => user.id),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  uses: integer('uses').notNull().default(0),
});

export const records = pgTable(
  'records',
  {
    id: text('id').primaryKey(),
    spaceId: text('space_id')
      .notNull()
      .references(() => spaces.id),
    kind: text('kind').$type<RecordKind>().notNull(),
    data: jsonb('data').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    originId: text('origin_id'),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => user.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    deleted: boolean('deleted').notNull().default(false),
    version: bigint('version', { mode: 'number' }).notNull(),
  },
  (t) => [index('records_space_version').on(t.spaceId, t.version)],
);

/**
 * One-row counter for record versions (FR-SYNC-05). `nextVersion` bumps it with UPDATE ... RETURNING inside the
 * writing transaction; the row lock is held until commit, so versions commit in increasing order and a pull cursor
 * never skips a version that commits later. Replaces the `record_version` sequence (migration 0002).
 */
export const recordVersionCounter = pgTable(
  'record_version_counter',
  {
    id: integer('id').primaryKey(),
    v: bigint('v', { mode: 'number' }).notNull(),
  },
  (t) => [check('record_version_counter_single_row', sql`${t.id} = 1`)],
);

export const shares = pgTable('shares', {
  id: text('id').primaryKey(),
  spaceId: text('space_id')
    .notNull()
    .references(() => spaces.id),
  createdBy: text('created_by')
    .notNull()
    .references(() => user.id),
  title: text('title').notNull(),
  kind: text('kind').$type<'plays' | 'install'>().notNull(),
  recordIds: text('record_ids').array().notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  revokedAt: ts('revoked_at'),
});
