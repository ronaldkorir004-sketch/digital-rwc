import { createClient } from '@supabase/supabase-js';
import { rwcDb } from '@/db/rwcDb';
import type { LessonEntry, Scheme } from '@/types/rwc';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export function mapPayloadToSnakeCase(
  entityType: 'scheme' | 'lesson_entry',
  payload: Record<string, unknown>
): Record<string, unknown> {
  if (entityType === 'scheme') {
    return {
      id: payload.id,
      school_code: payload.schoolCode ?? null,
      department: payload.department ?? null,
      title: payload.title,
      curriculum: payload.curriculum,
      subject: payload.subject,
      grade_or_form: payload.gradeOrForm,
      stream: payload.stream ?? null,
      term: payload.term,
      year: payload.year,
      teacher_id: payload.teacherId,
      teacher_name: payload.teacherName,
      created_at: payload.createdAt,
      updated_at: payload.updatedAt,
    };
  }

  return {
    id: payload.id,
    scheme_id: payload.schemeId,
    week: payload.week,
    lesson_no: payload.lessonNo,
    scheduled_date: payload.scheduledDate ?? null,
    strand_or_topic: payload.strandOrTopic,
    sub_strand_or_sub_topic: payload.subStrandOrSubTopic,
    planned_work: payload.plannedWork,
    work_covered: payload.workCovered,
    remarks: payload.remarks,
    lesson_status: payload.lessonStatus,
    approval_status: payload.approvalStatus,
    hos_remarks: payload.hosRemarks ?? null,
    hod_remarks: payload.hodRemarks ?? null,
    dp_remarks: payload.dpRemarks ?? null,
    covered_at: payload.coveredAt ?? null,
    updated_at: payload.updatedAt,
  };
}

export async function pullSchoolSchemesAndEntries(): Promise<number> {
  if (typeof window === 'undefined' || !navigator.onLine) return 0;

  const { data: remoteSchemes, error: schemeErr } = await supabase
    .from('schemes')
    .select('*');

  if (schemeErr || !remoteSchemes || remoteSchemes.length === 0) return 0;

  const mappedSchemes: Scheme[] = remoteSchemes.map((row) => ({
    id: row.id,
    schoolCode: row.school_code ?? undefined,
    department: row.department ?? undefined,
    title: row.title,
    curriculum: row.curriculum,
    subject: row.subject,
    gradeOrForm: row.grade_or_form,
    stream: row.stream ?? undefined,
    term: row.term,
    year: row.year,
    teacherId: row.teacher_id,
    teacherName: row.teacher_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  const schemeIds = mappedSchemes.map((s) => s.id);
  const { data: remoteEntries, error: entryErr } = await supabase
    .from('lesson_entries')
    .select('*')
    .in('scheme_id', schemeIds);

  if (entryErr) return 0;

  const pendingIds = new Set(
    (await rwcDb.syncQueue.toArray()).map((q) => q.entityId)
  );

  await rwcDb.transaction('rw', rwcDb.schemes, rwcDb.lessonEntries, async () => {
    for (const s of mappedSchemes) {
      if (!pendingIds.has(s.id)) {
        await rwcDb.schemes.put(s);
      }
    }

    for (const row of remoteEntries ?? []) {
      if (pendingIds.has(row.id)) continue;
      const mappedEntry: LessonEntry = {
        id: row.id,
        schemeId: row.scheme_id,
        week: row.week,
        lessonNo: row.lesson_no,
        scheduledDate: row.scheduled_date ?? undefined,
        strandOrTopic: row.strand_or_topic,
        subStrandOrSubTopic: row.sub_strand_or_sub_topic,
        plannedWork: row.planned_work,
        workCovered: row.work_covered ?? '',
        remarks: row.remarks ?? '',
        lessonStatus: row.lesson_status,
        approvalStatus: row.approval_status,
        hosRemarks: row.hos_remarks ?? undefined,
        hodRemarks: row.hod_remarks ?? undefined,
        dpRemarks: row.dp_remarks ?? undefined,
        coveredAt: row.covered_at ?? undefined,
        updatedAt: row.updated_at,
        syncStatus: 1,
      };
      await rwcDb.lessonEntries.put(mappedEntry);
    }
  });

  return mappedSchemes.length;
}