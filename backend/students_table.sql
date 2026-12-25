-- ====================================================================
-- STUDENTS TABLE EXTRA PROFILE COLUMNS (gender, dob) FOR SUPABASE
-- ====================================================================
-- Run this SQL query in your Supabase Dashboard -> SQL Editor
-- so gender and date of birth are stored directly in public.students.

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS gender TEXT;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS dob TEXT;
