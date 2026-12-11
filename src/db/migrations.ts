/**
 * Schema migrations (FR-DAT-01).
 * - upgradeToV2: Dexie v1 → v2 upgrade; backfills schemaVersion on every record and createdAt/updatedAt
 *   on athletes/lineups (D-07). Must keep all existing data.
 * - upgradeToV3 (D-48): Dexie v2 → v3; converts Bunch Killer `areaMatch` plays to area rules and sets
 *   schemaVersion 2 on every record.
 * - upgradeToV4 (D-51): Dexie v3 → v4; lane rectangles frozen into polygon zones become the live 'lane' zone
 *   and every record gets schemaVersion 3.
 * - migrateRecord: per-record migration used by JSON import (FR-IO-02) for files with an older
 *   schemaVersion (0 = records written before schemaVersion existed).
 */
import type { Transaction } from 'dexie';
import { TABLES, backfillV1, toV2, toV3, type Raw, type TableName } from '@/domain/recordMigrations';

export { migrateRecord, type TableName } from '@/domain/recordMigrations';

export async function upgradeToV2(tx: Transaction): Promise<void> {
  const now = Date.now();
  for (const name of TABLES) {
    await tx
      .table(name)
      .toCollection()
      .modify((rec: Raw) => {
        backfillV1(name, rec, now);
      });
  }
}

async function upgradeEach(tx: Transaction, step: (table: TableName, rec: Raw) => Raw): Promise<void> {
  for (const name of TABLES) {
    await tx
      .table(name)
      .toCollection()
      .modify((rec: Raw, ref: { value: Raw }) => {
        ref.value = step(name, rec);
      });
  }
}

export async function upgradeToV3(tx: Transaction): Promise<void> {
  await upgradeEach(tx, toV2);
}

export async function upgradeToV4(tx: Transaction): Promise<void> {
  await upgradeEach(tx, toV3);
}
