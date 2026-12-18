import { rwcDb } from '@/db/rwcDb';
import type { LessonEntry, Scheme } from '@/types/rwc';

export async function seedGrade10EnglishScheme(): Promise<{
  scheme: Scheme;
  entries: LessonEntry[];
}> {
  const now = new Date().toISOString();
  const schemeId = 'scheme-g10-eng-t1-2026';

  const scheme: Scheme = {
    id: schemeId,
    title: 'Grade 10 English — Term 1 Scheme of Work',
    curriculum: 'CBC',
    subject: 'English',
    gradeOrForm: 'Grade 10',
    stream: 'East',
    term: 'Term 1',
    year: 2026,
    teacherId: 'teacher-demo-01',
    teacherName: 'M. Kiprop',
    createdAt: now,
    updatedAt: now,
  };

  const entries: LessonEntry[] = [
    {
      id: 'lesson-g10-eng-w4-l1',
      schemeId,
      week: 4,
      lessonNo: 1,
      scheduledDate: '2026-02-03',
      strandOrTopic: 'Writing',
      subStrandOrSubTopic: 'Functional Writing: Writing Minutes',
      plannedWork:
        'Identify key parts of formal meeting minutes (title, attendance, apologies, agenda, resolutions, adjournment) and draft sample minutes.',
      workCovered:
        'Taught structure and tone of formal minutes; learners drafted sample club minutes in pairs.',
      remarks: 'Covered as planned; 3 learners need follow-up on action-item phrasing.',
      lessonStatus: 'covered',
      approvalStatus: 'submitted',
      coveredAt: now,
      updatedAt: now,
      syncStatus: 1,
    },
    {
      id: 'lesson-g10-eng-w4-l2',
      schemeId,
      week: 4,
      lessonNo: 2,
      scheduledDate: '2026-02-05',
      strandOrTopic: 'Writing',
      subStrandOrSubTopic: 'Functional Writing: Editing & Refining Minutes',
      plannedWork:
        'Review peer drafts for passive voice, clear resolutions, and accurate dates/venues; revise final copy.',
      workCovered: '',
      remarks: '',
      lessonStatus: 'planned',
      approvalStatus: 'draft',
      updatedAt: now,
      syncStatus: 1,
    },
  ];

  await rwcDb.transaction('rw', rwcDb.schemes, rwcDb.lessonEntries, async () => {
    await rwcDb.schemes.put(scheme);
    await rwcDb.lessonEntries.bulkPut(entries);
  });

  return { scheme, entries };
}
