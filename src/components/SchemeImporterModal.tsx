'use client';

import React, { useState } from 'react';
import { rwcDb } from '@/db/rwcDb';
import { flushSyncQueue } from '@/db/syncWorker';
import type { LessonEntry, Scheme, SyncQueueItem, TeacherProfile } from '@/types/rwc';

interface SchemeImporterPanelProps {
  profile: TeacherProfile;
  onSchemeCreated: (newSchemeId: string) => void;
}

const SAMPLE_KICD_CSV = `Week,Lesson,Date,Strand,Sub-Strand,Planned Work
5,1,2026-02-10,Reading,Intensive Reading: Set Text Analysis,Analyze key themes and character motivation in Act 1 Scene 1.
5,2,2026-02-12,Grammar,Complex Sentences & Clauses,Identify and construct sentences using subordinating conjunctions.
6,1,2026-02-17,Writing,Functional Writing: Official Letters,Draft a formal application letter with proper salutation and sign-off.`;

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function SchemeImporterPanel({ profile, onSchemeCreated }: SchemeImporterPanelProps) {
  const [curriculum, setCurriculum] = useState<'CBC' | '8-4-4' | 'Custom'>('CBC');
  const [subject, setSubject] = useState('English');
  const [gradeOrForm, setGradeOrForm] = useState('Grade 10');
  const [stream, setStream] = useState('West');
  const [term, setTerm] = useState('Term 1');
  const [year, setYear] = useState(2026);
  const [csvText, setCsvText] = useState(SAMPLE_KICD_CSV);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_KICD_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'kicd_scheme_template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (typeof ev.target?.result === 'string') {
        setCsvText(ev.target.result);
        setStatusMessage(`Loaded file "${file.name}". Review rows below and click Import Scheme.`);
        setIsError(false);
      }
    };
    reader.readAsText(file);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsImporting(true);
    setStatusMessage(null);
    setIsError(false);

    try {
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      if (lines.length < 2) {
        throw new Error('CSV must include a header row and at least one lesson row.');
      }

      const dataLines = lines.slice(1);
      const now = new Date().toISOString();
      const slug = `${gradeOrForm}-${subject}-${term}-${year}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      const schemeId = `scheme-${slug}-${Date.now().toString(36)}`;

      const newScheme: Scheme = {
        id: schemeId,
        schoolCode: profile.schoolCode,
        department: profile.department,
        title: `${gradeOrForm} ${subject} — ${term} Scheme of Work`,
        curriculum,
        subject: subject.trim(),
        gradeOrForm: gradeOrForm.trim(),
        stream: stream.trim() || undefined,
        term,
        year: Number(year),
        teacherId: profile.id,
        teacherName: profile.fullName,
        createdAt: now,
        updatedAt: now,
      };

      const parsedLessons: LessonEntry[] = dataLines.map((line, index) => {
        const cols = parseCsvLine(line);
        if (cols.length < 6) {
          throw new Error(
            `Row ${index + 2} has only ${cols.length} column(s). Expected 6: Week, Lesson, Date, Strand, Sub-Strand, Planned Work.`
          );
        }

        const week = Number(cols[0]);
        const lessonNo = Number(cols[1]);
        if (!Number.isInteger(week) || week < 1 || !Number.isInteger(lessonNo) || lessonNo < 1) {
          throw new Error(`Row ${index + 2} has invalid Week ("${cols[0]}") or Lesson ("${cols[1]}").`);
        }

        return {
          id: `${schemeId}-w${week}-l${lessonNo}-${index + 1}`,
          schemeId,
          week,
          lessonNo,
          scheduledDate: cols[2] || undefined,
          strandOrTopic: cols[3],
          subStrandOrSubTopic: cols[4],
          plannedWork: cols[5],
          workCovered: '',
          remarks: '',
          lessonStatus: 'planned',
          approvalStatus: 'draft',
          updatedAt: now,
          syncStatus: 0,
        };
      });

      await rwcDb.transaction('rw', rwcDb.schemes, rwcDb.lessonEntries, rwcDb.syncQueue, async () => {
        await rwcDb.schemes.put(newScheme);
        await rwcDb.lessonEntries.bulkPut(parsedLessons);

        const queueItems: SyncQueueItem[] = [
          {
            id: `sync-scheme-${newScheme.id}`,
            entityType: 'scheme',
            entityId: newScheme.id,
            operation: 'upsert',
            payload: newScheme as unknown as Record<string, unknown>,
            retryCount: 0,
            createdAt: now,
            nextAttemptAt: now,
          },
          ...parsedLessons.map((lesson) => {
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

      setStatusMessage(`Imported ${parsedLessons.length} lessons into "${newScheme.title}".`);
      onSchemeCreated(newScheme.id);
    } catch (err) {
      setIsError(true);
      setStatusMessage(err instanceof Error ? err.message : 'Failed to parse KICD CSV scheme.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <form
      onSubmit={handleImport}
      className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            KICD Scheme Onboarding
          </p>
          <h2 className="text-base font-bold text-slate-900">Import Scheme of Work (CSV)</h2>
        </div>
        <button
          type="button"
          onClick={handleDownloadSample}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
        >
          Download Sample CSV
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Curriculum</span>
          <select
            value={curriculum}
            onChange={(e) => setCurriculum(e.target.value as 'CBC' | '8-4-4' | 'Custom')}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
          >
            <option value="CBC">CBC (Grade 7–12)</option>
            <option value="8-4-4">8-4-4 (Form 1–4)</option>
            <option value="Custom">Custom</option>
          </select>
        </label>

        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Subject</span>
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
          />
        </label>

        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Grade / Form</span>
          <input
            type="text"
            required
            value={gradeOrForm}
            onChange={(e) => setGradeOrForm(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
          />
        </label>

        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Stream</span>
          <input
            type="text"
            value={stream}
            onChange={(e) => setStream(e.target.value)}
            placeholder="e.g. East"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
          />
        </label>

        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Term</span>
          <select
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
          >
            <option value="Term 1">Term 1</option>
            <option value="Term 2">Term 2</option>
            <option value="Term 3">Term 3</option>
          </select>
        </label>

        <label className="block">
          <span className="text-xs font-semibold text-slate-700">Academic Year</span>
          <input
            type="number"
            required
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900"
          />
        </label>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-slate-700">
            CSV Rows (Columns: Week, Lesson, Date, Strand, Sub-Strand, Planned Work)
          </label>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
          />
        </div>
        <textarea
          rows={6}
          required
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
        />
      </div>

      {statusMessage && (
        <p
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            isError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-900'
          }`}
        >
          {statusMessage}
        </p>
      )}

      <button
        type="submit"
        disabled={isImporting}
        className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
      >
        {isImporting ? 'Importing Scheme...' : 'Create Scheme & Populate Lessons'}
      </button>
    </form>
  );
}