import { rwcDb } from '@/db/rwcDb';
import { mapPayloadToSnakeCase, supabase } from '@/lib/supabaseClient';
import type { SyncQueueItem } from '@/types/rwc';

const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 2000;
const WEB_LOCK_NAME = 'rwc-outbox-drain-lock';
const SYNC_CHANNEL_NAME = 'rwc-sync-events';

let isSyncingInTab = false;

export interface SyncResult {
  processed: number;
  succeeded: number;
  failed: number;
  skippedOffline: boolean;
  lastError?: string;
}

function computeNextAttemptIso(retryCount: number): string {
  const delayMs = Math.min(BASE_BACKOFF_MS * Math.pow(2, retryCount), 5 * 60 * 1000);
  return new Date(Date.now() + delayMs).toISOString();
}

async function pushQueueItemToSupabase(item: SyncQueueItem): Promise<void> {
  const tableName = item.entityType === 'scheme' ? 'schemes' : 'lesson_entries';

  if (item.operation === 'delete') {
    const { error } = await supabase.from(tableName).delete().eq('id', item.entityId);
    if (error) throw new Error(`${tableName}: ${error.message}`);
    return;
  }

  const dbRow = mapPayloadToSnakeCase(item.entityType, item.payload);
  const { error } = await supabase.from(tableName).upsert(dbRow, {
    onConflict: 'id',
  });

  if (error) throw new Error(`${tableName}: ${error.message}`);
}

async function executeQueueDrain(forceAllDue: boolean): Promise<SyncResult> {
  const channel =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SYNC_CHANNEL_NAME) : null;

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let lastError: string | undefined;

  try {
    const nowIso = new Date().toISOString();
    const allQueued = await rwcDb.syncQueue.orderBy('createdAt').toArray();

    const dueItems = forceAllDue
      ? allQueued
      : allQueued.filter(
          (item) => item.retryCount <= MAX_RETRIES && item.nextAttemptAt <= nowIso
        );

    for (const item of dueItems) {
      processed += 1;

      try {
        await pushQueueItemToSupabase(item);

        await rwcDb.transaction('rw', rwcDb.syncQueue, rwcDb.lessonEntries, async () => {
          await rwcDb.syncQueue.delete(item.id);
          if (item.entityType === 'lesson_entry') {
            await rwcDb.lessonEntries.update(item.entityId, { syncStatus: 1 });
          }
        });

        succeeded += 1;
        channel?.postMessage({ type: 'ITEM_SYNCED', entityId: item.entityId });
      } catch (err) {
        failed += 1;
        const nextRetryCount = item.retryCount + 1;
        const errorMessage =
          err instanceof Error
            ? err.message
            : err && typeof err === 'object' && 'message' in err
              ? String((err as { message: unknown }).message)
              : 'Unknown network/sync error';
        lastError = errorMessage;

        await rwcDb.transaction('rw', rwcDb.syncQueue, rwcDb.lessonEntries, async () => {
          await rwcDb.syncQueue.update(item.id, {
            retryCount: nextRetryCount,
            lastError: errorMessage,
            nextAttemptAt: computeNextAttemptIso(nextRetryCount),
          });

          if (item.entityType === 'lesson_entry') {
            await rwcDb.lessonEntries.update(item.entityId, { syncStatus: (!navigator.onLine || errorMessage.toLowerCase().includes('failed to fetch') || errorMessage.toLowerCase().includes('networkerror')) ? 0 : 2 });
          }
        });
      }
    }
  } finally {
    channel?.close();
  }

  return { processed, succeeded, failed, skippedOffline: false, lastError };
}

export async function flushSyncQueue(forceAllDue = false): Promise<SyncResult> {
  if (typeof window === 'undefined' || !navigator.onLine) {
    return { processed: 0, succeeded: 0, failed: 0, skippedOffline: true };
  }

  if (typeof navigator !== 'undefined' && navigator.locks) {
    let lockResult: SyncResult = { processed: 0, succeeded: 0, failed: 0, skippedOffline: false };
    await navigator.locks.request(WEB_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      lockResult = await executeQueueDrain(forceAllDue);
    });
    return lockResult;
  }

  if (isSyncingInTab) {
    return { processed: 0, succeeded: 0, failed: 0, skippedOffline: false };
  }

  isSyncingInTab = true;
  try {
    return await executeQueueDrain(forceAllDue);
  } finally {
    isSyncingInTab = false;
  }
}

export function registerAutoSyncListeners(onSyncComplete?: (result: SyncResult) => void): () => void {
  const handleOnline = async () => {
    const res = await flushSyncQueue(true);
    onSyncComplete?.(res);
  };

  const handleVisibility = async () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      const res = await flushSyncQueue(false);
      onSyncComplete?.(res);
    }
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);

  if (navigator.onLine) {
    flushSyncQueue(false).then((res) => onSyncComplete?.(res));
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}
