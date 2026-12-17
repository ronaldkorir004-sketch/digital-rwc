export type SyncStatusCode = 0 | 1 | 2;

export type LessonStatus = 'planned' | 'covered' | 'partially_covered' | 'missed';

export type ApprovalStatus =
  | 'draft'
  | 'submitted'
  | 'submitted_to_hos'
  | 'verified_by_hos'
  | 'approved'
  | 'approved_by_hod'
  | 'final_approved'
  | 'needs_revision';

export type UserRole = 'teacher' | 'hos' | 'hod' | 'deputy_principal' | 'principal_or_qaso';

export interface TeacherProfile {
  id: string;
  schoolCode: string;
  schoolName: string;
  tscNumber?: string;
  fullName: string;
  department: string;
  subjectSpecialty?: string;
  role: UserRole;
}

export interface Scheme {
  id: string;
  schoolCode?: string;
  department?: string;
  title: string;
  curriculum: 'CBC' | '8-4-4' | 'Custom';
  subject: string;
  gradeOrForm: string;
  stream?: string;
  term: string;
  year: number;
  teacherId: string;
  teacherName: string;
  createdAt: string;
  updatedAt: string;
}

export interface LessonEntry {
  id: string;
  schemeId: string;
  week: number;
  lessonNo: number;
  scheduledDate?: string;
  strandOrTopic: string;
  subStrandOrSubTopic: string;
  plannedWork: string;
  workCovered: string;
  remarks: string;
  lessonStatus: LessonStatus;
  approvalStatus: ApprovalStatus;
  hosRemarks?: string;
  hodRemarks?: string;
  dpRemarks?: string;
  coveredAt?: string;
  updatedAt: string;
  syncStatus: SyncStatusCode;
}

export interface SyncQueueItem {
  id: string;
  entityType: 'scheme' | 'lesson_entry';
  entityId: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  retryCount: number;
  lastError?: string;
  createdAt: string;
  nextAttemptAt: string;
}