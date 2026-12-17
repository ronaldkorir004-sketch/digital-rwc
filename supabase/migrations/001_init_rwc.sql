-- ============================================================================
-- Milestone B: Digital Record of Work Covered (RWC) — Schema & Role-Based RLS
-- Target: Supabase PostgreSQL (Kenyan Secondary / Senior School / JSS RWC)
-- ============================================================================

-- 1. Custom Enums matching src/types/rwc.ts
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('teacher', 'hod', 'principal_or_qaso');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.curriculum_type AS ENUM ('CBC', '8-4-4', 'Custom');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.lesson_status AS ENUM ('planned', 'covered', 'partially_covered', 'missed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.approval_status AS ENUM ('draft', 'submitted', 'approved', 'needs_revision');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. School & Staff Profiles (linked 1:1 to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  school_code TEXT NOT NULL,                 -- MOE / KNEC School Code
  school_name TEXT NOT NULL,
  tsc_number TEXT,                           -- TSC Number for official QASO/TSC registers
  full_name TEXT NOT NULL,
  department TEXT NOT NULL,                  -- e.g., 'Languages', 'Mathematics', 'Sciences'
  role public.user_role NOT NULL DEFAULT 'teacher',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_school_dept ON public.profiles (school_code, department);

-- 3. Schemes of Work (Term Header)
CREATE TABLE IF NOT EXISTS public.schemes (
  id TEXT PRIMARY KEY,                       -- Deterministic client UUID/ID for idempotent upsert
  school_code TEXT NOT NULL,
  department TEXT NOT NULL,
  title TEXT NOT NULL,
  curriculum public.curriculum_type NOT NULL DEFAULT 'CBC',
  subject TEXT NOT NULL,
  grade_or_form TEXT NOT NULL,               -- e.g., 'Grade 10', 'Form 3'
  stream TEXT,                               -- e.g., 'East', 'North'
  term TEXT NOT NULL,                        -- e.g., 'Term 1'
  year INTEGER NOT NULL CHECK (year >= 2020 AND year <= 2100),
  teacher_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  teacher_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_schemes_teacher ON public.schemes (teacher_id, year, term);
CREATE INDEX IF NOT EXISTS idx_schemes_school_dept ON public.schemes (school_code, department);

-- 4. Lesson Entries (Daily / Weekly RWC Rows)
CREATE TABLE IF NOT EXISTS public.lesson_entries (
  id TEXT PRIMARY KEY,                       -- Deterministic client UUID/ID for idempotent upsert
  scheme_id TEXT NOT NULL REFERENCES public.schemes(id) ON DELETE CASCADE,
  week INTEGER NOT NULL CHECK (week >= 1 AND week <= 20),
  lesson_no INTEGER NOT NULL CHECK (lesson_no >= 1 AND lesson_no <= 20),
  scheduled_date DATE,
  strand_or_topic TEXT NOT NULL,
  sub_strand_or_sub_topic TEXT NOT NULL,
  planned_work TEXT NOT NULL,
  work_covered TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  lesson_status public.lesson_status NOT NULL DEFAULT 'planned',
  approval_status public.approval_status NOT NULL DEFAULT 'draft',
  hod_remarks TEXT,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  covered_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_scheme_week_lesson UNIQUE (scheme_id, week, lesson_no),
  CONSTRAINT chk_missed_requires_remarks CHECK (
    lesson_status NOT IN ('missed', 'partially_covered')
    OR length(trim(remarks)) >= 5
  )
);

CREATE INDEX IF NOT EXISTS idx_lesson_entries_scheme ON public.lesson_entries (scheme_id, week, lesson_no);
CREATE INDEX IF NOT EXISTS idx_lesson_entries_approval ON public.lesson_entries (approval_status);

-- 5. Database-Level Integrity Trigger (Prevents tampering with HoD-approved rows)
CREATE OR REPLACE FUNCTION public.guard_approved_lesson_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  actor_role public.user_role;
BEGIN
  SELECT role INTO actor_role FROM public.profiles WHERE id = auth.uid();

  -- Once approved, teachers cannot alter lesson content or status
  IF OLD.approval_status = 'approved' AND actor_role = 'teacher' THEN
    RAISE EXCEPTION 'Record is locked after HoD approval and cannot be modified by teacher.';
  END IF;

  -- Stamp approval metadata when HoD approves
  IF NEW.approval_status = 'approved' AND OLD.approval_status IS DISTINCT FROM 'approved' THEN
    NEW.approved_by := auth.uid();
    NEW.approved_at := NOW();
  END IF;

  -- Clear approval metadata if HoD sends record back for revision
  IF NEW.approval_status = 'needs_revision' THEN
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_approved_lesson_entry ON public.lesson_entries;
CREATE TRIGGER trg_guard_approved_lesson_entry
  BEFORE UPDATE ON public.lesson_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_approved_lesson_entry();

-- 6. Helper Functions for RLS Policies
CREATE OR REPLACE FUNCTION public.current_user_school()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT school_code FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT department FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

-- 7. Enable Row-Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_entries ENABLE ROW LEVEL SECURITY;

-- PROFILES Policies
CREATE POLICY "Users can view colleagues in same school"
  ON public.profiles FOR SELECT
  USING (school_code = public.current_user_school());

CREATE POLICY "Users can update own profile name or TSC number"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND role = public.current_user_role());

-- SCHEMES Policies
CREATE POLICY "School staff can read schemes within scope"
  ON public.schemes FOR SELECT
  USING (
    school_code = public.current_user_school()
    AND (
      teacher_id = auth.uid()
      OR (public.current_user_role() = 'hod' AND department = public.current_user_department())
      OR public.current_user_role() = 'principal_or_qaso'
    )
  );

CREATE POLICY "Teachers and HoDs can insert own schemes"
  ON public.schemes FOR INSERT
  WITH CHECK (
    school_code = public.current_user_school()
    AND teacher_id = auth.uid()
    AND public.current_user_role() IN ('teacher', 'hod')
  );

CREATE POLICY "Teachers and HoDs can update own schemes"
  ON public.schemes FOR UPDATE
  USING (teacher_id = auth.uid())
  WITH CHECK (teacher_id = auth.uid());

-- LESSON_ENTRIES Policies
CREATE POLICY "Read lesson entries based on role scope"
  ON public.lesson_entries FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.schemes s
      WHERE s.id = lesson_entries.scheme_id
        AND s.school_code = public.current_user_school()
        AND (
          s.teacher_id = auth.uid()
          OR (public.current_user_role() = 'hod' AND s.department = public.current_user_department())
          OR public.current_user_role() = 'principal_or_qaso'
        )
    )
  );

CREATE POLICY "Teachers insert entries for own schemes"
  ON public.lesson_entries FOR INSERT
  WITH CHECK (
    approval_status IN ('draft', 'submitted')
    AND EXISTS (
      SELECT 1 FROM public.schemes s
      WHERE s.id = lesson_entries.scheme_id
        AND s.teacher_id = auth.uid()
    )
  );

CREATE POLICY "Teachers update own unapproved entries"
  ON public.lesson_entries FOR UPDATE
  USING (
    approval_status <> 'approved'
    AND EXISTS (
      SELECT 1 FROM public.schemes s
      WHERE s.id = lesson_entries.scheme_id
        AND s.teacher_id = auth.uid()
    )
  )
  WITH CHECK (
    approval_status IN ('draft', 'submitted')
    AND EXISTS (
      SELECT 1 FROM public.schemes s
      WHERE s.id = lesson_entries.scheme_id
        AND s.teacher_id = auth.uid()
    )
  );

CREATE POLICY "HoDs review and approve department entries"
  ON public.lesson_entries FOR UPDATE
  USING (
    public.current_user_role() = 'hod'
    AND EXISTS (
      SELECT 1 FROM public.schemes s
      WHERE s.id = lesson_entries.scheme_id
        AND s.school_code = public.current_user_school()
        AND s.department = public.current_user_department()
    )
  )
  WITH CHECK (
    approval_status IN ('submitted', 'approved', 'needs_revision')
  );
