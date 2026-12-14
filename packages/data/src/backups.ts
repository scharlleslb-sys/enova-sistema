import { desc } from 'drizzle-orm';
import type { BackupInfoDTO, BackupManifest } from '@enova/contracts';
import type { Db } from './database';
import { backupsHistory } from './schema';

export function recordBackup(
  db: Db,
  entry: { id: string; filePath: string; createdAt: Date; createdBy: string | null; kind: BackupInfoDTO['kind']; sizeBytes: number; verified: boolean; note: string | null; manifest: BackupManifest },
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
