'use client';

import React, { useEffect, useState } from 'react';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { getPendingSyncCount, rwcDb, saveLessonEntryOffline } from '@/db/rwcDb';
import { seedGrade10EnglishScheme } from '@/db/seedGrade10English';
import { flushSyncQueue, registerAutoSyncListeners } from '@/db/syncWorker';
import { pullSchoolSchemesAndEntries } from '@/lib/supabaseClient';
import type { ApprovalStatus, LessonEntry, LessonStatus } from '@/types/rwc';

interface MobileLessonLoggerProps {
  schemeId: string;
}

const SYNC_LABELS: Record<0 | 1 | 2, { text: string; className: string }> = {
  0: { text: 'Pending Sync', className: 'bg-amber-100 text-amber-900' },
  1: { text: 'Synced', className: 'bg-emerald-100 text-emerald-900' },
  2: { text: 'Retry Needed', className: 'bg-rose-100 text-rose-900' },
};

const LOCKED_APPROVAL_STATES: ApprovalStatus[] = [
  'verified_by_hos',
  'approved',
  'approved_by_hod',
  'final_approved',
];

export function MobileLessonLogger({ schemeId }: MobileLessonLoggerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lessonStatus, setLessonStatus] = useState<LessonStatus>('planned');
  const [approvalStatus, setApprovalStatus] = useState<ApprovalStatus>('draft');
  const [workCovered, setWorkCovered] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const scheme = useLiveQuery(() => rwcDb.schemes.get(schemeId), [schemeId]);
  const entries = useLiveQuery(
    () =>
      rwcDb.lessonEntries
        .where('[schemeId+week+lessonNo]')
        .between([schemeId, Dexie.minKey, Dexie.minKey], [schemeId, Dexie.maxKey, Dexie.maxKey])
        .toArray(),
    [schemeId],
    [] as LessonEntry[]
  );
  const pendingCount = useLiveQuery(() => getPendingSyncCount(), [], 0);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const updateOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    const cleanupSync = registerAutoSyncListeners();
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
      cleanupSync();
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const count = await rwcDb.lessonEntries.where('schemeId').equals(schemeId).count();
      if (active && count === 0 && schemeId === 'scheme-g10-eng-t1-2026') {
        await seedGrade10EnglishScheme();
      }
    })();
    return () => {
      active = false;
    };
  }, [schemeId]);

  useEffect(() => {
    if (entries.length > 0 && !entries.some((e) => e.id === selectedId)) {
      setSelectedId(entries[0].id);
    }
  }, [entries, selectedId]);

  const activeEntry = entries.find((item) => item.id === selectedId) ?? null;
  const isLockedByApproval = activeEntry
    ? LOCKED_APPROVAL_STATES.includes(activeEntry.approvalStatus)
    : false;

  useEffect(() => {
    if (!activeEntry) return;
    setLessonStatus(activeEntry.lessonStatus);
    setApprovalStatus(activeEntry.approvalStatus);
    setWorkCovered(activeEntry.workCovered);
    setRemarks(activeEntry.remarks);
    setFeedback(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntry?.id]);

  const coveredCount = entries.filter((e) => e.lessonStatus === 'covered').length;
  const partialOrMissedCount = entries.filter(
    (e) => e.lessonStatus === 'missed' || e.lessonStatus === 'partially_covered'
  ).length;
  const coveragePct = entries.length > 0 ? Math.round((coveredCount / entries.length) * 100) : 0;
  const upNextLesson = entries.find((e) => e.lessonStatus === 'planned') ?? null;

  const handleManualSync = async () => {
    if (!navigator.onLine) {
      setFeedback('Device is offline. Records are queued and will sync automatically once online.');
      return;
    }
    setIsSyncing(true);
    try {
      const result = await flushSyncQueue(true);
      await pullSchoolSchemesAndEntries();
      setFeedback(
        result.processed === 0
          ? 'Cloud sync and departmental statuses are up to date.'
          : result.failed > 0
            ? `Synced ${result.succeeded} record(s); ${result.failed} queued for retry.`
            : `Successfully synced ${result.succeeded} record(s) to cloud.`
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleQuickMarkCovered = (entry: LessonEntry) => {
    if (LOCKED_APPROVAL_STATES.includes(entry.approvalStatus)) return;
    setSelectedId(entry.id);
    setLessonStatus('covered');
    setWorkCovered(entry.workCovered.trim() ? entry.workCovered : entry.plannedWork);
    if (entry.approvalStatus === 'draft' || entry.approvalStatus === 'needs_revision') {
      setApprovalStatus('submitted_to_hos');
    }
    setFeedback('Pre-filled from planned work & staged for HoS. Tap Save Lesson Log to store.');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntry || isLockedByApproval) return;
    if (
      (lessonStatus === 'missed' || lessonStatus === 'partially_covered') &&
      remarks.trim().length < 5
    ) {
      setFeedback('Please enter brief remarks for missed or partially covered lessons.');
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const now = new Date().toISOString();
      const isCovered = lessonStatus === 'covered' || lessonStatus === 'partially_covered';
      await saveLessonEntryOffline(
        {
          id: activeEntry.id,
          schemeId: activeEntry.schemeId,
          week: activeEntry.week,
          lessonNo: activeEntry.lessonNo,
          scheduledDate: activeEntry.scheduledDate,
          strandOrTopic: activeEntry.strandOrTopic,
          subStrandOrSubTopic: activeEntry.subStrandOrSubTopic,
          plannedWork: activeEntry.plannedWork,
          workCovered: workCovered.trim(),
          remarks: remarks.trim(),
          lessonStatus,
          approvalStatus,
          hosRemarks: activeEntry.hosRemarks,
          hodRemarks: activeEntry.hodRemarks,
          dpRemarks: activeEntry.dpRemarks,
          coveredAt: isCovered ? activeEntry.coveredAt ?? now : activeEntry.coveredAt,
        },
        0
      );

      if (navigator.onLine) {
        const syncRes = await flushSyncQueue(true);
        setFeedback(
          syncRes.failed === 0
            ? 'Saved and synced to cloud.'
            : 'Saved offline. Cloud sync queued for automatic retry.'
        );
      } else {
        setFeedback('Saved offline (Pending Sync). Will upload automatically when online.');
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to save entry locally.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <header className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            Record of Work Covered
          </p>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`}
              />
              {isOnline ? 'Online' : 'Offline Mode'}
            </span>
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            >
              {isSyncing ? 'Syncing...' : `Sync Now${pendingCount > 0 ? ` (${pendingCount})` : ''}`}
            </button>
          </div>
        </div>
        <h1 className="mt-1.5 text-base font-bold text-slate-900">
          {scheme ? scheme.title : 'Loading Scheme...'}
        </h1>
        {scheme && (
          <p className="mt-1 text-xs text-slate-600">
            {scheme.gradeOrForm} {scheme.stream ? `• ${scheme.stream}` : ''} • {scheme.term}{' '}
            {scheme.year} • {scheme.teacherName}
          </p>
        )}
        <div className="mt-3 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              Syllabus Pacing: {coveredCount}/{entries.length} Covered ({coveragePct}%)
            </span>
            {partialOrMissedCount > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                {partialOrMissedCount} Catch-Up Flagged
              </span>
            )}
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${coveragePct}%` }} />
          </div>
        </div>
      </header>

      {upNextLesson && (
        <section className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-3.5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-800">
              Up Next • Wk {upNextLesson.week}, Lesson {upNextLesson.lessonNo}
              {upNextLesson.scheduledDate ? ` (${upNextLesson.scheduledDate})` : ''}
            </span>
            <button
              type="button"
              onClick={() => handleQuickMarkCovered(upNextLesson)}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              1-Tap Mark Covered
            </button>
          </div>
          <p className="mt-1 text-sm font-semibold text-slate-900">{upNextLesson.subStrandOrSubTopic}</p>
        </section>
      )}

      <section aria-label="Planned Lessons" className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            All Scheme Lessons ({entries.length})
          </h2>
          <span className="text-xs text-slate-500">Tap to open</span>
        </div>
        <div className="space-y-2">
          {entries.map((entry) => {
            const isSelected = entry.id === activeEntry?.id;
            const badge = SYNC_LABELS[entry.syncStatus];
            const entryLocked = LOCKED_APPROVAL_STATES.includes(entry.approvalStatus);
            return (
              <div
                key={entry.id}
                className={`rounded-xl border p-3 transition ${
                  isSelected ? 'border-indigo-600 bg-indigo-50/40 ring-1 ring-indigo-600' : 'border-slate-200 bg-white'
                }`}
              >
                <button type="button" onClick={() => setSelectedId(entry.id)} className="w-full text-left">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">
                      Wk {entry.week} • Lesson {entry.lessonNo}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge.className}`}>
                      {badge.text}
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-slate-900">{entry.subStrandOrSubTopic}</p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Status: <span className="font-medium capitalize">{entry.lessonStatus.replace('_', ' ')}</span> •{' '}
                    <span className="font-semibold capitalize text-indigo-800">
                      {entry.approvalStatus.replace(/_/g, ' ')}
                    </span>
                  </p>
                </button>
                {entry.lessonStatus === 'planned' && !entryLocked && (
                  <div className="mt-2.5 flex justify-end border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      onClick={() => handleQuickMarkCovered(entry)}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Mark Covered
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {activeEntry && (
        <form onSubmit={handleSave} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Edit Wk {activeEntry.week}, Lesson {activeEntry.lessonNo}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                <span className="font-semibold text-slate-700">Planned:</span> {activeEntry.plannedWork}
              </p>
            </div>
            {isLockedByApproval && (
              <span className="shrink-0 rounded-md bg-emerald-100 px-2 py-1 text-[11px] font-semibold uppercase text-emerald-900">
                {activeEntry.approvalStatus.replace(/_/g, ' ')} (Locked)
              </span>
            )}
          </div>

          {(activeEntry.hosRemarks || activeEntry.hodRemarks || activeEntry.dpRemarks) && (
            <div className="space-y-1.5 rounded-lg border border-indigo-100 bg-indigo-50/60 p-2.5 text-xs text-indigo-950">
              {activeEntry.hosRemarks && (
                <p><span className="font-semibold">HoS Verification:</span> {activeEntry.hosRemarks}</p>
              )}
              {activeEntry.hodRemarks && (
                <p><span className="font-semibold">HoD Sign-Off:</span> {activeEntry.hodRemarks}</p>
              )}
              {activeEntry.dpRemarks && (
                <p><span className="font-semibold">Deputy Principal / QASO:</span> {activeEntry.dpRemarks}</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Lesson Status</span>
              <select
                disabled={isLockedByApproval}
                value={lessonStatus}
                onChange={(e) => setLessonStatus(e.target.value as LessonStatus)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
              >
                <option value="planned">Planned</option>
                <option value="covered">Covered</option>
                <option value="partially_covered">Partially Covered</option>
                <option value="missed">Missed</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Routing Stage</span>
              <select
                disabled={isLockedByApproval}
                value={approvalStatus}
                onChange={(e) => setApprovalStatus(e.target.value as ApprovalStatus)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-100"
              >
                <option value="draft">Draft (Teacher)</option>
                <option value="submitted_to_hos">Submit to HoS</option>
                {activeEntry.approvalStatus === 'needs_revision' && (
                  <option value="needs_revision">Needs Revision</option>
                )}
                {isLockedByApproval && (
                  <option value={activeEntry.approvalStatus}>
                    {activeEntry.approvalStatus.replace(/_/g, ' ').toUpperCase()}
                  </option>
                )}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700">Work Covered</span>
            <textarea
              rows={3}
              disabled={isLockedByApproval}
              value={workCovered}
              onChange={(e) => setWorkCovered(e.target.value)}
              placeholder="Summarize what learners actually completed in class..."
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-900 disabled:bg-slate-100"
            />
          </label>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700">
              Remarks / Follow-up{' '}
              {(lessonStatus === 'missed' || lessonStatus === 'partially_covered') && (
                <span className="text-rose-600">*</span>
              )}
            </span>
            <textarea
              rows={2}
              disabled={isLockedByApproval}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Remedial notes, public holiday, or pacing remarks..."
              className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm text-slate-900 disabled:bg-slate-100"
            />
          </label>

          {feedback && (
            <p className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-800">{feedback}</p>
          )}

          {!isLockedByApproval && (
            <button
              type="submit"
              disabled={isSaving}
              className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save Lesson Log'}
            </button>
          )}
        </form>
      )}
    </div>
  );
}