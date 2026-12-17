'use client';

import React, { useState } from 'react';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { rwcDb, saveLessonEntryOffline } from '@/db/rwcDb';
import { flushSyncQueue } from '@/db/syncWorker';
import type { ApprovalStatus, LessonEntry, TeacherProfile } from '@/types/rwc';

interface HodReviewPanelProps {
  schemeId: string;
  profile: TeacherProfile;
}

export function HodReviewPanel({ schemeId, profile }: HodReviewPanelProps) {
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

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

  const canApprove = profile.role === 'hod' || profile.role === 'principal_or_qaso';

  const handleDecision = async (entry: LessonEntry, decision: ApprovalStatus) => {
    setBusyId(entry.id);
    setBanner(null);

    try {
      const note = (remarksMap[entry.id] ?? entry.hodRemarks ?? '').trim();
      if (decision === 'needs_revision' && note.length < 3) {
        setBanner('Enter brief HoD revision feedback before returning an entry.');
        setBusyId(null);
        return;
      }

      const auditStamp = `${note ? `${note} — ` : ''}Verified by ${profile.fullName} (${new Date().toLocaleDateString('en-KE')})`;

      await saveLessonEntryOffline(
        {
          id: entry.id,
          schemeId: entry.schemeId,
          week: entry.week,
          lessonNo: entry.lessonNo,
          scheduledDate: entry.scheduledDate,
          strandOrTopic: entry.strandOrTopic,
          subStrandOrSubTopic: entry.subStrandOrSubTopic,
          plannedWork: entry.plannedWork,
          workCovered: entry.workCovered,
          remarks: entry.remarks,
          lessonStatus: entry.lessonStatus,
          approvalStatus: decision,
          hodRemarks: decision === 'approved' ? auditStamp : note,
          coveredAt: entry.coveredAt,
        },
        0
      );

      if (navigator.onLine) {
        await flushSyncQueue(true);
      }

      setBanner(
        decision === 'approved'
          ? `Wk ${entry.week} Lesson ${entry.lessonNo} approved and locked for TSC/QASO inspection.`
          : `Wk ${entry.week} Lesson ${entry.lessonNo} returned to teacher for revision.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="border-b border-slate-100 pb-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
          Departmental Quality Assurance
        </p>
        <h2 className="text-base font-bold text-slate-900">
          HoD &amp; QASO Verification — {scheme ? scheme.title : 'Loading...'}
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Approving an entry locks teacher edits to maintain TSC/QASO audit integrity.
        </p>
      </div>

      {!canApprove && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          You are currently signed in as <strong>Subject Teacher</strong>. Only staff with{' '}
          <strong>Head of Department (HoD)</strong> or <strong>Principal / QASO</strong> roles can
          approve and lock lesson entries.
        </div>
      )}

      {banner && (
        <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-950">
          {banner}
        </p>
      )}

      <div className="space-y-3">
        {entries.map((entry) => {
          const isApproved = entry.approvalStatus === 'approved';
          return (
            <div
              key={entry.id}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Wk {entry.week} • Lesson {entry.lessonNo} ({entry.scheduledDate ?? 'No date'})
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                    isApproved
                      ? 'bg-emerald-100 text-emerald-900'
                      : entry.approvalStatus === 'submitted'
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {entry.approvalStatus.replace('_', ' ')}
                </span>
              </div>

              <div className="text-xs text-slate-700">
                <p>
                  <strong>Sub-Strand:</strong> {entry.subStrandOrSubTopic}
                </p>
                <p className="mt-1">
                  <strong>Work Covered:</strong>{' '}
                  {entry.workCovered || <span className="italic text-slate-400">Not logged yet</span>}
                </p>
                {entry.remarks && (
                  <p className="mt-1">
                    <strong>Teacher Remarks:</strong> {entry.remarks}
                  </p>
                )}
              </div>

              {canApprove && (
                <div className="space-y-2 border-t border-slate-200 pt-2.5">
                  <input
                    type="text"
                    value={remarksMap[entry.id] ?? entry.hodRemarks ?? ''}
                    onChange={(e) =>
                      setRemarksMap((prev) => ({ ...prev, [entry.id]: e.target.value }))
                    }
                    placeholder="Optional HoD comment (required if returning for revision)..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === entry.id || isApproved}
                      onClick={() => handleDecision(entry, 'approved')}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {isApproved ? 'Approved & Locked' : 'Approve & Lock'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === entry.id}
                      onClick={() => handleDecision(entry, 'needs_revision')}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {isApproved ? 'Reopen for Revision' : 'Request Revision'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}