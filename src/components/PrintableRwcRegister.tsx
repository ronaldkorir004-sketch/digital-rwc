'use client';

import React from 'react';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { rwcDb } from '@/db/rwcDb';
import type { LessonEntry, TeacherProfile } from '@/types/rwc';

interface PrintableRwcRegisterProps {
  schemeId: string;
  profile: TeacherProfile;
}

export function PrintableRwcRegister({ schemeId, profile }: PrintableRwcRegisterProps) {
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

  const coveredCount = entries.filter((e) => e.lessonStatus === 'covered').length;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Official QASO / TSC Inspection Register</h2>
          <p className="text-xs text-slate-600">
            Includes full Teacher → HoS → HoD → Deputy Principal sign-off chain.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          Print / Save Official PDF
        </button>
      </div>

      <section className="print-sheet rounded-2xl border border-slate-300 bg-white p-6 text-slate-900 shadow-sm">
        <header className="border-b-2 border-slate-900 pb-3 text-center">
          <p className="text-[11px] font-bold uppercase tracking-widest text-slate-600">
            Republic of Kenya • Ministry of Education
          </p>
          <h1 className="mt-1 text-lg font-extrabold uppercase tracking-wide">
            {profile.schoolName}
          </h1>
          <p className="text-xs font-semibold text-slate-700">
            MOE / KNEC Code: {profile.schoolCode} • Department of {scheme?.department ?? profile.department}
          </p>
          <h2 className="mt-2 inline-block border border-slate-900 px-3 py-0.5 text-xs font-bold uppercase tracking-wider">
            Official Record of Work Covered (RWC)
          </h2>
        </header>

        <div className="mt-3 grid grid-cols-2 gap-2 border-b border-slate-300 pb-3 text-xs sm:grid-cols-4">
          <div>
            <span className="font-bold">Subject:</span> {scheme?.subject ?? '—'}
          </div>
          <div>
            <span className="font-bold">Class / Form:</span> {scheme?.gradeOrForm ?? '—'}{' '}
            {scheme?.stream ?? ''}
          </div>
          <div>
            <span className="font-bold">Term / Year:</span> {scheme?.term ?? '—'} {scheme?.year ?? ''}
          </div>
          <div>
            <span className="font-bold">Coverage:</span> {coveredCount} / {entries.length} Lessons
          </div>
          <div className="col-span-2">
            <span className="font-bold">Subject Teacher:</span> {scheme?.teacherName ?? profile.fullName}
          </div>
          <div className="col-span-2">
            <span className="font-bold">TSC Number:</span> {profile.tscNumber || 'N/A'}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse border border-slate-900 text-left text-[10px]">
            <thead>
              <tr className="bg-slate-100 font-bold uppercase">
                <th className="border border-slate-900 px-1.5 py-1.5">Wk</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Lsn</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Date</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Strand / Sub-Strand</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Work Covered</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Remarks</th>
                <th className="border border-slate-900 px-1.5 py-1.5">Teacher</th>
                <th className="border border-slate-900 px-1.5 py-1.5">HoS Check</th>
                <th className="border border-slate-900 px-1.5 py-1.5">HoD / D.P. Sign</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="align-top">
                  <td className="border border-slate-900 px-1.5 py-1.5 font-semibold">{entry.week}</td>
                  <td className="border border-slate-900 px-1.5 py-1.5">{entry.lessonNo}</td>
                  <td className="border border-slate-900 px-1.5 py-1.5 whitespace-nowrap">
                    {entry.scheduledDate ?? '—'}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-1.5">
                    <div className="font-semibold">{entry.strandOrTopic}</div>
                    <div>{entry.subStrandOrSubTopic}</div>
                  </td>
                  <td className="border border-slate-900 px-1.5 py-1.5">
                    {entry.workCovered || `[${entry.lessonStatus.toUpperCase()}]`}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-1.5">{entry.remarks || '—'}</td>
                  <td className="border border-slate-900 px-1.5 py-1.5 whitespace-nowrap">
                    {entry.lessonStatus !== 'planned' ? (scheme?.teacherName ?? profile.fullName) : ''}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-1.5">
                    {entry.hosRemarks ||
                      (['verified_by_hos', 'approved_by_hod', 'final_approved'].includes(
                        entry.approvalStatus
                      )
                        ? 'Verified'
                        : 'Pending')}
                  </td>
                  <td className="border border-slate-900 px-1.5 py-1.5">
                    {entry.dpRemarks ||
                      entry.hodRemarks ||
                      (entry.approvalStatus === 'final_approved'
                        ? 'Final Approved'
                        : entry.approvalStatus === 'approved_by_hod' ||
                            entry.approvalStatus === 'approved'
                          ? 'HoD Approved'
                          : 'Pending')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="mt-6 grid grid-cols-3 gap-4 pt-4 text-[11px]">
          <div className="border-t border-slate-900 pt-1">
            <p className="font-bold">Head of Subject (HoS)</p>
            <p className="text-[10px] text-slate-600">Sign &amp; Date: ________________</p>
          </div>
          <div className="border-t border-slate-900 pt-1">
            <p className="font-bold">Head of Department (HoD)</p>
            <p className="text-[10px] text-slate-600">Sign &amp; Stamp: _______________</p>
          </div>
          <div className="border-t border-slate-900 pt-1">
            <p className="font-bold">Deputy Principal / Principal / QASO</p>
            <p className="text-[10px] text-slate-600">Sign &amp; Stamp: _______________</p>
          </div>
        </footer>
      </section>
    </div>
  );
}