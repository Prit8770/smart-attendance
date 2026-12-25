-- ====================================================================
-- STRICT ROW LEVEL SECURITY (RLS) POLICIES FOR SUPABASE
-- ====================================================================
-- IMPORTANT: Run this SQL in Supabase SQL Editor ONLY AFTER you have
-- set SUPABASE_SERVICE_ROLE_KEY in Render Environment Variables and in
-- backend/.env.local!
-- The Supabase service_role key bypasses RLS on your Express backend,
-- while these policies block direct public/anon browser & API access.
-- ====================================================================

-- 1. ADMIN TABLE
ALTER TABLE IF EXISTS public.admin ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on admin" ON public.admin;
DROP POLICY IF EXISTS "Deny public access on admin" ON public.admin;
CREATE POLICY "Deny public access on admin" ON public.admin FOR ALL USING (false) WITH CHECK (false);

-- 2. STUDENTS TABLE
ALTER TABLE IF EXISTS public.students ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on students" ON public.students;
DROP POLICY IF EXISTS "Deny public access on students" ON public.students;
CREATE POLICY "Deny public access on students" ON public.students FOR ALL USING (false) WITH CHECK (false);

-- 3. FACULTY TABLE
ALTER TABLE IF EXISTS public.faculty ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on faculty" ON public.faculty;
DROP POLICY IF EXISTS "Deny public access on faculty" ON public.faculty;
CREATE POLICY "Deny public access on faculty" ON public.faculty FOR ALL USING (false) WITH CHECK (false);

-- 4. ATTENDANCE TABLE
ALTER TABLE IF EXISTS public.attendance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on attendance" ON public.attendance;
DROP POLICY IF EXISTS "Deny public access on attendance" ON public.attendance;
CREATE POLICY "Deny public access on attendance" ON public.attendance FOR ALL USING (false) WITH CHECK (false);

-- 5. OTP TABLE
ALTER TABLE IF EXISTS public.otp ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on otp" ON public.otp;
DROP POLICY IF EXISTS "Deny public access on otp" ON public.otp;
CREATE POLICY "Deny public access on otp" ON public.otp FOR ALL USING (false) WITH CHECK (false);

-- 6. QR_SESSIONS TABLE
ALTER TABLE IF EXISTS public.qr_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on qr_sessions" ON public.qr_sessions;
DROP POLICY IF EXISTS "Deny public access on qr_sessions" ON public.qr_sessions;
CREATE POLICY "Deny public access on qr_sessions" ON public.qr_sessions FOR ALL USING (false) WITH CHECK (false);

-- 7. SETTINGS TABLE
ALTER TABLE IF EXISTS public.settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on settings" ON public.settings;
DROP POLICY IF EXISTS "Deny public access on settings" ON public.settings;
CREATE POLICY "Deny public access on settings" ON public.settings FOR ALL USING (false) WITH CHECK (false);

-- 8. COLLEGE_LOCATION TABLE
ALTER TABLE IF EXISTS public.college_location ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow backend full access on college_location" ON public.college_location;
DROP POLICY IF EXISTS "Deny public access on college_location" ON public.college_location;
CREATE POLICY "Deny public access on college_location" ON public.college_location FOR ALL USING (false) WITH CHECK (false);

-- 9. DEPARTMENTS, SEMESTERS, SUBJECTS, LEAVES, NOTICES TABLES
ALTER TABLE IF EXISTS public.departments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Deny public access on departments" ON public.departments;
CREATE POLICY "Deny public access on departments" ON public.departments FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE IF EXISTS public.semesters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Deny public access on semesters" ON public.semesters;
CREATE POLICY "Deny public access on semesters" ON public.semesters FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE IF EXISTS public.subjects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Deny public access on subjects" ON public.subjects;
CREATE POLICY "Deny public access on subjects" ON public.subjects FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE IF EXISTS public.leaves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Deny public access on leaves" ON public.leaves;
CREATE POLICY "Deny public access on leaves" ON public.leaves FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE IF EXISTS public.notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Deny public access on notices" ON public.notices;
CREATE POLICY "Deny public access on notices" ON public.notices FOR ALL USING (false) WITH CHECK (false);

-- 10. PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_students_enrollment_no ON public.students(enrollment_no);
CREATE INDEX IF NOT EXISTS idx_students_username ON public.students(username);
CREATE INDEX IF NOT EXISTS idx_students_semester ON public.students(semester);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance(date);
