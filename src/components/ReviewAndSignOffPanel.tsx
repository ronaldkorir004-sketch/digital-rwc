'use client';

import React, { useState } from 'react';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { rwcDb, saveLessonEntryOffline } from '@/db/rwcDb';
import { flushSyncQueue } from '@/db/syncWorker';
import { pullSchoolSchemesAndEntries } from '@/lib/supabaseClient';
import type { ApprovalStatus, LessonEntry, TeacherProfile } from '@/types/rwc';

interface ReviewAndSignOffPanelProps {
  schemeId: string;
  profile: TeacherProfile;
}

const ROLE_CONFIG: Record<
  string,
  {
    title: string;
    actionLabel: string;
    targetStatus: ApprovalStatus;
    eligibleInputStatuses: ApprovalStatus[];
  }
> = {
  hos: {
    title: 'Head of Subject (HoS) Verification',
    actionLabel: 'Verify & Forward to HoD',
    targetStatus: 'verified_by_hos',
    eligibleInputStatuses: ['submitted_to_hos', 'submitted'],
  },
  hod: {
    title: 'Head of Department (HoD) Approval',
    actionLabel: 'Approve & Forward to D/Principal',
    targetStatus: 'approved_by_hod',
    eligibleInputStatuses: ['verified_by_hos', 'submitted_to_hos', 'submitted'],
  },
  deputy_principal: {
    title: 'Deputy Principal Final Sign-Off',
    actionLabel: 'Final Sign-Off & QASO Lock',
    targetStatus: 'final_approved',
    eligibleInputStatuses: ['approved_by_hod', 'approved', 'verified_by_hos'],
  },
  principal_or_qaso: {
    title: 'Principal / QASO Audit Lock',
    actionLabel: 'Final Sign-Off & QASO Lock',
    targetStatus: 'final_approved',
    eligibleInputStatuses: ['approved_by_hod', 'approved', 'verified_by_hos'],
  },
};

export function ReviewAndSignOffPanel({ schemeId, profile }: ReviewAndSignOffPanelProps) {
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});
  const [onlyExceptions, setOnlyExceptions] = useState(false);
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

  const roleRule = ROLE_CONFIG[profile.role] ?? null;

  const displayedEntries = onlyExceptions
    ? entries.filter((e) => e.lessonStatus === 'missed' || e.lessonStatus === 'partially_covered')
    : entries;

  const eligibleForBatch = roleRule
    ? entries.filter((e) => roleRule.eligibleInputStatuses.includes(e.approvalStatus))
    : [];

  const applyEndorsement = async (entry: LessonEntry, decision: ApprovalStatus, customNote?: string) => {
    const rawNote = (customNote ?? remarksMap[entry.id] ?? '').trim();
    const stamp = `${rawNote ? `${rawNote} — ` : ''}${profile.fullName} (${new Date().toLocaleDateString('en-KE')})`;

    const nextHosRemarks =
      decision === 'verified_by_hos' || (profile.role === 'hos' && decision === 'needs_revision')
        ? stamp
        : entry.hosRemarks;

    const nextHodRemarks =
      decision === 'approved_by_hod' || (profile.role === 'hod' && decision === 'needs_revision')
        ? stamp
        : entry.hodRemarks;

    const nextDpRemarks =
      decision === 'final_approved' ||
      ((profile.role === 'deputy_principal' || profile.role === 'principal_or_qaso') &&
        decision === 'needs_revision')
        ? stamp
        : entry.dpRemarks;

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
        hosRemarks: nextHosRemarks,
        hodRemarks: nextHodRemarks,
        dpRemarks: nextDpRemarks,
        coveredAt: entry.coveredAt,
      },
      0
    );
  };

  const handleSingleDecision = async (entry: LessonEntry, decision: ApprovalStatus) => {
    setBusyId(entry.id);
    setBanner(null);

    try {
      const note = (remarksMap[entry.id] ?? '').trim();
      if (decision === 'needs_revision' && note.length < 3) {
        setBanner('Enter brief revision feedback before returning an entry to the teacher.');
        setBusyId(null);
        return;
      }

      await applyEndorsement(entry, decision, note);
      if (navigator.onLine) {
        await flushSyncQueue(true);
      }

      setBanner(
        decision === 'needs_revision'
          ? `Wk ${entry.week} Lesson ${entry.lessonNo} returned to teacher for revision.`
          : `Wk ${entry.week} Lesson ${entry.lessonNo} updated to ${decision.replace(/_/g, ' ').toUpperCase()}.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleBatchSignOff = async () => {
    if (!roleRule || eligibleForBatch.length === 0) return;
    setBusyId('batch');
    setBanner(null);

    try {
      for (const entry of eligibleForBatch) {
        await applyEndorsement(entry, roleRule.targetStatus, 'Batch verified');
      }
      if (navigator.onLine) {
        await flushSyncQueue(true);
      }
      setBanner(
        `Batch signed off ${eligibleForBatch.length} lesson(s) → ${roleRule.targetStatus.replace(/_/g, ' ').toUpperCase()}.`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRefreshCloud = async () => {
    setBusyId('refresh');
    try {
      await pullSchoolSchemesAndEntries();
      setBanner('Refreshed departmental submissions from cloud.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            4-Tier Kenyan RWC Governance (Teacher → HoS → HoD → D/Principal)
          </p>
          <h2 className="text-base font-bold text-slate-900">
            {roleRule ? roleRule.title : 'Departmental Governance Trail'} —{' '}
            {scheme ? scheme.title : 'Loading...'}
          </h2>
          {scheme && (
            <p className="mt-0.5 text-xs text-slate-600">
              Teacher: <strong>{scheme.teacherName}</strong> • {scheme.gradeOrForm}{' '}
              {scheme.stream ?? ''} ({scheme.subject})
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyId === 'refresh'}
            onClick={handleRefreshCloud}
            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            {busyId === 'refresh' ? 'Pulling...' : 'Refresh Cloud'}
          </button>

          {roleRule && eligibleForBatch.length > 0 && (
            <button
              type="button"
              disabled={busyId === 'batch'}
              onClick={handleBatchSignOff}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {busyId === 'batch'
                ? 'Signing Off...'
                : `${roleRule.actionLabel} (${eligibleForBatch.length})`}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
        <span className="font-medium text-slate-700">
          Showing {displayedEntries.length} of {entries.length} lesson(s)
        </span>
        <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-800">
          <input
            type="checkbox"
            checked={onlyExceptions}
            onChange={(e) => setOnlyExceptions(e.target.checked)}
            className="rounded border-slate-300 text-indigo-600"
          />
          Flagged Exceptions Only (Missed / Partially Covered)
        </label>
      </div>

      {!roleRule && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          Signed in as <strong>Subject Teacher</strong>. Sign-off actions unlock for{' '}
          <strong>Head of Subject (HoS)</strong>, <strong>Head of Department (HoD)</strong>, and{' '}
          <strong>Deputy Principal / Principal</strong>.
        </div>
      )}

      {banner && (
        <p className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-950">
          {banner}
        </p>
      )}

      <div className="space-y-3">
        {displayedEntries.map((entry) => {
          const isFinal = entry.approvalStatus === 'final_approved';
          const isEligible = roleRule
            ? roleRule.eligibleInputStatuses.includes(entry.approvalStatus)
            : false;

          return (
            <div
              key={entry.id}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Wk {entry.week} • Lesson {entry.lessonNo} ({entry.scheduledDate ?? 'No date'})
                </span>
                <div className="flex items-center gap-1.5">
                  {(entry.lessonStatus === 'missed' ||
                    entry.lessonStatus === 'partially_covered') && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-900">
                      {entry.lessonStatus.replace('_', ' ')}
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                      isFinal
                        ? 'bg-emerald-100 text-emerald-900'
                        : entry.approvalStatus === 'approved_by_hod'
                          ? 'bg-teal-100 text-teal-900'
                          : entry.approvalStatus === 'verified_by_hos'
                            ? 'bg-sky-100 text-sky-900'
                            : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {entry.approvalStatus.replace(/_/g, ' ')}
                  </span>
                </div>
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
                {entry.hosRemarks && (
                  <p className="mt-1 text-sky-900">
                    <strong>HoS Endorsement:</strong> {entry.hosRemarks}
                  </p>
                )}
                {entry.hodRemarks && (
                  <p className="mt-1 text-teal-900">
                    <strong>HoD Approval:</strong> {entry.hodRemarks}
                  </p>
                )}
                {entry.dpRemarks && (
                  <p className="mt-1 text-emerald-900">
                    <strong>Deputy Principal / QASO:</strong> {entry.dpRemarks}
                  </p>
                )}
              </div>

              {roleRule && (
                <div className="space-y-2 border-t border-slate-200 pt-2.5">
                  <input
                    type="text"
                    value={remarksMap[entry.id] ?? ''}
                    onChange={(e) =>
                      setRemarksMap((prev) => ({ ...prev, [entry.id]: e.target.value }))
                    }
                    placeholder="Optional endorsement comment (required if returning for revision)..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyId === entry.id || !isEligible}
                      onClick={() => handleSingleDecision(entry, roleRule.targetStatus)}
                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-45"
                    >
                      {entry.approvalStatus === roleRule.targetStatus || isFinal
                        ? 'Signed Off'
                        : roleRule.actionLabel}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === entry.id}
                      onClick={() => handleSingleDecision(entry, 'needs_revision')}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Request Revision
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