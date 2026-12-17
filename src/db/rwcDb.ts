import Dexie, { type Table } from 'dexie';
import type { LessonEntry, Scheme, SyncQueueItem, SyncStatusCode } from '@/types/rwc';

export class RwcDatabase extends Dexie {
  schemes!: Table<Scheme, string>;
  lessonEntries!: Table<LessonEntry, string>;
  syncQueue!: Table<SyncQueueItem, string>;

  constructor() {
    super('DigitalRwcDb');

    this.version(1).stores({
      schemes: 'id, teacherId, term, year, updatedAt',
      lessonEntries:
        'id, schemeId, week, lessonNo, [schemeId+week+lessonNo], syncStatus, approvalStatus, updatedAt',
      syncQueue: 'id, entityType, entityId, nextAttemptAt, createdAt',
    });
  }
}

export const rwcDb = new RwcDatabase();

function stripLocalQueueFields(entry: LessonEntry): Record<string, unknown> {
  const { syncStatus: _ignoredSyncStatus, ...serverFields } = entry;
  return serverFields;
}

export async function saveLessonEntryOffline(
  entry: Omit<LessonEntry, 'updatedAt' | 'syncStatus'>,
  syncStatus: SyncStatusCode = 0
): Promise<LessonEntry> {
  const now = new Date().toISOString();
  const record: LessonEntry = {
    ...entry,
    updatedAt: now,
    syncStatus,
  };

  await rwcDb.transaction('rw', rwcDb.lessonEntries, rwcDb.syncQueue, async () => {
    await rwcDb.lessonEntries.put(record);

    const queueItem: SyncQueueItem = {
      id: `sync-lesson-${record.id}`,
      entityType: 'lesson_entry',
      entityId: record.id,
      operation: 'upsert',
      payload: stripLocalQueueFields(record),
      retryCount: 0,
      createdAt: now,
      nextAttemptAt: now,
    };

    await rwcDb.syncQueue.put(queueItem);
  });

  return record;
}

export async function getPendingSyncCount(): Promise<number> {
  return rwcDb.lessonEntries.where('syncStatus').anyOf([0, 2]).count();
}
