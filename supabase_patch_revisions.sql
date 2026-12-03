-- ============================================================================
-- PATCH: School System Revisions (Billing, Enrollment, Subjects/Schedules)
-- Safe & idempotent. Paste into the Supabase SQL Editor and run once.
-- ============================================================================

-- 1. Payments column widening, school_year sync & constraint cleanup (sync with live DB)
DO $$
BEGIN
    IF to_regclass('public.payments') IS NOT NULL THEN
        ALTER TABLE public.payments
            ALTER COLUMN payment_for TYPE VARCHAR(150),
            ALTER COLUMN payment_method TYPE VARCHAR(50),
            ALTER COLUMN or_number TYPE VARCHAR(100),
            ALTER COLUMN reference_number TYPE VARCHAR(100);
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='school_year') THEN
            ALTER TABLE public.payments ADD COLUMN school_year VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='school_year_id') THEN
            ALTER TABLE public.payments ADD COLUMN school_year_id UUID REFERENCES public.school_years(id) ON DELETE SET NULL;
        END IF;
        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.payments p
               SET school_year = sy.year_label
              FROM public.school_years sy
             WHERE p.school_year_id = sy.id
               AND (p.school_year IS NULL OR p.school_year <> sy.year_label);
        END IF;
        ALTER TABLE public.payments
            DROP CONSTRAINT IF EXISTS payments_payment_for_check,
            DROP CONSTRAINT IF EXISTS payments_payment_method_check;
    END IF;
END $$;

-- 2. Student Finances: discount stacking (ESC + Sibling) & 10-month transferee proration
DO $$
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
    END IF;
END $$;

-- 3. Students & Enrollments: Transferee history, Repeater status, Stacked grants, Completion verification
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

-- 4. Subjects & Schedules: Time-based HS subjects + Multi-day schedule support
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
END $$;

-- 5. Faculty coverage_authorized & Transcripts per-school-year scoping
DO $$
DECLARE
    con_name TEXT;
BEGIN
    IF to_regclass('public.faculty') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='faculty' AND column_name='coverage_authorized') THEN
            ALTER TABLE public.faculty ADD COLUMN coverage_authorized BOOLEAN DEFAULT FALSE;
        END IF;
    END IF;

    IF to_regclass('public.transcripts') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transcripts' AND column_name='school_year') THEN
            ALTER TABLE public.transcripts ADD COLUMN school_year VARCHAR(50);
        END IF;

        -- Drop legacy single-column UNIQUE(student_record_id) constraints so transcripts persist per S.Y.
        FOR con_name IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
            WHERE c.conrelid = 'public.transcripts'::regclass
              AND c.contype = 'u'
              AND array_length(c.conkey, 1) = 1
              AND a.attname = 'student_record_id'
        LOOP
            EXECUTE format('ALTER TABLE public.transcripts DROP CONSTRAINT IF EXISTS %I', con_name);
        END LOOP;

        -- Deduplicate legacy rows safely before creating unique multi-year index
        DELETE FROM public.transcripts a
        USING public.transcripts b
        WHERE a.student_record_id = b.student_record_id
          AND COALESCE(a.school_year, '') = COALESCE(b.school_year, '')
          AND (a.created_at, a.transcript_id) < (b.created_at, b.transcript_id);

        CREATE UNIQUE INDEX IF NOT EXISTS idx_transcripts_student_sy_unique
            ON public.transcripts (student_record_id, COALESCE(school_year, ''));
    END IF;
END $$;

-- 6. Scholarships Archival Flag
DO $$
BEGIN
    IF to_regclass('public.scholarships') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='scholarships' AND column_name='is_archived') THEN
            ALTER TABLE public.scholarships ADD COLUMN is_archived BOOLEAN DEFAULT FALSE;
        END IF;
        UPDATE public.scholarships SET is_archived = FALSE WHERE is_archived IS NULL;
        ALTER TABLE public.scholarships DROP CONSTRAINT IF EXISTS scholarships_discount_value_check;
        ALTER TABLE public.scholarships ADD CONSTRAINT scholarships_discount_value_check CHECK (discount_value >= 0);
    END IF;
END $$;

-- 7. Attendance & Transcripts Multi-Year Support
DO $$
BEGIN
    IF to_regclass('public.attendance') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance' AND column_name='school_year_id') THEN
            ALTER TABLE public.attendance ADD COLUMN school_year_id UUID REFERENCES public.school_years(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance' AND column_name='school_year') THEN
            ALTER TABLE public.attendance ADD COLUMN school_year VARCHAR(50);
        END IF;
        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.attendance a
               SET school_year_id = sy.id,
                   school_year = sy.year_label
              FROM public.school_years sy
             WHERE a.school_year_id IS NULL
               AND sy.start_date IS NOT NULL
               AND sy.end_date IS NOT NULL
               AND a.date BETWEEN sy.start_date AND sy.end_date;
        END IF;
    END IF;

    IF to_regclass('public.transcripts') IS NOT NULL THEN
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
        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.transcripts t
               SET school_year_id = sy.id
              FROM public.school_years sy
             WHERE t.school_year_id IS NULL
               AND t.school_year = sy.year_label;
        END IF;
    END IF;
END $$;

-- 8. Schedules Relational Sync, Backfill & Range Checks
DO $$
BEGIN
    IF to_regclass('public.schedules') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='faculty_record_id') THEN
            ALTER TABLE public.schedules ADD COLUMN faculty_record_id BIGINT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='faculty_id') THEN
            ALTER TABLE public.schedules ADD COLUMN faculty_id BIGINT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='teacher_name') THEN
            ALTER TABLE public.schedules ADD COLUMN teacher_name VARCHAR(255);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='school_year_id') THEN
            ALTER TABLE public.schedules ADD COLUMN school_year_id UUID REFERENCES public.school_years(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='section_id') THEN
            ALTER TABLE public.schedules ADD COLUMN section_id UUID REFERENCES public.sections(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='quarter_id') THEN
            ALTER TABLE public.schedules ADD COLUMN quarter_id UUID REFERENCES public.quarters(id) ON DELETE SET NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schedules' AND column_name='updated_at') THEN
            ALTER TABLE public.schedules ADD COLUMN updated_at TIMESTAMPTZ DEFAULT NOW();
        END IF;

        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.schedules s
               SET school_year_id = sy.id
              FROM public.school_years sy
             WHERE s.school_year_id IS NULL
               AND s.school_year = sy.year_label;
        END IF;

        IF to_regclass('public.faculty') IS NOT NULL THEN
            UPDATE public.schedules s
               SET faculty_id = COALESCE(s.faculty_id, f.faculty_record_id),
                   faculty_record_id = COALESCE(s.faculty_record_id, s.faculty_id, f.faculty_record_id),
                   teacher_name = COALESCE(NULLIF(TRIM(s.teacher_name), ''), TRIM(CONCAT(f.first_name, ' ', f.last_name)))
              FROM public.faculty f
             WHERE (s.faculty_id = f.faculty_record_id
                 OR s.faculty_record_id = f.faculty_record_id
                 OR LOWER(TRIM(COALESCE(s.teacher, ''))) = LOWER(TRIM(COALESCE(f.email, ''))));

            UPDATE public.schedules s
               SET faculty_id = NULL
             WHERE s.faculty_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.faculty f WHERE f.faculty_record_id = s.faculty_id);

            UPDATE public.schedules s
               SET faculty_record_id = NULL
             WHERE s.faculty_record_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.faculty f WHERE f.faculty_record_id = s.faculty_record_id);
        END IF;

        BEGIN
            ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS schedules_grade_level_check;
            ALTER TABLE public.schedules ADD CONSTRAINT schedules_grade_level_check CHECK (grade_level IS NULL OR grade_level BETWEEN 1 AND 12);
            ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS schedules_time_order_check;
            ALTER TABLE public.schedules ADD CONSTRAINT schedules_time_order_check CHECK (time_end > time_start);
        EXCEPTION WHEN check_violation THEN
            RAISE NOTICE 'Skipped schedule range check constraint due to existing out-of-range rows.';
        END;
    END IF;
END $$;

-- 9. Subjects, Curriculums & School Policies Deduplication
DO $$
BEGIN
    IF to_regclass('public.curriculums') IS NOT NULL THEN
        BEGIN
            ALTER TABLE public.curriculums DROP CONSTRAINT IF EXISTS curriculums_grade_range_check;
            ALTER TABLE public.curriculums ADD CONSTRAINT curriculums_grade_range_check
                CHECK (grade_level_start BETWEEN 1 AND 12 AND grade_level_end BETWEEN 1 AND 12 AND grade_level_start <= grade_level_end);
        EXCEPTION WHEN check_violation THEN
            RAISE NOTICE 'Skipped curriculums grade range check due to existing rows.';
        END;
    END IF;

    IF to_regclass('public.subjects') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subjects' AND column_name='department') THEN
            ALTER TABLE public.subjects ALTER COLUMN department DROP NOT NULL;
        END IF;
        IF to_regclass('public.curriculums') IS NOT NULL THEN
            UPDATE public.subjects s
               SET curriculum_id = c.id
              FROM public.curriculums c
             WHERE s.curriculum_id IS NULL
               AND s.grade_level BETWEEN c.grade_level_start AND c.grade_level_end;
        END IF;
    END IF;

    IF to_regclass('public.school_policies') IS NOT NULL THEN
        DELETE FROM public.school_policies p
        USING (
            SELECT id,
                   ROW_NUMBER() OVER (PARTITION BY policy_name ORDER BY is_active DESC, created_at ASC, id ASC) AS rn
            FROM public.school_policies
        ) dup
        WHERE p.id = dup.id AND dup.rn > 1;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_school_policies_policy_name_unique
            ON public.school_policies (policy_name);
    END IF;
END $$;

-- 10. Academic Years, Quarters, Sections & Grades Repairs
DO $$
DECLARE
    active_sy_id UUID;
    source_sy_id UUID;
    sy_rec RECORD;
    con_rec RECORD;
BEGIN
    IF to_regclass('public.school_years') IS NOT NULL THEN
        -- Ensure at most 1 active school year
        WITH ranked AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY start_date DESC NULLS LAST, created_at DESC, id DESC) AS rn
            FROM public.school_years
            WHERE is_active = TRUE
        )
        UPDATE public.school_years sy
           SET is_active = FALSE
          FROM ranked r
         WHERE sy.id = r.id AND r.rn > 1;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_school_years_single_active
            ON public.school_years (is_active) WHERE is_active = TRUE;
    END IF;

    IF to_regclass('public.quarters') IS NOT NULL AND to_regclass('public.school_years') IS NOT NULL THEN
        WITH ranked_q AS (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY school_year_id ORDER BY quarter_number ASC, created_at ASC, id ASC) AS rn
            FROM public.quarters
            WHERE is_active = TRUE
        )
        UPDATE public.quarters q
           SET is_active = FALSE
          FROM ranked_q r
         WHERE q.id = r.id AND r.rn > 1;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_quarters_single_active_per_sy
            ON public.quarters (school_year_id) WHERE is_active = TRUE;

        -- Seed standard quarters for any school_year that has zero quarters
        FOR sy_rec IN
            SELECT id FROM public.school_years sy
            WHERE NOT EXISTS (SELECT 1 FROM public.quarters q WHERE q.school_year_id = sy.id)
        LOOP
            INSERT INTO public.quarters (school_year_id, quarter_number, quarter_name, semester_name, is_active, is_grading_open)
            VALUES
                (sy_rec.id, 1, '1st Quarter', '1st Semester', TRUE, TRUE),
                (sy_rec.id, 2, '2nd Quarter', '1st Semester', FALSE, FALSE),
                (sy_rec.id, 3, '3rd Quarter', '2nd Semester', FALSE, FALSE),
                (sy_rec.id, 4, '4th Quarter', '2nd Semester', FALSE, FALSE)
            ON CONFLICT (school_year_id, quarter_number) DO NOTHING;
        END LOOP;
    END IF;

    IF to_regclass('public.sections') IS NOT NULL THEN
        IF to_regclass('public.faculty') IS NOT NULL THEN
            UPDATE public.sections s
               SET adviser_id = NULL
             WHERE s.adviser_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.faculty f WHERE f.faculty_record_id = s.adviser_id);
        END IF;

        -- Safely seed active school year sections if it currently has zero sections
        SELECT id INTO active_sy_id FROM public.school_years WHERE is_active = TRUE LIMIT 1;
        IF active_sy_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sections WHERE school_year_id = active_sy_id) THEN
            SELECT s.school_year_id INTO source_sy_id
              FROM public.sections s
              JOIN public.school_years sy ON sy.id = s.school_year_id
             WHERE s.status = 'Active' AND sy.year_label < (SELECT year_label FROM public.school_years WHERE id = active_sy_id)
             ORDER BY sy.year_label DESC
             LIMIT 1;
            IF source_sy_id IS NULL THEN
                SELECT school_year_id INTO source_sy_id FROM public.sections WHERE status = 'Active' LIMIT 1;
            END IF;
            IF source_sy_id IS NOT NULL THEN
                INSERT INTO public.sections (grade_level, section_name, strand_id, adviser_id, school_year_id, room_number, max_capacity, status)
                SELECT s.grade_level, s.section_name, s.strand_id, s.adviser_id, active_sy_id, s.room_number, s.max_capacity, 'Active'
                  FROM public.sections s
                 WHERE s.school_year_id = source_sy_id AND s.status = 'Active'
                ON CONFLICT DO NOTHING;
            END IF;
        END IF;
    END IF;

    IF to_regclass('public.grades') IS NOT NULL THEN
        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.grades g
               SET school_year_id = sy.id
              FROM public.school_years sy
             WHERE g.school_year_id IS NULL
               AND g.school_year = sy.year_label;
            UPDATE public.grades g
               SET school_year = sy.year_label
              FROM public.school_years sy
             WHERE g.school_year_id = sy.id
               AND g.school_year IS DISTINCT FROM sy.year_label;
        END IF;

        -- Drop legacy single-year UNIQUE(student_record_id, subject, quarter) constraints that block multi-year grades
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

        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grades_student_subject_quarter_sy_unique') THEN
            BEGIN
                ALTER TABLE public.grades
                    ADD CONSTRAINT grades_student_subject_quarter_sy_unique
                    UNIQUE (student_record_id, subject, quarter, school_year);
            EXCEPTION WHEN duplicate_table OR duplicate_object OR unique_violation THEN
                NULL;
            END;
        END IF;
    END IF;
END $$;

-- 11. Live Data Cleanup, Safe Foreign Keys & Financial Status Sync
DO $$
DECLARE
    con_rec RECORD;
BEGIN
    -- Clean orphaned enrollments and deduplicate (student_record_id, school_year_id)
    IF to_regclass('public.enrollments') IS NOT NULL AND to_regclass('public.students') IS NOT NULL THEN
        DELETE FROM public.enrollments e
        WHERE NOT EXISTS (SELECT 1 FROM public.students s WHERE s.student_record_id = e.student_record_id);

        DELETE FROM public.enrollments e
        USING (
            SELECT id,
                   ROW_NUMBER() OVER (PARTITION BY student_record_id, school_year_id ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC) AS rn
            FROM public.enrollments
            WHERE school_year_id IS NOT NULL
        ) dup
        WHERE e.id = dup.id AND dup.rn > 1;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_enrollments_student_sy_unique
            ON public.enrollments (student_record_id, school_year_id) WHERE school_year_id IS NOT NULL;
    END IF;

    -- Clean students legacy/drifted fields (do not erase valid numeric LRNs)
    IF to_regclass('public.students') IS NOT NULL THEN
        UPDATE public.students
           SET lrn_id = NULL
         WHERE lrn_id IS NOT NULL
           AND (UPPER(TRIM(lrn_id)) LIKE 'STD-%'
             OR UPPER(TRIM(lrn_id)) LIKE 'STU-%'
             OR TRIM(lrn_id) = TRIM(COALESCE(student_id, '')));

        UPDATE public.students
           SET lrn = COALESCE(NULLIF(TRIM(lrn), ''), NULLIF(TRIM(lrn_id), '')),
               lrn_id = COALESCE(NULLIF(TRIM(lrn_id), ''), NULLIF(TRIM(lrn), ''))
         WHERE (lrn IS NULL OR TRIM(lrn) = '' OR lrn_id IS NULL OR TRIM(lrn_id) = '')
           AND (NULLIF(TRIM(lrn), '') IS NOT NULL OR NULLIF(TRIM(lrn_id), '') IS NOT NULL);

        UPDATE public.students
           SET address = COALESCE(NULLIF(TRIM(address), ''), NULLIF(TRIM(home_address), '')),
               home_address = COALESCE(NULLIF(TRIM(home_address), ''), NULLIF(TRIM(address), ''))
         WHERE (address IS NULL OR TRIM(address) = '' OR home_address IS NULL OR TRIM(home_address) = '')
           AND (NULLIF(TRIM(address), '') IS NOT NULL OR NULLIF(TRIM(home_address), '') IS NOT NULL);

        UPDATE public.students
           SET enrollment_status = status
         WHERE (is_archived = TRUE OR status IN ('Archived', 'Graduated', 'Transferred', 'Dropped', 'Inactive'))
           AND enrollment_status IS DISTINCT FROM status;

        IF to_regclass('public.sections') IS NOT NULL THEN
            UPDATE public.students st
               SET current_section_id = sec.id
              FROM (
                  SELECT DISTINCT ON (s.grade_level, LOWER(TRIM(s.section_name)))
                         s.id, s.grade_level, LOWER(TRIM(s.section_name)) AS sec_key
                    FROM public.sections s
                    LEFT JOIN public.school_years sy ON sy.id = s.school_year_id
                   WHERE s.status = 'Active'
                   ORDER BY s.grade_level, LOWER(TRIM(s.section_name)), sy.is_active DESC NULLS LAST, s.created_at DESC
              ) sec
             WHERE st.current_section_id IS NULL
               AND st.section_name IS NOT NULL
               AND st.grade_level = sec.grade_level
               AND LOWER(TRIM(REGEXP_REPLACE(st.section_name, '^(Grade|Gr\.?)\s*\d+\s*[-–—:]*\s*', '', 'i'))) = sec.sec_key;
        END IF;
    END IF;

    -- Normalize faculty departments to match UI dropdown options
    IF to_regclass('public.faculty') IS NOT NULL THEN
        UPDATE public.faculty SET department = 'Elementary Department' WHERE department = 'Elementary';
        UPDATE public.faculty SET department = 'Junior High School' WHERE department = 'Junior High';
        UPDATE public.faculty SET department = 'Senior High School' WHERE department = 'Senior High';
        UPDATE public.faculty SET department = 'Administrative & Support Staff' WHERE department IN ('Administration', 'Administrative');
        UPDATE public.faculty SET is_archived = FALSE WHERE is_archived IS NULL;
    END IF;

    -- Backfill student_finances.school_year_id and reconcile stale payment statuses (never touch generated total_fees/balance)
    IF to_regclass('public.student_finances') IS NOT NULL THEN
        IF to_regclass('public.school_years') IS NOT NULL THEN
            UPDATE public.student_finances sf
               SET school_year_id = sy.id
              FROM public.school_years sy
             WHERE sf.school_year_id IS NULL
               AND sf.school_year = sy.year_label;
        END IF;

        UPDATE public.student_finances
           SET status = CASE
               WHEN GREATEST(0, COALESCE(tuition_fee, 0) + COALESCE(miscellaneous_fee, 0) - COALESCE(discount_amount, 0)) <= 0
                 OR COALESCE(amount_paid, 0) >= GREATEST(0, COALESCE(tuition_fee, 0) + COALESCE(miscellaneous_fee, 0) - COALESCE(discount_amount, 0))
                   THEN 'paid'
               WHEN COALESCE(amount_paid, 0) > 0
                   THEN 'partial'
               ELSE 'unpaid'
           END;

        -- Drop any legacy single-column UNIQUE(student_record_id) so student_finances isolates per school year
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

        BEGIN
            CREATE UNIQUE INDEX IF NOT EXISTS idx_student_finances_student_sy_unique
                ON public.student_finances (student_record_id, school_year_id) WHERE school_year_id IS NOT NULL;
        EXCEPTION WHEN unique_violation THEN
            RAISE NOTICE 'Skipped idx_student_finances_student_sy_unique due to existing duplicate finance rows.';
        END;
    END IF;

    -- Add safe Foreign Keys (guarded so existing edge anomalies do not abort migration)
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sections_adviser_fk') THEN
            ALTER TABLE public.sections ADD CONSTRAINT sections_adviser_fk
                FOREIGN KEY (adviser_id) REFERENCES public.faculty(faculty_record_id) ON DELETE SET NULL;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'sections_adviser_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedules_faculty_fk') THEN
            ALTER TABLE public.schedules ADD CONSTRAINT schedules_faculty_fk
                FOREIGN KEY (faculty_id) REFERENCES public.faculty(faculty_record_id) ON DELETE SET NULL;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'schedules_faculty_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'enrollments_student_fk') THEN
            ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'enrollments_student_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'student_finances_student_fk') THEN
            ALTER TABLE public.student_finances ADD CONSTRAINT student_finances_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'student_finances_student_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_student_fk') THEN
            ALTER TABLE public.payments ADD CONSTRAINT payments_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'payments_student_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grades_student_fk') THEN
            ALTER TABLE public.grades ADD CONSTRAINT grades_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'grades_student_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_student_fk') THEN
            ALTER TABLE public.attendance ADD CONSTRAINT attendance_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'attendance_student_fk skipped: %', SQLERRM; END;

    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transcripts_student_fk') THEN
            ALTER TABLE public.transcripts ADD CONSTRAINT transcripts_student_fk
                FOREIGN KEY (student_record_id) REFERENCES public.students(student_record_id) ON DELETE CASCADE;
        END IF;
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'transcripts_student_fk skipped: %', SQLERRM; END;
END $$;

-- 12. Performance Indexes, updated_at Triggers & Grants
CREATE INDEX IF NOT EXISTS idx_sections_adviser ON public.sections(adviser_id);
CREATE INDEX IF NOT EXISTS idx_sections_strand ON public.sections(strand_id);
CREATE INDEX IF NOT EXISTS idx_schedules_sy ON public.schedules(school_year_id);
CREATE INDEX IF NOT EXISTS idx_schedules_section ON public.schedules(section_id);
CREATE INDEX IF NOT EXISTS idx_schedules_faculty ON public.schedules(faculty_id);
CREATE INDEX IF NOT EXISTS idx_schedules_grade ON public.schedules(grade_level);
CREATE INDEX IF NOT EXISTS idx_subjects_curriculum ON public.subjects(curriculum_id);
CREATE INDEX IF NOT EXISTS idx_subjects_strand ON public.subjects(strand_id);
CREATE INDEX IF NOT EXISTS idx_students_section ON public.students(current_section_id);
CREATE INDEX IF NOT EXISTS idx_students_strand ON public.students(current_strand_id);
CREATE INDEX IF NOT EXISTS idx_students_scholarship ON public.students(scholarship_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_strand ON public.enrollments(strand_id);
CREATE INDEX IF NOT EXISTS idx_student_finances_student_sy ON public.student_finances(student_record_id, school_year_id);
CREATE INDEX IF NOT EXISTS idx_payments_student_sy ON public.payments(student_record_id, school_year_id);
CREATE INDEX IF NOT EXISTS idx_attendance_student_sy ON public.attendance(student_record_id, school_year_id);
CREATE INDEX IF NOT EXISTS idx_transcripts_student_sy ON public.transcripts(student_record_id, school_year_id);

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

-- 13. Role-Based Row-Level Security (RLS) Policies & Login Helper RPC
-- Replaces all legacy permissive USING (true) policies with role-scoped access.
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

-- Restrict anon privileges (zero write access; RLS yields 0 rows to anon)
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

    -- admins: Admins only
    IF to_regclass('public.admins') IS NOT NULL THEN
        CREATE POLICY admins_admin_all ON public.admins
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
    END IF;

    -- faculty: Admins full access; individual faculty may read own profile row (for AuthContext status resolution)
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

    -- students: Admins full access; active faculty SELECT & demographic UPDATE; students SELECT own row only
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

    -- enrollments: Admins full; active faculty SELECT; active student SELECT own rows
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

    -- student_finances: Admins full; active student SELECT own ledger; faculty zero access
    IF to_regclass('public.student_finances') IS NOT NULL THEN
        CREATE POLICY student_finances_admin_all ON public.student_finances
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY student_finances_student_select_own ON public.student_finances
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    -- payments: Admins full; active student SELECT own receipts; faculty zero access
    IF to_regclass('public.payments') IS NOT NULL THEN
        CREATE POLICY payments_admin_all ON public.payments
            FOR ALL TO authenticated
            USING (public.is_admin())
            WITH CHECK (public.is_admin());
        CREATE POLICY payments_student_select_own ON public.payments
            FOR SELECT TO authenticated
            USING (public.is_own_student_record(student_record_id));
    END IF;

    -- grades: Admins & active faculty full; active student SELECT own grades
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

    -- attendance: Admins & active faculty full; active student SELECT own attendance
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

    -- transcripts: Admins full; active faculty SELECT; active student SELECT own transcripts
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

    -- Academic & institutional configuration tables: Admins full CRUD; active portal users SELECT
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

NOTIFY pgrst, 'reload schema';
