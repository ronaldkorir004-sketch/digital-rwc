'use client';

import React, { useEffect, useState } from 'react';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { rwcDb } from '@/db/rwcDb';
import { flushSyncQueue } from '@/db/syncWorker';
import { MobileLessonLogger } from '@/components/MobileLessonLogger';
import { PrintableRwcRegister } from '@/components/PrintableRwcRegister';
import { ReviewAndSignOffPanel } from '@/components/ReviewAndSignOffPanel';
import { SchemeImporterPanel } from '@/components/SchemeImporterModal';
import { useStaffProfile } from '@/components/TeacherAuthGate';
import type { LessonEntry, Scheme, SyncQueueItem } from '@/types/rwc';

type WorkspaceTab = 'logger' | 'import' | 'review' | 'print';

export function RwcWorkspace() {
  const profile = useStaffProfile();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    profile.role === 'teacher' ? 'logger' : 'review'
  );
  const [activeSchemeId, setActiveSchemeId] = useState<string>('scheme-g10-eng-t1-2026');
  const [cloning, setCloning] = useState(false);

  const schemes = useLiveQuery(() => rwcDb.schemes.toArray(), [], [] as Scheme[]);

  useEffect(() => {
    if (schemes.length > 0 && !schemes.some((s) => s.id === activeSchemeId)) {
      setActiveSchemeId(schemes[0].id);
    }
  }, [schemes, activeSchemeId]);

  const handleCloneForStream = async () => {
    const sourceScheme = schemes.find((s) => s.id === activeSchemeId);
    if (!sourceScheme) return;

    const targetStream = window.prompt(
      `Clone "${sourceScheme.title}" for which parallel stream? (e.g., North, South, Blue)`,
      'North'
    );
    if (!targetStream || !targetStream.trim()) return;

    setCloning(true);
    try {
      const now = new Date().toISOString();
      const newSchemeId = `scheme-clone-${Date.now().toString(36)}`;
      const clonedScheme: Scheme = {
        ...sourceScheme,
        id: newSchemeId,
        schoolCode: profile.schoolCode,
        department: profile.department,
        stream: targetStream.trim(),
        title: `${sourceScheme.gradeOrForm} ${sourceScheme.subject} (${targetStream.trim()}) — ${sourceScheme.term} Scheme`,
        teacherId: profile.id,
        teacherName: profile.fullName,
        createdAt: now,
        updatedAt: now,
      };

      const sourceEntries = await rwcDb.lessonEntries
        .where('[schemeId+week+lessonNo]')
        .between([sourceScheme.id, Dexie.minKey, Dexie.minKey], [sourceScheme.id, Dexie.maxKey, Dexie.maxKey])
        .toArray();

      const clonedEntries: LessonEntry[] = sourceEntries.map((entry, idx) => ({
        id: `${newSchemeId}-w${entry.week}-l${entry.lessonNo}-${idx + 1}`,
        schemeId: newSchemeId,
        week: entry.week,
        lessonNo: entry.lessonNo,
        scheduledDate: entry.scheduledDate,
        strandOrTopic: entry.strandOrTopic,
        subStrandOrSubTopic: entry.subStrandOrSubTopic,
        plannedWork: entry.plannedWork,
        workCovered: '',
        remarks: '',
        lessonStatus: 'planned',
        approvalStatus: 'draft',
        updatedAt: now,
        syncStatus: 0,
      }));

      await rwcDb.transaction('rw', rwcDb.schemes, rwcDb.lessonEntries, rwcDb.syncQueue, async () => {
        await rwcDb.schemes.put(clonedScheme);
        await rwcDb.lessonEntries.bulkPut(clonedEntries);

        const queueItems: SyncQueueItem[] = [
          {
            id: `sync-scheme-${clonedScheme.id}`,
            entityType: 'scheme',
            entityId: clonedScheme.id,
            operation: 'upsert',
            payload: clonedScheme as unknown as Record<string, unknown>,
            retryCount: 0,
            createdAt: now,
            nextAttemptAt: now,
          },
          ...clonedEntries.map((lesson) => {
            const { syncStatus: _ignored, ...serverPayload } = lesson;
            return {
              id: `sync-lesson-${lesson.id}`,
              entityType: 'lesson_entry' as const,
              entityId: lesson.id,
              operation: 'upsert' as const,
              payload: serverPayload as unknown as Record<string, unknown>,
              retryCount: 0,
              createdAt: now,
              nextAttemptAt: now,
            };
          }),
        ];

        await rwcDb.syncQueue.bulkPut(queueItems);
      });

      if (navigator.onLine) {
        await flushSyncQueue(true);
      }

      setActiveSchemeId(newSchemeId);
      setActiveTab('logger');
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 py-3 pb-12">
      <nav
        aria-label="Workspace Views"
        className="no-print flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'logger', label: 'Lesson Logger' },
              { id: 'import', label: '+ KICD Scheme' },
              { id: 'review', label: 'HoS / HoD / D.P. Sign-Off' },
              { id: 'print', label: 'QASO / TSC Print' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {schemes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Active Scheme of Work"
              value={activeSchemeId}
              onChange={(e) => setActiveSchemeId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900"
            >
              {schemes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.teacherName})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={cloning}
              onClick={handleCloneForStream}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {cloning ? 'Cloning...' : 'Clone Stream'}
            </button>
          </div>
        )}
      </nav>

      {activeTab === 'logger' && <MobileLessonLogger schemeId={activeSchemeId} />}
      {activeTab === 'import' && (
        <SchemeImporterPanel
          profile={profile}
          onSchemeCreated={(newId) => {
            setActiveSchemeId(newId);
            setActiveTab('logger');
          }}
        />
      )}
      {activeTab === 'review' && (
        <ReviewAndSignOffPanel schemeId={activeSchemeId} profile={profile} />
      )}
      {activeTab === 'print' && (
        <PrintableRwcRegister schemeId={activeSchemeId} profile={profile} />
      )}
    </div>
  );
}