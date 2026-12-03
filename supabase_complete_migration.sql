-- ==============================================================================
-- ABSAS SIMS - Comprehensive Database Migration
-- Architecture: Multi-Year Academic Calendar, Quarters, Sections, SHS Strands,
--               Faculty Positions, Student Lifecycle Archiving, Scholarships, 
--               Financial Transactions (OR), Policies, and Enrollments.
-- ==============================================================================

-- 1. Enable Necessary Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Clean up any broken legacy trigger on auth.users that references obsolete profiles/users tables
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

-- ==============================================================================
-- 2. ACADEMIC STRUCTURE: SCHOOL YEARS & QUARTERS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS school_years (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    year_label VARCHAR(50) UNIQUE NOT NULL, -- e.g. "2024-2025", "2025-2026"
    start_date DATE,
    end_date DATE,
    is_active BOOLEAN DEFAULT FALSE,
    semester_count INT DEFAULT 2, -- e.g. 2 semesters, 1 full year, 3 trimesters
    quarter_count INT DEFAULT 4,  -- e.g. 4 quarters, 2 semestral periods
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Migration support for existing school_years table
DO $$ 
BEGIN 
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='school_years' AND column_name='semester_count') THEN
        ALTER TABLE school_years ADD COLUMN semester_count INT DEFAULT 2;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='school_years' AND column_name='quarter_count') THEN
        ALTER TABLE school_years ADD COLUMN quarter_count INT DEFAULT 4;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS quarters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_year_id UUID REFERENCES school_years(id) ON DELETE CASCADE,
    quarter_number INT NOT NULL,
    quarter_name VARCHAR(100) NOT NULL, -- "1st Quarter", "2nd Quarter", etc.
    semester_name VARCHAR(100) DEFAULT '1st Semester', -- "1st Semester", "2nd Semester", etc.
    is_active BOOLEAN DEFAULT FALSE,
    is_grading_open BOOLEAN DEFAULT TRUE,
    start_date DATE,
    end_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT unique_sy_quarter UNIQUE (school_year_id, quarter_number)
);

-- Migration support for existing quarters table
DO $$ 
BEGIN 
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='quarters' AND column_name='semester_name') THEN
        ALTER TABLE quarters ADD COLUMN semester_name VARCHAR(100) DEFAULT '1st Semester';
    END IF;
END $$;

-- ==============================================================================
-- 3. SENIOR HIGH SCHOOL (SHS) STRANDS & TRACKS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS shs_strands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    strand_code VARCHAR(50) UNIQUE NOT NULL, -- "STEM", "ABM", "HUMSS", "GAS", "TVL"
    strand_name VARCHAR(255) NOT NULL,
    track_type VARCHAR(100) DEFAULT 'Academic Track', -- "Academic Track", "TVL Track"
    description TEXT,
    status VARCHAR(20) DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================================================
-- 4. DYNAMIC SECTIONS (Supports Multiple Sections Per Grade Level & SHS Strands)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    grade_level INT NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
    section_name VARCHAR(100) NOT NULL, -- e.g. "Diamond", "Emerald", "STEM-A"
    strand_id UUID REFERENCES shs_strands(id) ON DELETE SET NULL, -- NULL for Grades 1-10
    adviser_id BIGINT, -- Links to faculty(faculty_record_id)
    school_year_id UUID REFERENCES school_years(id) ON DELETE CASCADE,
    room_number VARCHAR(50),
    max_capacity INT DEFAULT 45,
    status VARCHAR(20) DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'Archived')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================================================
-- 5. SCHOLARSHIPS & DISCOUNT MATRIX
-- ==============================================================================

CREATE TABLE IF NOT EXISTS scholarships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL, -- "ESC Voucher", "Academic Top 1", "Sibling Discount"
    code VARCHAR(50) UNIQUE NOT NULL,
    discount_type VARCHAR(20) DEFAULT 'percentage' CHECK (discount_type IN ('percentage', 'fixed_amount')),
    discount_value NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (discount_value >= 0), -- e.g. 100.00 for 100%, or 5000.00 for fixed
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    is_archived BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='scholarships' AND column_name='is_archived') THEN
        ALTER TABLE public.scholarships ADD COLUMN is_archived BOOLEAN DEFAULT FALSE;
    END IF;
    UPDATE public.scholarships SET is_archived = FALSE WHERE is_archived IS NULL;
END $$;

-- ==============================================================================
-- 6. SCHOOL POLICIES & GRADING CONFIGURATION
-- ==============================================================================

CREATE TABLE IF NOT EXISTS school_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_name VARCHAR(255) UNIQUE NOT NULL,
    category VARCHAR(100) DEFAULT 'Academic' CHECK (category IN ('Academic', 'Attendance', 'Discipline', 'Financial', 'General')),
    written_work_pct NUMERIC(5,2) DEFAULT 30.00,
    performance_task_pct NUMERIC(5,2) DEFAULT 50.00,
    quarterly_exam_pct NUMERIC(5,2) DEFAULT 20.00,
    passing_grade NUMERIC(5,2) DEFAULT 75.00,
    attendance_warning_threshold INT DEFAULT 10,
    description TEXT,
    document_url TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================================================
-- 7. ENROLLMENTS & YEARLY LIFECYCLE MANAGEMENT
-- ==============================================================================

CREATE TABLE IF NOT EXISTS enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_record_id BIGINT NOT NULL, -- Links to students(student_record_id)
    school_year_id UUID REFERENCES school_years(id) ON DELETE CASCADE,
    grade_level INT NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
    strand_id UUID REFERENCES shs_strands(id) ON DELETE SET NULL,
    section_id UUID REFERENCES sections(id) ON DELETE SET NULL,
    enrollment_type VARCHAR(50) DEFAULT 'Continuing' CHECK (enrollment_type IN ('New Enrollee', 'Continuing', 'Transferee', 'Returnee', 'Repeater')),
    enrollment_status VARCHAR(50) DEFAULT 'Enrolled' CHECK (enrollment_status IN ('Pending', 'Approved', 'Enrolled', 'Dropped', 'Transferred Out', 'Graduated')),
    scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL,
    requirements_submitted JSONB DEFAULT '{"psa_birth_cert": false, "form_138": false, "form_137": false, "good_moral": false, "medical_clearance": false}',
    date_enrolled DATE DEFAULT CURRENT_DATE,
    remarks TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================================================
-- 8. ENHANCE EXISTING TABLES (Non-Destructive ALTER TABLE ADD COLUMN)
-- ==============================================================================

-- A. Students Table Enhancements
DO $$ 
BEGIN
    IF to_regclass('public.students') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='is_archived') THEN
            ALTER TABLE students ADD COLUMN is_archived BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='current_strand_id') THEN
            ALTER TABLE students ADD COLUMN current_strand_id UUID REFERENCES shs_strands(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='current_section_id') THEN
            ALTER TABLE students ADD COLUMN current_section_id UUID REFERENCES sections(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='scholarship_id') THEN
            ALTER TABLE students ADD COLUMN scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='student_type') THEN
            ALTER TABLE students ADD COLUMN student_type VARCHAR(50) DEFAULT 'Continuing';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='address') THEN
            ALTER TABLE students ADD COLUMN address TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='students' AND column_name='guardian_relation') THEN
            ALTER TABLE students ADD COLUMN guardian_relation VARCHAR(100) DEFAULT 'Parent';
        END IF;
        ALTER TABLE students DROP CONSTRAINT IF EXISTS students_grade_level_check;
        ALTER TABLE students ADD CONSTRAINT students_grade_level_check CHECK (grade_level BETWEEN 1 AND 12);
        ALTER TABLE students DROP CONSTRAINT IF EXISTS students_status_check;
        ALTER TABLE students ADD CONSTRAINT students_status_check CHECK (status IN ('Active', 'Inactive', 'Graduated', 'Transferred', 'Archived', 'Dropped', 'active', 'inactive', 'graduated', 'transferred', 'archived', 'dropped'));
    END IF;
END $$;

-- B. Faculty Table Enhancements
DO $$ 
BEGIN
    IF to_regclass('public.faculty') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='faculty' AND column_name='position') THEN
            ALTER TABLE faculty ADD COLUMN position VARCHAR(100) DEFAULT 'Subject Teacher';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='faculty' AND column_name='is_archived') THEN
            ALTER TABLE faculty ADD COLUMN is_archived BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='faculty' AND column_name='department') THEN
            ALTER TABLE faculty ADD COLUMN department VARCHAR(100) DEFAULT 'Junior High School';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='faculty' AND column_name='coverage_authorized') THEN
            ALTER TABLE faculty ADD COLUMN coverage_authorized BOOLEAN DEFAULT FALSE;
        END IF;
        ALTER TABLE faculty DROP CONSTRAINT IF EXISTS faculty_employment_status_check;
        ALTER TABLE faculty DROP CONSTRAINT IF EXISTS faculty_status_check;
        ALTER TABLE faculty DROP CONSTRAINT IF EXISTS faculty_adviser_grade_level_check;
        ALTER TABLE faculty DROP CONSTRAINT IF EXISTS faculty_department_check;
        ALTER TABLE faculty DROP CONSTRAINT IF EXISTS faculty_role_check;
        ALTER TABLE faculty ADD CONSTRAINT faculty_adviser_grade_level_check CHECK (adviser_grade_level IS NULL OR (adviser_grade_level BETWEEN 1 AND 12));
    END IF;
END $$;

-- C. Curriculums Table (Dynamic - schools can define their own)
CREATE TABLE IF NOT EXISTS curriculums (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) UNIQUE NOT NULL,
    grade_level_start INT NOT NULL DEFAULT 1,
    grade_level_end INT NOT NULL DEFAULT 6,
    description TEXT,
    sort_order INT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT curriculums_grade_range_check CHECK (grade_level_start BETWEEN 1 AND 12 AND grade_level_end BETWEEN 1 AND 12 AND grade_level_start <= grade_level_end)
);

-- Default DepEd K-12 curriculums
INSERT INTO curriculums (name, code, grade_level_start, grade_level_end, description, sort_order, is_active) VALUES
    ('Elementary', 'ELEM', 1, 6, 'DepEd K-12 Elementary curriculum covering Grades 1 to 6.', 1, TRUE),
    ('Junior High School', 'JHS', 7, 10, 'DepEd K-12 Junior High School curriculum covering Grades 7 to 10.', 2, TRUE),
    ('Senior High School', 'SHS', 11, 12, 'DepEd K-12 Senior High School curriculum covering Grades 11 and 12.', 3, TRUE)
ON CONFLICT (code) DO NOTHING;

-- C. Subjects Table Enhancements
DO $$ 
BEGIN
    IF to_regclass('public.subjects') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='curriculum_id') THEN
            ALTER TABLE subjects ADD COLUMN curriculum_id UUID REFERENCES curriculums(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='strand_id') THEN
            ALTER TABLE subjects ADD COLUMN strand_id UUID REFERENCES shs_strands(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='subjects' AND column_name='semester') THEN
            ALTER TABLE subjects ADD COLUMN semester VARCHAR(50) DEFAULT NULL;
        END IF;
        UPDATE public.subjects s
           SET curriculum_id = c.id
          FROM public.curriculums c
         WHERE s.curriculum_id IS NULL
           AND s.grade_level BETWEEN c.grade_level_start AND c.grade_level_end;
        ALTER TABLE subjects DROP CONSTRAINT IF EXISTS subjects_grade_level_check;
        ALTER TABLE subjects ADD CONSTRAINT subjects_grade_level_check CHECK (grade_level BETWEEN 1 AND 12);
    END IF;
END $$;

-- D. Sections Table Enhancements & Safe Deduplication
DO $$ 
DECLARE
    dup_rec RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='strand_id') THEN
        ALTER TABLE sections ADD COLUMN strand_id UUID REFERENCES shs_strands(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='adviser_id') THEN
        ALTER TABLE sections ADD COLUMN adviser_id BIGINT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='school_year_id') THEN
        ALTER TABLE sections ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='max_capacity') THEN
        ALTER TABLE sections ADD COLUMN max_capacity INT DEFAULT 45;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='room_number') THEN
        ALTER TABLE sections ADD COLUMN room_number VARCHAR(50);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='sections' AND column_name='status') THEN
        ALTER TABLE sections ADD COLUMN status VARCHAR(20) DEFAULT 'Active';
    END IF;
    ALTER TABLE sections DROP CONSTRAINT IF EXISTS sections_status_check;
    ALTER TABLE sections ADD CONSTRAINT sections_status_check CHECK (status IN ('Active', 'Inactive', 'Archived'));

    -- Clean up duplicate grade level prefixes from existing section records
    UPDATE sections 
    SET section_name = TRIM(REGEXP_REPLACE(section_name, '^(Grade|Gr\.?)\s*\d+\s*[-–—:]*\s*', '', 'i'))
    WHERE section_name ~* '^(Grade|Gr\.?)\s*\d+\s*[-–—:]*\s*';

    -- Backfill school_year_id for legacy sections if NULL
    UPDATE sections
    SET school_year_id = (SELECT id FROM school_years WHERE is_active = true LIMIT 1)
    WHERE school_year_id IS NULL;

    -- Drop legacy index that restricted sections globally across all school years
    DROP INDEX IF EXISTS idx_sections_grade_name_unique;

    -- Safely re-point child references before deleting duplicate sections (keep most recent row)
    FOR dup_rec IN
        SELECT old_sec.id AS old_id, keep_sec.id AS keep_id
        FROM (
            SELECT id, school_year_id, grade_level, LOWER(TRIM(section_name)) AS sec_key,
                   FIRST_VALUE(id) OVER (
                       PARTITION BY school_year_id, grade_level, LOWER(TRIM(section_name))
                       ORDER BY created_at DESC NULLS LAST, id DESC
                   ) AS keeper_id
            FROM sections
        ) old_sec
        JOIN sections keep_sec ON keep_sec.id = old_sec.keeper_id
        WHERE old_sec.id <> keep_sec.id
    LOOP
        IF to_regclass('public.students') IS NOT NULL THEN
            UPDATE public.students SET current_section_id = dup_rec.keep_id WHERE current_section_id = dup_rec.old_id;
        END IF;
        IF to_regclass('public.enrollments') IS NOT NULL THEN
            UPDATE public.enrollments SET section_id = dup_rec.keep_id WHERE section_id = dup_rec.old_id;
        END IF;
        IF to_regclass('public.schedules') IS NOT NULL THEN
            UPDATE public.schedules SET section_id = dup_rec.keep_id WHERE section_id = dup_rec.old_id;
        END IF;
        DELETE FROM public.sections WHERE id = dup_rec.old_id;
    END LOOP;

    -- Create Unique Index so grade level sections cannot be duplicated within the same school year
    IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_sections_sy_grade_name_unique') THEN
        CREATE UNIQUE INDEX idx_sections_sy_grade_name_unique 
          ON sections (COALESCE(school_year_id, '00000000-0000-0000-0000-000000000000'::uuid), grade_level, LOWER(TRIM(section_name)));
    END IF;
END $$;

-- E. Schedules Table Creation & Enhancements
CREATE TABLE IF NOT EXISTS schedules (
    schedule_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject VARCHAR(255) NOT NULL,
    teacher VARCHAR(255),
    faculty_id BIGINT,
    faculty_record_id BIGINT,
    teacher_name VARCHAR(255),
    day_of_week VARCHAR(100) NOT NULL,
    time_start TIME NOT NULL,
    time_end TIME NOT NULL,
    room VARCHAR(100),
    section_name VARCHAR(100),
    grade_level INT,
    school_year VARCHAR(50) DEFAULT '2025-2026',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='teacher') THEN
        ALTER TABLE schedules ADD COLUMN teacher VARCHAR(255);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='faculty_id') THEN
        ALTER TABLE schedules ADD COLUMN faculty_id BIGINT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='faculty_record_id') THEN
        ALTER TABLE schedules ADD COLUMN faculty_record_id BIGINT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='teacher_name') THEN
        ALTER TABLE schedules ADD COLUMN teacher_name VARCHAR(255);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='section_id') THEN
        ALTER TABLE schedules ADD COLUMN section_id UUID REFERENCES sections(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='school_year_id') THEN
        ALTER TABLE schedules ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='quarter_id') THEN
        ALTER TABLE schedules ADD COLUMN quarter_id UUID REFERENCES quarters(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='schedules' AND column_name='updated_at') THEN
        ALTER TABLE schedules ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
    END IF;
END $$;

-- F. Attendance & Student Finances & Payments Enhancements (Guarded)
DO $$ 
BEGIN
    IF to_regclass('public.attendance') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance' AND column_name='school_year_id') THEN
            ALTER TABLE public.attendance ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance' AND column_name='school_year') THEN
            ALTER TABLE public.attendance ADD COLUMN school_year VARCHAR(50);
        END IF;
    END IF;

    IF to_regclass('public.student_finances') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='student_finances' AND column_name='scholarship_id') THEN
            ALTER TABLE student_finances ADD COLUMN scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='student_finances' AND column_name='discount_amount') THEN
            ALTER TABLE student_finances ADD COLUMN discount_amount NUMERIC(10,2) DEFAULT 0.00;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='student_finances' AND column_name='school_year_id') THEN
            ALTER TABLE student_finances ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE SET NULL;
        END IF;
    END IF;

    IF to_regclass('public.payments') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='payments' AND column_name='or_number') THEN
            ALTER TABLE payments ADD COLUMN or_number VARCHAR(100);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='payments' AND column_name='school_year') THEN
            ALTER TABLE payments ADD COLUMN school_year VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='payments' AND column_name='school_year_id') THEN
            ALTER TABLE payments ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='payments' AND column_name='receipt_url') THEN
            ALTER TABLE payments ADD COLUMN receipt_url TEXT;
        END IF;
    END IF;
END $$;

-- ==============================================================================
-- 9. PERFORMANCE INDEXES (Guarded)
-- ==============================================================================

DO $$
BEGIN
    CREATE INDEX IF NOT EXISTS idx_sections_school_year ON sections(school_year_id);
    CREATE INDEX IF NOT EXISTS idx_sections_grade_level ON sections(grade_level);
    CREATE INDEX IF NOT EXISTS idx_sections_adviser ON sections(adviser_id);
    CREATE INDEX IF NOT EXISTS idx_sections_strand ON sections(strand_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_student ON enrollments(student_record_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_school_year ON enrollments(school_year_id);
    CREATE INDEX IF NOT EXISTS idx_enrollments_section ON enrollments(section_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_sy ON schedules(school_year_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_section ON schedules(section_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_faculty ON schedules(faculty_id);
    IF to_regclass('public.students') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_students_archived ON students(is_archived);
        CREATE INDEX IF NOT EXISTS idx_students_section ON students(current_section_id);
    END IF;
    IF to_regclass('public.faculty') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_faculty_archived ON faculty(is_archived);
    END IF;
    IF to_regclass('public.payments') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_payments_or_number ON payments(or_number);
        CREATE INDEX IF NOT EXISTS idx_payments_student_sy ON payments(student_record_id, school_year_id);
    END IF;
    IF to_regclass('public.subjects') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_subjects_curriculum ON subjects(curriculum_id);
        CREATE INDEX IF NOT EXISTS idx_subjects_strand ON subjects(strand_id);
    END IF;
END $$;

-- ==============================================================================
-- 10. INITIAL RLS ENABLEMENT (Unified Role-Based Policies Applied in Section 13)
-- ==============================================================================

ALTER TABLE school_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE quarters ENABLE ROW LEVEL SECURITY;
ALTER TABLE shs_strands ENABLE ROW LEVEL SECURITY;
ALTER TABLE sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE scholarships ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE curriculums ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;

-- Restrict default privileges so future tables do not expose write access to anon
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, service_role;

-- ==============================================================================
-- 11. STARTER SEED DATA (Standard DepEd & School Configuration)
-- ==============================================================================

-- 1. School Years
INSERT INTO school_years (year_label, start_date, end_date, is_active)
VALUES 
    ('2024-2025', '2024-06-01', '2025-03-31', FALSE),
    ('2025-2026', '2025-06-01', '2026-03-31', TRUE)
ON CONFLICT (year_label) DO NOTHING;

-- 2. Quarters for Active School Year (2025-2026)
DO $$
DECLARE
    sy_id UUID;
BEGIN
    SELECT id INTO sy_id FROM school_years WHERE year_label = '2025-2026' LIMIT 1;
    IF sy_id IS NOT NULL THEN
        INSERT INTO quarters (school_year_id, quarter_number, quarter_name, is_active, is_grading_open)
        VALUES 
            (sy_id, 1, '1st Quarter', TRUE, TRUE),
            (sy_id, 2, '2nd Quarter', FALSE, TRUE),
            (sy_id, 3, '3rd Quarter', FALSE, FALSE),
            (sy_id, 4, '4th Quarter', FALSE, FALSE)
        ON CONFLICT (school_year_id, quarter_number) DO NOTHING;
    END IF;
END $$;

-- 3. Senior High School Strands
INSERT INTO shs_strands (strand_code, strand_name, track_type, description, status)
VALUES 
    ('STEM', 'Science, Technology, Engineering, and Mathematics', 'Academic Track', 'Focuses on advanced mathematics, natural sciences, and engineering foundations.', 'Active'),
    ('ABM', 'Accountancy, Business, and Management', 'Academic Track', 'Focuses on basic accounting, financial management, business enterprise, and economics.', 'Active'),
    ('HUMSS', 'Humanities and Social Sciences', 'Academic Track', 'Focuses on communication, journalism, literature, political science, and philosophy.', 'Active'),
    ('GAS', 'General Academic Strand', 'Academic Track', 'Flexible track designed for students exploring diverse multidisciplinary career paths.', 'Active'),
    ('TVL-ICT', 'Information and Communications Technology', 'TVL Track', 'Technical specialization in programming, web design, networking, and digital systems.', 'Active'),
    ('TVL-HE', 'Home Economics', 'TVL Track', 'Specialization in bread and pastry production, culinary arts, and hospitality operations.', 'Active')
ON CONFLICT (strand_code) DO NOTHING;

-- 4. Standard Scholarships & Grants
INSERT INTO scholarships (name, code, discount_type, discount_value, description, is_active)
VALUES 
    ('ESC Voucher Program', 'ESC-GRANT', 'fixed_amount', 9000.00, 'DepEd Education Service Contracting (ESC) tuition subsidy grant.', TRUE),
    ('Academic Top 1 (Valedictorian)', 'ACAD-TOP1', 'percentage', 100.00, 'Full 100% tuition fee waiver for rank 1 student achievers.', TRUE),
    ('Academic Top 2 (Salutatorian)', 'ACAD-TOP2', 'percentage', 50.00, '50% tuition fee discount for rank 2 student achievers.', TRUE),
    ('Sibling Discount', 'SIBLING-10', 'percentage', 10.00, '10% discount applied to the younger sibling enrolled simultaneously.', TRUE),
    ('Athletic / Sports Scholar', 'SPORTS-GRANT', 'percentage', 75.00, 'Varsity and school representative athletic grant.', TRUE)
ON CONFLICT (code) DO NOTHING;

-- 5. Standard DepEd School Policy & Grading Formula (deduplicated + unique policy_name)
DO $$
BEGIN
    DELETE FROM public.school_policies p
    USING (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY policy_name ORDER BY is_active DESC, created_at ASC, id ASC) AS rn
        FROM public.school_policies
    ) dup
    WHERE p.id = dup.id AND dup.rn > 1;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_school_policies_policy_name_unique
        ON public.school_policies (policy_name);
END $$;

INSERT INTO school_policies (policy_name, category, written_work_pct, performance_task_pct, quarterly_exam_pct, passing_grade, attendance_warning_threshold, description, is_active)
VALUES 
    ('DepEd Standard JHS Grading Policy', 'Academic', 30.00, 50.00, 20.00, 75.00, 10, 'Standard DepEd Order No. 8, s. 2015 weights for Junior High School core subjects.', TRUE),
    ('DepEd SHS STEM Specialization Policy', 'Academic', 25.00, 50.00, 25.00, 75.00, 10, 'Standard grading criteria for Senior High School specialized STEM subjects.', TRUE)
ON CONFLICT (policy_name) DO NOTHING;

-- 6. Starter Sections for Active School Year (Grade 1 to 12)
DO $$
DECLARE
    sy_id UUID;
    stem_id UUID;
    abm_id UUID;
BEGIN
    SELECT id INTO sy_id FROM school_years WHERE year_label = '2025-2026' LIMIT 1;
    SELECT id INTO stem_id FROM shs_strands WHERE strand_code = 'STEM' LIMIT 1;
    SELECT id INTO abm_id FROM shs_strands WHERE strand_code = 'ABM' LIMIT 1;

    IF sy_id IS NOT NULL THEN
        INSERT INTO sections (grade_level, section_name, school_year_id, max_capacity, status)
        VALUES 
            (1, 'St. Therese', sy_id, 40, 'Active'),
            (2, 'St. Jude', sy_id, 40, 'Active'),
            (3, 'St. Joseph', sy_id, 40, 'Active'),
            (4, 'St. Michael', sy_id, 40, 'Active'),
            (5, 'St. Gabriel', sy_id, 40, 'Active'),
            (6, 'St. Raphael', sy_id, 40, 'Active'),
            (7, 'Diamond', sy_id, 45, 'Active'),
            (7, 'Emerald', sy_id, 45, 'Active'),
            (8, 'Ruby', sy_id, 45, 'Active'),
            (8, 'Sapphire', sy_id, 45, 'Active'),
            (9, 'Pearl', sy_id, 45, 'Active'),
            (9, 'Opal', sy_id, 45, 'Active'),
            (10, 'Gold', sy_id, 45, 'Active'),
            (10, 'Silver', sy_id, 45, 'Active')
        ON CONFLICT DO NOTHING;

        -- SHS Sections with Strands
        IF stem_id IS NOT NULL THEN
            INSERT INTO sections (grade_level, section_name, strand_id, school_year_id, max_capacity, status)
            VALUES 
                (11, 'STEM A', stem_id, sy_id, 45, 'Active'),
                (12, 'STEM A', stem_id, sy_id, 45, 'Active')
            ON CONFLICT DO NOTHING;
        END IF;

        IF abm_id IS NOT NULL THEN
            INSERT INTO sections (grade_level, section_name, strand_id, school_year_id, max_capacity, status)
            VALUES 
                (11, 'ABM A', abm_id, sy_id, 45, 'Active'),
                (12, 'ABM A', abm_id, sy_id, 45, 'Active')
            ON CONFLICT DO NOTHING;
        END IF;
    END IF;
END $$;

-- H. Schema Sync Patch: school_settings table + grades multi-year columns (idempotent)
-- ============================================================================
-- PATCH: grades multi-year columns + school_settings table
-- Safe to run multiple times (idempotent). Paste into the Supabase SQL Editor.
-- Derived from: SettingsPage.jsx (SchoolProfileTab), feeMatrix.js, AuthContext.jsx,
--               TeacherGradesPage.jsx / StudentGradesPage.jsx
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. school_settings  (single-row table; the app always reads/writes id = 1)
--    Columns used by the frontend:
--      SettingsPage : school_name, abbreviation, address, contact_number,
--                     email, school_year, principal, registrar (+ id = 1)
--      feeMatrix.js : fee_matrix (JSON array of fees per grade)
--      AuthContext  : school_year (fallback when school_years is empty)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS school_settings (
    id              INTEGER PRIMARY KEY DEFAULT 1,
    school_name     TEXT,
    abbreviation    TEXT,
    address         TEXT,
    contact_number  TEXT,
    email           TEXT,
    school_year     TEXT,
    principal       TEXT,
    registrar       TEXT,
    fee_matrix      JSONB,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW()
);

-- In case the table already existed in a partial form, make sure every column is there
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS school_name    TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS abbreviation   TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS address        TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS contact_number TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS email          TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS school_year    TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS principal      TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS registrar      TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS fee_matrix     JSONB;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS created_at     TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS updated_at     TIMESTAMPTZ DEFAULT NOW();

-- Seed the single row (the feeMatrix.js update(...).eq('id', 1) needs it to exist).
-- Values mirror the defaults shown in SettingsPage.
INSERT INTO school_settings (id, school_name, abbreviation, address, contact_number, email, school_year, principal, registrar)
VALUES (1, 'A.B. Simpson Alliance School Inc.', 'ABSAS', 'Zamboanga City, Philippines',
        '(062) 991-XXXX', 'absas.sims.portal@gmail.com', '2025-2026',
        'Dr. Evelyn R. Santos', 'Maria Clara De Leon')
ON CONFLICT (id) DO NOTHING;


-- ----------------------------------------------------------------------------
-- 2. grades  (multi-year partitioning)
--    Frontend needs: school_year_id (UUID), school_year (text label), and a
--    unique key (student_record_id, subject, quarter, school_year) for upserts.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF to_regclass('public.grades') IS NULL THEN
        RAISE NOTICE 'Table public.grades does not exist - skipping grades patch.';
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'grades' AND column_name = 'school_year_id') THEN
        ALTER TABLE public.grades ADD COLUMN school_year_id UUID REFERENCES school_years(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'grades' AND column_name = 'school_year') THEN
        ALTER TABLE public.grades ADD COLUMN school_year VARCHAR(50) DEFAULT '2025-2026';
    END IF;

    -- Keep the text label consistent with school_year_id where the id is known
    UPDATE public.grades g
       SET school_year = sy.year_label
      FROM school_years sy
     WHERE g.school_year_id = sy.id
       AND g.school_year IS DISTINCT FROM sy.year_label;

    CREATE INDEX IF NOT EXISTS idx_grades_sy_student ON public.grades(school_year_id, student_record_id);
    CREATE INDEX IF NOT EXISTS idx_grades_sy_label   ON public.grades(school_year, student_record_id);

    -- Drop any legacy single-year UNIQUE constraint on (student_record_id, subject, quarter)
    DECLARE
        con_rec RECORD;
    BEGIN
        FOR con_rec IN
            SELECT c.conname
            FROM pg_constraint c
            WHERE c.conrelid = 'public.grades'::regclass
              AND c.contype = 'u'
              AND NOT EXISTS (
                  SELECT 1 FROM pg_attribute a
                  WHERE a.attrelid = c.conrelid
                    AND a.attnum = ANY(c.conkey)
                    AND a.attname IN ('school_year', 'school_year_id')
              )
        LOOP
            EXECUTE format('ALTER TABLE public.grades DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
        END LOOP;
    END;

    -- Multi-year unique key used by upsert onConflict. If existing data already has
    -- duplicates the constraint cannot be created; we warn instead of failing the script.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grades_student_subject_quarter_sy_unique') THEN
        BEGIN
            ALTER TABLE public.grades
                ADD CONSTRAINT grades_student_subject_quarter_sy_unique
                UNIQUE (student_record_id, subject, quarter, school_year);
        EXCEPTION
            WHEN duplicate_table OR duplicate_object THEN
                NULL;
            WHEN unique_violation THEN
                RAISE NOTICE 'Could not add unique constraint: duplicate grade rows exist. Find them with: SELECT student_record_id, subject, quarter, school_year, COUNT(*) FROM grades GROUP BY 1,2,3,4 HAVING COUNT(*) > 1;';
            WHEN undefined_column THEN
                RAISE NOTICE 'Could not add unique constraint: grades is missing student_record_id, subject or quarter.';
        END;
    END IF;
END $$;

-- I. Revisions Patch: Discount Stacking, Transferee Proration, Repeater Status, Multi-Year Integrity
DO $$
BEGIN
    IF to_regclass('public.payments') IS NOT NULL THEN
        ALTER TABLE public.payments
            ALTER COLUMN payment_for TYPE VARCHAR(150),
            ALTER COLUMN payment_method TYPE VARCHAR(50),
            ALTER COLUMN or_number TYPE VARCHAR(100),
            ALTER COLUMN reference_number TYPE VARCHAR(100);
        ALTER TABLE public.payments
            DROP CONSTRAINT IF EXISTS payments_payment_for_check,
            DROP CONSTRAINT IF EXISTS payments_payment_method_check;
    END IF;
END $$;

DO $$
DECLARE
    con_rec RECORD;
BEGIN
    IF to_regclass('public.student_finances') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='student_finances' AND column_name='secondary_scholarship_id') THEN
            ALTER TABLE public.student_finances ADD COLUMN secondary_scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='student_finances' AND column_name='prorated_months') THEN
            ALTER TABLE public.student_finances ADD COLUMN prorated_months INT DEFAULT 10;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='student_finances' AND column_name='months_elapsed') THEN
            ALTER TABLE public.student_finances ADD COLUMN months_elapsed INT DEFAULT 0;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='student_finances' AND column_name='is_transferee_prorated') THEN
            ALTER TABLE public.student_finances ADD COLUMN is_transferee_prorated BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='student_finances' AND column_name='discount_breakdown') THEN
            ALTER TABLE public.student_finances ADD COLUMN discount_breakdown JSONB;
        END IF;

        -- Drop legacy single-column UNIQUE(student_record_id) so student_finances isolates per school year
        FOR con_rec IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'public.student_finances'::regclass
              AND c.contype = 'u'
              AND array_length(c.conkey, 1) = 1
              AND a.attname = 'student_record_id'
        LOOP
            EXECUTE format('ALTER TABLE public.student_finances DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
        END LOOP;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_student_finances_student_sy_unique
            ON public.student_finances (student_record_id, school_year_id) WHERE school_year_id IS NOT NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.students') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='secondary_scholarship_id') THEN
            ALTER TABLE public.students ADD COLUMN secondary_scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='previous_school') THEN
            ALTER TABLE public.students ADD COLUMN previous_school TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='previous_school_address') THEN
            ALTER TABLE public.students ADD COLUMN previous_school_address TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='last_grade_completed') THEN
            ALTER TABLE public.students ADD COLUMN last_grade_completed VARCHAR(50);
        ELSE
            ALTER TABLE public.students ALTER COLUMN last_grade_completed TYPE VARCHAR(50) USING last_grade_completed::text;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='last_school_year') THEN
            ALTER TABLE public.students ADD COLUMN last_school_year VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='months_elapsed') THEN
            ALTER TABLE public.students ADD COLUMN months_elapsed INT DEFAULT 0;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='completion_confirmed') THEN
            ALTER TABLE public.students ADD COLUMN completion_confirmed BOOLEAN DEFAULT FALSE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='students' AND column_name='is_repeater') THEN
            ALTER TABLE public.students ADD COLUMN is_repeater BOOLEAN DEFAULT FALSE;
        END IF;
    END IF;

    IF to_regclass('public.enrollments') IS NOT NULL THEN
        ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_enrollment_type_check;
        ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_enrollment_type_check
            CHECK (enrollment_type IN ('New Enrollee', 'Continuing', 'Transferee', 'Returnee', 'Repeater'));

        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='secondary_scholarship_id') THEN
            ALTER TABLE public.enrollments ADD COLUMN secondary_scholarship_id UUID REFERENCES scholarships(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='previous_school') THEN
            ALTER TABLE public.enrollments ADD COLUMN previous_school TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='previous_school_address') THEN
            ALTER TABLE public.enrollments ADD COLUMN previous_school_address TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='last_grade_completed') THEN
            ALTER TABLE public.enrollments ADD COLUMN last_grade_completed VARCHAR(50);
        ELSE
            ALTER TABLE public.enrollments ALTER COLUMN last_grade_completed TYPE VARCHAR(50) USING last_grade_completed::text;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='last_school_year') THEN
            ALTER TABLE public.enrollments ADD COLUMN last_school_year VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='months_elapsed') THEN
            ALTER TABLE public.enrollments ADD COLUMN months_elapsed INT DEFAULT 0;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollments' AND column_name='completion_confirmed') THEN
            ALTER TABLE public.enrollments ADD COLUMN completion_confirmed BOOLEAN DEFAULT FALSE;
        END IF;
    END IF;
END $$;

DO $$
BEGIN
    IF to_regclass('public.subjects') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' AND column_name='time_start') THEN
            ALTER TABLE public.subjects ADD COLUMN time_start TIME;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' AND column_name='time_end') THEN
            ALTER TABLE public.subjects ADD COLUMN time_end TIME;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' AND column_name='days_of_week') THEN
            ALTER TABLE public.subjects ADD COLUMN days_of_week VARCHAR(100);
        END IF;
        ALTER TABLE public.subjects ALTER COLUMN semester TYPE VARCHAR(50);
    END IF;

    IF to_regclass('public.schedules') IS NOT NULL THEN
        ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS schedules_day_of_week_check;
        ALTER TABLE public.schedules ALTER COLUMN day_of_week TYPE VARCHAR(100);
    END IF;

    IF to_regclass('public.transcripts') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='school_year') THEN
            ALTER TABLE public.transcripts ADD COLUMN school_year VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='school_year_id') THEN
            ALTER TABLE public.transcripts ADD COLUMN school_year_id UUID REFERENCES public.school_years(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='status') THEN
            ALTER TABLE public.transcripts ADD COLUMN status VARCHAR(50) DEFAULT 'Generated';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='remarks') THEN
            ALTER TABLE public.transcripts ADD COLUMN remarks TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='updated_at') THEN
            ALTER TABLE public.transcripts ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
        END IF;
        DELETE FROM public.transcripts a USING public.transcripts b
        WHERE a.student_record_id = b.student_record_id
          AND COALESCE(a.school_year, '') = COALESCE(b.school_year, '')
          AND (a.created_at, a.transcript_id) < (b.created_at, b.transcript_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_transcripts_student_sy_unique
            ON public.transcripts (student_record_id, COALESCE(school_year, ''));
    END IF;

    -- Single-active partial unique indexes & enrollment per-S.Y. uniqueness
    BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS idx_school_years_single_active
            ON public.school_years (is_active) WHERE is_active = TRUE;
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'Skipped idx_school_years_single_active: run supabase_patch_revisions.sql to deduplicate active school_years first.';
    END;
    BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS idx_quarters_single_active_per_sy
            ON public.quarters (school_year_id) WHERE is_active = TRUE;
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'Skipped idx_quarters_single_active_per_sy: run supabase_patch_revisions.sql to deduplicate active quarters first.';
    END;
    BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollments_student_sy_unique
            ON public.enrollments (student_record_id, school_year_id) WHERE school_year_id IS NOT NULL;
    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'Skipped idx_enrollments_student_sy_unique: run supabase_patch_revisions.sql to deduplicate enrollments first.';
    END;
END $$;

-- Automated updated_at triggers across core tables
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'school_years', 'sections', 'school_policies', 'enrollments', 'curriculums',
        'school_settings', 'grades', 'student_finances', 'faculty', 'students',
        'schedules', 'subjects', 'transcripts', 'admins'
    ]
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updated_at'
        ) THEN
            EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I', tbl, tbl);
            EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()', tbl, tbl);
        END IF;
    END LOOP;
END $$;

-- ==============================================================================
-- 13. ROLE-BASED ROW-LEVEL SECURITY (RLS) POLICIES & LOGIN HELPER RPC
-- Replaces legacy permissive USING (true) policies with role-scoped access.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL OR to_regclass('public.admins') IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.admins a
        WHERE (a.user_id IS NOT NULL AND a.user_id = auth.uid())
           OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(a.email, ''))) = public.current_user_email())
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_active_faculty()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL OR to_regclass('public.faculty') IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.faculty f
        WHERE ((f.user_id IS NOT NULL AND f.user_id = auth.uid())
            OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(f.email, ''))) = public.current_user_email()))
          AND COALESCE(f.is_archived, FALSE) = FALSE
          AND LOWER(COALESCE(f.employment_status, 'active')) NOT IN (
              'archived', 'inactive', 'resigned', 'terminated', 'retired', 'transferred'
          )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_active_student()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL OR to_regclass('public.students') IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.students s
        WHERE ((s.user_id IS NOT NULL AND s.user_id = auth.uid())
            OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(s.email, ''))) = public.current_user_email()))
          AND COALESCE(s.is_archived, FALSE) = FALSE
          AND LOWER(COALESCE(s.status, 'active')) NOT IN (
              'archived', 'inactive', 'dropped', 'transferred', 'transferred out'
          )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_own_student_record(p_student_record_id BIGINT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_student_record_id IS NULL OR auth.uid() IS NULL OR to_regclass('public.students') IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1
        FROM public.students s
        WHERE s.student_record_id = p_student_record_id
          AND ((s.user_id IS NOT NULL AND s.user_id = auth.uid())
            OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(s.email, ''))) = public.current_user_email()))
          AND COALESCE(s.is_archived, FALSE) = FALSE
          AND LOWER(COALESCE(s.status, 'active')) NOT IN (
              'archived', 'inactive', 'dropped', 'transferred', 'transferred out'
          )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_login_email(p_identifier TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_ident TEXT := LOWER(TRIM(COALESCE(p_identifier, '')));
    v_email TEXT;
BEGIN
    IF v_ident = '' OR POSITION('@' IN v_ident) > 0 THEN
        RETURN NULL;
    END IF;

    IF to_regclass('public.admins') IS NOT NULL THEN
        SELECT LOWER(TRIM(email)) INTO v_email
        FROM public.admins
        WHERE LOWER(TRIM(COALESCE(username, ''))) = v_ident
          AND NULLIF(TRIM(COALESCE(email, '')), '') IS NOT NULL
        LIMIT 1;
        IF v_email IS NOT NULL THEN
            RETURN v_email;
        END IF;
    END IF;

    IF to_regclass('public.faculty') IS NOT NULL THEN
        SELECT LOWER(TRIM(email)) INTO v_email
        FROM public.faculty
        WHERE LOWER(TRIM(COALESCE(username, ''))) = v_ident
          AND NULLIF(TRIM(COALESCE(email, '')), '') IS NOT NULL
        LIMIT 1;
        IF v_email IS NOT NULL THEN
            RETURN v_email;
        END IF;
    END IF;

    IF to_regclass('public.students') IS NOT NULL THEN
        SELECT LOWER(TRIM(email)) INTO v_email
        FROM public.students
        WHERE LOWER(TRIM(COALESCE(username, ''))) = v_ident
          AND NULLIF(TRIM(COALESCE(email, '')), '') IS NOT NULL
        LIMIT 1;
        IF v_email IS NOT NULL THEN
            RETURN v_email;
        END IF;
    END IF;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.current_user_email() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_faculty() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_student() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_own_student_record(BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_login_email(TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.current_user_email() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_faculty() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_student() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_own_student_record(BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_login_email(TEXT) TO anon, authenticated;

-- Restrict anon privileges (zero write access; RLS enforces zero anon rows)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;

DO $$
DECLARE
    tbl TEXT;
    pol RECORD;
    ref_tables TEXT[] := ARRAY[
        'school_years', 'quarters', 'shs_strands', 'sections', 'curriculums',
        'subjects', 'schedules', 'scholarships', 'school_policies', 'school_settings'
    ];
    all_tables TEXT[] := ARRAY[
        'admins', 'faculty', 'students', 'enrollments', 'student_finances',
        'payments', 'grades', 'attendance', 'transcripts',
        'school_years', 'quarters', 'shs_strands', 'sections', 'curriculums',
        'subjects', 'schedules', 'scholarships', 'school_policies', 'school_settings'
    ];
BEGIN
    FOREACH tbl IN ARRAY all_tables
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
            FOR pol IN
                SELECT policyname
                FROM pg_policies
                WHERE schemaname = 'public' AND tablename = tbl
            LOOP
                EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
            END LOOP;
        END IF;
    END LOOP;

    IF to_regclass('public.admins') IS NOT NULL THEN
        CREATE POLICY admins_admin_all ON public.admins
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
    END IF;

    IF to_regclass('public.faculty') IS NOT NULL THEN
        CREATE POLICY faculty_admin_all ON public.faculty
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY faculty_self_select ON public.faculty
            FOR SELECT TO authenticated
            USING (
                auth.uid() IS NOT NULL AND (
                    (user_id IS NOT NULL AND user_id = auth.uid())
                    OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(email, ''))) = public.current_user_email())
                )
            );
    END IF;

    IF to_regclass('public.students') IS NOT NULL THEN
        CREATE POLICY students_admin_all ON public.students
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY students_faculty_select ON public.students
            FOR SELECT TO authenticated
            USING (public.is_active_faculty());
        CREATE POLICY students_faculty_update ON public.students
            FOR UPDATE TO authenticated
            USING (public.is_active_faculty())
            WITH CHECK (public.is_active_faculty());
        CREATE POLICY students_self_select ON public.students
            FOR SELECT TO authenticated
            USING (
                auth.uid() IS NOT NULL AND (
                    (user_id IS NOT NULL AND user_id = auth.uid())
                    OR (public.current_user_email() <> '' AND LOWER(TRIM(COALESCE(email, ''))) = public.current_user_email())
                )
            );
    END IF;

    IF to_regclass('public.enrollments') IS NOT NULL THEN
        CREATE POLICY enrollments_admin_all ON public.enrollments
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY enrollments_faculty_select ON public.enrollments
            FOR SELECT TO authenticated
            USING (public.is_active_faculty());
        CREATE POLICY enrollments_student_select_own ON public.enrollments
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    IF to_regclass('public.student_finances') IS NOT NULL THEN
        CREATE POLICY student_finances_admin_all ON public.student_finances
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY student_finances_student_select_own ON public.student_finances
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    IF to_regclass('public.payments') IS NOT NULL THEN
        CREATE POLICY payments_admin_all ON public.payments
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY payments_student_select_own ON public.payments
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    IF to_regclass('public.grades') IS NOT NULL THEN
        CREATE POLICY grades_admin_all ON public.grades
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY grades_faculty_all ON public.grades
            FOR ALL TO authenticated
            USING (public.is_active_faculty())
            WITH CHECK (public.is_active_faculty());
        CREATE POLICY grades_student_select_own ON public.grades
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    IF to_regclass('public.attendance') IS NOT NULL THEN
        CREATE POLICY attendance_admin_all ON public.attendance
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY attendance_faculty_all ON public.attendance
            FOR ALL TO authenticated
            USING (public.is_active_faculty())
            WITH CHECK (public.is_active_faculty());
        CREATE POLICY attendance_student_select_own ON public.attendance
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    IF to_regclass('public.transcripts') IS NOT NULL THEN
        CREATE POLICY transcripts_admin_all ON public.transcripts
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY transcripts_faculty_select ON public.transcripts
            FOR SELECT TO authenticated
            USING (public.is_active_faculty());
        CREATE POLICY transcripts_student_select_own ON public.transcripts
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    FOREACH tbl IN ARRAY ref_tables
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE format(
                'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())',
                tbl || '_admin_all', tbl
            );
            EXECUTE format(
                'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_admin() OR public.is_active_faculty() OR public.is_active_student())',
                tbl || '_portal_select', tbl
            );
        END IF;
    END LOOP;
END $$;

-- Reload Supabase PostgREST Schema Cache
NOTIFY pgrst, 'reload schema';

