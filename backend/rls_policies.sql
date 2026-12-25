-- ====================================================================
-- STRICT ROW LEVEL SECURITY (RLS) POLICIES FOR SUPABASE
-- ====================================================================
-- IMPORTANT: Run this SQL in Supabase SQL Editor ONLY AFTER you have
-- set SUPABASE_SERVICE_ROLE_KEY in Render Environment Variables and in
-- backend/.env.local!
-- The Supabase service_role key bypasses RLS on your Express backend,
-- while these policies block direct public/anon browser & API access.
-- ====================================================================

DO $$
DECLARE
  tbl text;
  pol record;
  target_tables text[] := ARRAY[
    'admin', 'attendance', 'college_location', 'departments',
    'faculty', 'leaves', 'notices', 'otp', 'qr_sessions',
    'semesters', 'settings', 'students', 'subjects'
  ];
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL USING (false) WITH CHECK (false)',
        'Deny public access on ' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_students_enrollment_no ON public.students(enrollment_no);
CREATE INDEX IF NOT EXISTS idx_students_username ON public.students(username);
CREATE INDEX IF NOT EXISTS idx_students_semester ON public.students(semester);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance(date);
