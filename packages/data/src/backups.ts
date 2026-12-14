import { and, desc, eq } from 'drizzle-orm';
import type { BackupInfoDTO, BackupManifest } from '@enova/contracts';
import type { Db } from './database';
import { backupsHistory } from './schema';

export function recordBackup(
  db: Db,
  entry: {
    id: string;
    filePath: string;
    createdAt: Date;
    createdBy: string | null;
    kind: BackupInfoDTO['kind'];
    sizeBytes: number;
    verified: boolean;
    note: string | null;
    manifest: BackupManifest;
  },
): void {
  db.insert(backupsHistory)
    .values({
      id: entry.id,
      filePath: entry.filePath,
      createdAt: entry.createdAt.toISOString(),
      createdBy: entry.createdBy,
      kind: entry.kind,
      sizeBytes: entry.sizeBytes,
      verified: entry.verified,
      note: entry.note,
      manifestJson: JSON.stringify(entry.manifest),
    })
    .run();
}

export function listBackups(db: Db, limit = 100): BackupInfoDTO[] {
  return db
    .select()
    .from(backupsHistory)
    .orderBy(desc(backupsHistory.createdAt))
    .limit(limit)
    .all()
    .map((r) => ({
      id: r.id,
      filePath: r.filePath,
      createdAt: r.createdAt,
      sizeBytes: r.sizeBytes,
      kind: r.kind,
      verified: r.verified,
      note: r.note,
    }));
}

export function lastVerifiedBackupAt(db: Db): Date | null {
  const r = db
    .select({ at: backupsHistory.createdAt })
    .from(backupsHistory)
    .where(and(eq(backupsHistory.verified, true)))
    .orderBy(desc(backupsHistory.createdAt))
    .limit(1)
    .get();
  return r ? new Date(r.at) : null;
}
