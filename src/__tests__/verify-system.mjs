import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findMatchedSiblings,
  resolveAutoSiblingEligibility,
  calculateProratedGrantValue,
  computeQuarterlyBreakdown,
  isOtherFeePayment,
} from '../utils/financeRules.js';
import {
  resolveTargetFeeAccounts,
  matchesFeeScopeFilter,
  formatFeeScopeLabel,
  getStudentFeeChargesForSy,
} from '../utils/schoolFeesRegistry.js';
import {
  findPreviousSchoolYear,
  buildStudentReturnMetaMap,
  filterReturningLookup,
} from '../utils/returningStudents.js';
import {
  filterSubjectsForSy,
  isSubjectUsedInOtherSy,
  parseSubjectRegistry,
  formatFacultySubjectLabel,
  isFacultySubjectEntrySelected,
  sortSubjectsByNameAndGrade,
} from '../utils/subjectSyRegistry.js';
import { getSchoolYearStartYear } from '../utils/formatters.js';
import { formatStudentId } from '../utils/studentId.js';
import { formatFacultyId } from '../utils/facultyId.js';
import {
  canTeacherEditStudent,
  getTeacherGradeAccess,
  canTeacherViewGrade,
  canTeacherEditGrade,
  computeSectionSubjectCompleteness,
} from '../utils/teacherRoster.js';
import {
  PORTAL_ROLES,
  PORTAL_ROLE_MAP,
  ROLE_HOME,
  BLOCKED_FACULTY_STATUSES,
  BLOCKED_STUDENT_STATUSES,
  getAdminDisplayRole,
  getRoleDocLabel,
} from '../lib/roles.js';
import { runTeacherFilteringTests } from './teacher-filtering.mjs';
import { runTeacherWriteIntegrityTests } from './teacher-write-integrity.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

console.log('----------------------------------------------------');
console.log('RUNNING AUTOMATED VERIFICATION SUITE');
console.log('Target: School Year Isolation & Batch Subject Addition');
console.log('----------------------------------------------------');

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failedTests++;
    console.error(`[FAIL] ${name}`);
    console.error(`       Error: ${err.message}`);
  }
}

async function testAsync(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failedTests++;
    console.error(`[FAIL] ${name}`);
    console.error(`       Error: ${err.message}`);
  }
}

// ==========================================
// TEST SUITE 1: School Year Context & Isolation Rules
// ==========================================

test('AuthContext defines multi-year isolation state & getters', () => {
  const authContextPath = path.join(rootDir, 'src', 'contexts', 'AuthContext.jsx');
  const code = fs.readFileSync(authContextPath, 'utf8');

  assert.ok(code.includes('selectedSchoolYear'), 'Missing selectedSchoolYear state');
  assert.ok(code.includes('isHistoricalYear'), 'Missing isHistoricalYear computation');
  assert.ok(code.includes('activeSchoolYear'), 'Missing activeSchoolYear tracking');
  assert.ok(code.includes('isHistoricalYear: Boolean(selectedSchoolYear && !selectedSchoolYear.is_active)'), 'Missing historical check logic');
});

test('SchoolYearSelector renders active and archived badges with proper attributes', () => {
  const compPath = path.join(rootDir, 'src', 'components', 'SchoolYearSelector.jsx');
  const code = fs.readFileSync(compPath, 'utf8');

  assert.ok(code.includes('currentLabel'), 'Selector must display currentLabel state');
  assert.ok(code.includes('Active'), 'Selector must distinguish Active year');
  assert.ok(code.includes('Archived'), 'Selector must distinguish Archived/Historical year');
  assert.ok(code.includes('sy.year_label'), 'Selector must display sy.year_label');
  // Check no emojis
  assert.ok(!code.match(/[\u{1F300}-\u{1F9FF}]/u), 'SchoolYearSelector must not contain emojis');
});

test('Historical Banner warning is integrated into Dashboard and Teacher Layouts', () => {
  const dashPath = path.join(rootDir, 'src', 'components', 'DashboardLayout.jsx');
  const teachPath = path.join(rootDir, 'src', 'components', 'TeacherLayout.jsx');

  const dashCode = fs.readFileSync(dashPath, 'utf8');
  const teachCode = fs.readFileSync(teachPath, 'utf8');

  assert.ok(dashCode.includes('isHistoricalYear'), 'DashboardLayout must check isHistoricalYear');
  assert.ok(dashCode.includes('Viewing archived records for'), 'DashboardLayout must render historical notice');
  assert.ok(dashCode.includes('Return to Active S.Y.'), 'DashboardLayout must have button to return to active school year');

  assert.ok(teachCode.includes('isHistoricalYear'), 'TeacherLayout must check isHistoricalYear');
  assert.ok(teachCode.includes('Viewing archived records for'), 'TeacherLayout must render historical notice');
});

// ==========================================
// TEST SUITE 2: Module-Level School Year Scoping
// ==========================================

test('TeacherGradesPage isolates data and enforces read-only mode for historical school years', () => {
  const gradesPath = path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx');
  const code = fs.readFileSync(gradesPath, 'utf8');
  const guardsPath = path.join(rootDir, 'src', 'utils', 'teacherMutationGuards.js');
  const guardsCode = fs.readFileSync(guardsPath, 'utf8');

  assert.ok(code.includes('currentSy'), 'Must compute currentSy');
  assert.ok(code.includes('school_year_id'), 'Must query or store school_year_id');
  assert.ok(code.includes('isHistoricalYear'), 'Must check isHistoricalYear');
  assert.ok(code.includes('setGradingLocked(true)'), 'Must lock grades for historical years');
  assert.ok(code.includes('saveTeacherGrades('), 'Must delegate grade writes to saveTeacherGrades');
  assert.ok(
    guardsCode.includes("GRADE_MUTATION_STRATEGY = 'identity-preserving-update-insert-only'"),
    'Must use identity-preserving targeted update + insert-only strategy for grades'
  );
  const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(
    !stripComments(code).includes('.upsert(') && !stripComments(guardsCode).includes('.upsert('),
    'Grade writes must not use text-label or non-school-year upsert'
  );
  assert.ok(
    !code.includes("onConflict: 'student_record_id,subject,quarter'") &&
      !guardsCode.includes("'student_record_id,subject,quarter'"),
    'Must not downgrade to non-school-year conflict target'
  );
});

test('StudentGradesPage isolates grades to selectedSchoolYear', () => {
  const pathFile = path.join(rootDir, 'src', 'pages', 'student', 'StudentGradesPage.jsx');
  const code = fs.readFileSync(pathFile, 'utf8');

  assert.ok(code.includes('selectedSchoolYear'), 'Must use selectedSchoolYear from AuthContext');
  assert.ok(code.includes('currentSy'), 'Must derive currentSy');
  assert.ok(code.includes("school_year_id', currentSy.id"), 'Must filter query by school_year_id');
});

test('TeacherSchedulesPage isolates teacher schedule to active/selected school year', () => {
  const pathFile = path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherSchedulesPage.jsx');
  const code = fs.readFileSync(pathFile, 'utf8');

  assert.ok(code.includes('currentSy'), 'Must use currentSy');
  assert.ok(code.includes('school_year_id'), 'Must query school_year_id');
});

test('SchedulesPage isolates master schedules to selected school year', () => {
  const pathFile = path.join(rootDir, 'src', 'pages', 'SchedulesPage.jsx');
  const code = fs.readFileSync(pathFile, 'utf8');

  assert.ok(code.includes('currentSy'), 'Must compute currentSy');
  assert.ok(code.includes('school_year_id'), 'Must query and save school_year_id');
});

test('EnrollmentPage isolates student enrollments by school year', () => {
  const pathFile = path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx');
  const code = fs.readFileSync(pathFile, 'utf8');

  assert.ok(code.includes('currentSy'), 'Must compute currentSy');
  assert.ok(code.includes('school_year_id'), 'Must filter enrollments by school_year_id');
});

test('FinancePage isolates invoices, payments, and discounts by school year', () => {
  const pathFile = path.join(rootDir, 'src', 'pages', 'FinancePage.jsx');
  const code = fs.readFileSync(pathFile, 'utf8');

  assert.ok(code.includes('currentSy'), 'Must compute currentSy');
  assert.ok(code.includes('school_year_id'), 'Must query finances by school_year_id');
  assert.ok(
    !code.includes('(isViewingActiveSy && !droppedOnly)'),
    'FinancePage must not auto-include unenrolled active students when switching active school year'
  );
});

test('Active students do not leak across school years in Overview, Student Records, Transcripts, or Teacher rosters', () => {
  const dashCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'DashboardPage.jsx'), 'utf8');
  assert.ok(
    !dashCode.includes('!isHistoricalYear ? activeStu.slice'),
    'DashboardPage must not fall back to global activeStu when selected S.Y. has zero enrollments'
  );

  const stuCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'StudentsPage.jsx'), 'utf8');
  assert.ok(
    !stuCode.includes("return !e || !['Dropped', 'Transferred Out'].includes(e.enrollment_status)"),
    'StudentsPage must require an enrollment row for currentSy when currentSy.id exists'
  );

  const trCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'TranscriptsPage.jsx'), 'utf8');
  assert.ok(
    trCode.includes('currentSy?.id && !enrByStu.has(s.student_record_id)'),
    'TranscriptsPage must require an active enrollment in currentSy.id'
  );

  const classListCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'ClassListPage.jsx'), 'utf8');
  assert.ok(
    classListCode.includes('resolveTeacherAssignmentScope') &&
      classListCode.includes('fetchScopedStudents') &&
      !/\.from\(['"]students['"]\)\s*\.select\(['"]\*['"]\)/.test(classListCode),
    'ClassListPage must delegate roster loading to shared assignment-scoped fetchScopedStudents'
  );

  const rosterCode = fs.readFileSync(path.join(rootDir, 'src', 'utils', 'teacherRoster.js'), 'utf8');
  assert.ok(
    rosterCode.includes('if (!sy.id)') && rosterCode.includes(".eq('school_year_id', sy.id)"),
    'fetchScopedStudents must fail closed when school_year_id is missing and scope enrollments by school_year_id'
  );

  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(
    facCode.includes('isHistoricalYear') && facCode.includes('isFacultyAssignedInSy'),
    'FacultyPage must scope faculty records by selected school year and support archived historical view'
  );

  const settingsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(
    settingsCode.includes('isFacultyAssignedInSy') && settingsCode.includes("status: 'Archived'") && settingsCode.includes("employment_status: 'Archived'"),
    'SettingsPage handleSetActiveSY must move un-enrolled students and unassigned faculty to Archived when switching active school year'
  );

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(
    enrCode.includes('const canPromote = !existingEnr && !isGrad && Number(s.grade_level) < 12;'),
    'EnrollmentPage must allow promoting archived prior-year students into the new active school year'
  );
});

test('Class sections are strictly partitioned by school year with copy support across modules', () => {
  const settingsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(settingsCode.includes("school_year_id', currentSy.id"), 'SettingsPage must filter sections by currentSy.id');
  assert.ok(settingsCode.includes('handleCopyFromPreviousSy'), 'SettingsPage must include handleCopyFromPreviousSy');
  assert.ok(settingsCode.includes('IcoCopy'), 'SettingsPage must have copy SVG icon');

  const schedCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SchedulesPage.jsx'), 'utf8');
  assert.ok(schedCode.includes("school_year_id', currentSy.id"), 'SchedulesPage must filter sections by currentSy.id');

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(enrCode.includes("school_year_id', currentSy.id"), 'EnrollmentPage must filter sections by currentSy.id');

  const stuCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'StudentsPage.jsx'), 'utf8');
  assert.ok(stuCode.includes("school_year_id', currentSy.id"), 'StudentsPage must filter sections by currentSy.id');

  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(facCode.includes("school_year_id', currentSy.id"), 'FacultyPage must filter sections by currentSy.id');

  const classListCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'ClassListPage.jsx'), 'utf8');
  assert.ok(
    classListCode.includes('resolveTeacherAssignmentScope'),
    'ClassListPage must load sections partitioned by selected school year via resolveTeacherAssignmentScope'
  );
});

// ==========================================
// TEST SUITE 3: DepEd Subject Codes & Batch Addition
// ==========================================

function getStandardSubjectCode(name, grade) {
  const norm = (name || '').toLowerCase().trim();
  let prefix;
  if (norm.includes('math')) prefix = 'MATH';
  else if (norm.includes('scien')) prefix = 'SCI';
  else if (norm.includes('mother tongue')) prefix = 'MTB';
  else if (norm.includes('filipino')) prefix = 'FIL';
  else if (norm.includes('english')) prefix = 'ENG';
  else if (norm.includes('araling panlipunan') || norm === 'ap') prefix = 'AP';
  else if (norm.includes('edukasyon sa pagpapakatao') || norm.includes('esp')) prefix = 'ESP';
  else if (norm.includes('edukasyong pantahanan') || norm.includes('epp')) prefix = 'EPP';
  else if (norm.includes('technology and livelihood') || norm.includes('tle')) prefix = 'TLE';
  else if (norm.includes('mapeh')) prefix = 'MAPEH';
  else if (norm.includes('oral comm')) prefix = 'ORALCOMM';
  else if (norm.includes('reading and writing')) prefix = 'READWRITE';
  else if (norm.includes('komunikasyon')) prefix = 'KOM';
  else if (norm.includes('pagbasa')) prefix = 'PAGBASA';
  else if (norm.includes('21st century')) prefix = 'LIT21';
  else if (norm.includes('contemporary philippine')) prefix = 'CPAR';
  else if (norm.includes('statistics')) prefix = 'STAT';
  else if (norm.includes('earth and life')) prefix = 'ELS';
  else if (norm.includes('physical science')) prefix = 'PHYSCI';
  else if (norm.includes('personal dev')) prefix = 'PERDEV';
  else if (norm.includes('understanding culture') || norm.includes('ucsp')) prefix = 'UCSP';
  else if (norm.includes('physical education') || norm.includes('pe')) prefix = 'PE';
  else if (norm.includes('empowerment tech')) prefix = 'EMPOTECH';
  else if (norm.includes('english for academic') || norm.includes('eapp')) prefix = 'EAPP';
  else if (norm.includes('media and info') || norm.includes('mil')) prefix = 'MIL';
  else if (norm.includes('philosophy')) prefix = 'PHIL';
  else if (norm.includes('practical research 1')) prefix = 'PR1';
  else if (norm.includes('practical research 2')) prefix = 'PR2';
  else if (norm.includes('inquiries')) prefix = '3IS';
  else if (norm.includes('entrepreneurship')) prefix = 'ENTREP';
  else if (norm.includes('pre-calculus')) prefix = 'PRECALC';
  else if (norm.includes('basic calculus')) prefix = 'BASCALC';
  else if (norm.includes('biology 1')) prefix = 'BIO1';
  else if (norm.includes('biology 2')) prefix = 'BIO2';
  else if (norm.includes('physics 1')) prefix = 'PHYS1';
  else if (norm.includes('physics 2')) prefix = 'PHYS2';
  else if (norm.includes('chemistry 1')) prefix = 'CHEM1';
  else if (norm.includes('chemistry 2')) prefix = 'CHEM2';
  else {
    const words = name.replace(/[^a-zA-Z0-9\s]/g, '').split(/\s+/).filter(Boolean);
    if (words.length === 1) {
      prefix = words[0].substring(0, 4).toUpperCase();
    } else {
      prefix = words.map(w => w[0]).join('').substring(0, 5).toUpperCase();
    }
  }
  return grade ? `${prefix}-${grade}` : prefix;
}

test('Standard subject code generator maps JHS subjects with grade suffixes', () => {
  assert.equal(getStandardSubjectCode('Mathematics', 7), 'MATH-7');
  assert.equal(getStandardSubjectCode('Science', 8), 'SCI-8');
  assert.equal(getStandardSubjectCode('English', 9), 'ENG-9');
  assert.equal(getStandardSubjectCode('Filipino', 10), 'FIL-10');
  assert.equal(getStandardSubjectCode('Araling Panlipunan', 7), 'AP-7');
  assert.equal(getStandardSubjectCode('MAPEH', 8), 'MAPEH-8');
  assert.equal(getStandardSubjectCode('Technology and Livelihood Education (TLE)', 9), 'TLE-9');
  assert.equal(getStandardSubjectCode('Edukasyon sa Pagpapakatao (EsP)', 10), 'ESP-10');
});

test('Standard subject code generator maps SHS Core & Specialized subjects', () => {
  assert.equal(getStandardSubjectCode('Oral Communication in Context', 11), 'ORALCOMM-11');
  assert.equal(getStandardSubjectCode('Reading and Writing Skills', 11), 'READWRITE-11');
  assert.equal(getStandardSubjectCode('Statistics and Probability', 11), 'STAT-11');
  assert.equal(getStandardSubjectCode('Pre-Calculus', 11), 'PRECALC-11');
  assert.equal(getStandardSubjectCode('Basic Calculus', 11), 'BASCALC-11');
  assert.equal(getStandardSubjectCode('General Biology 1', 11), 'BIO1-11');
  assert.equal(getStandardSubjectCode('General Physics 1', 12), 'PHYS1-12');
  assert.equal(getStandardSubjectCode('General Chemistry 1', 12), 'CHEM1-12');
  assert.equal(getStandardSubjectCode('Practical Research 1', 11), 'PR1-11');
  assert.equal(getStandardSubjectCode('Inquiries, Investigations, and Immersion', 12), '3IS-12');
});

test('Batch deduplication correctly filters in-batch duplicates and database duplicates', () => {
  const existingDbSubjects = [
    { curriculum_id: 'curr-jhs', grade_level: 7, subject_name: 'Mathematics' },
    { curriculum_id: 'curr-jhs', grade_level: 7, subject_name: 'Science' },
  ];

  const candidateBatchRows = [
    { grade_level: '7', subject_name: 'Mathematics', subject_code: 'MATH-7' }, // DB duplicate
    { grade_level: '7', subject_name: 'English', subject_code: 'ENG-7' },       // Valid new
    { grade_level: '7', subject_name: 'English', subject_code: 'ENG-7-ALT' },   // Batch duplicate
    { grade_level: '8', subject_name: 'Mathematics', subject_code: 'MATH-8' }, // Valid new (different grade)
  ];

  const batchCurrId = 'curr-jhs';
  const seenInBatch = new Set();
  const toInsert = [];
  let skippedBatchDuplicates = 0;
  let skippedDbDuplicates = 0;

  for (const row of candidateBatchRows) {
    const key = `${row.grade_level}::${row.subject_name.trim().toLowerCase()}`;
    if (seenInBatch.has(key)) {
      skippedBatchDuplicates++;
      continue;
    }
    seenInBatch.add(key);

    const existsInDb = existingDbSubjects.some(s =>
      s.curriculum_id === batchCurrId &&
      s.grade_level === Number(row.grade_level) &&
      (s.subject_name ?? '').trim().toLowerCase() === row.subject_name.trim().toLowerCase()
    );

    if (existsInDb) {
      skippedDbDuplicates++;
      continue;
    }

    toInsert.push(row);
  }

  assert.equal(skippedDbDuplicates, 1, 'Should skip 1 existing DB duplicate (Grade 7 Math)');
  assert.equal(skippedBatchDuplicates, 1, 'Should skip 1 duplicate within batch (Grade 7 English #2)');
  assert.equal(toInsert.length, 2, 'Should keep exactly 2 subjects to insert');
  assert.equal(toInsert[0].subject_name, 'English');
  assert.equal(toInsert[1].subject_name, 'Mathematics');
  assert.equal(toInsert[1].grade_level, '8');
});

// ==========================================
// TEST SUITE 4: SQL Migration Integrity
// ==========================================

test('supabase_complete_migration.sql contains multi-year partitioning columns and constraints', () => {
  const sqlPath = path.join(rootDir, 'supabase_complete_migration.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.ok(sql.includes('school_year_id UUID REFERENCES school_years(id)'), 'Missing school_year_id in grades');
  assert.ok(sql.includes('school_year VARCHAR(50)'), 'Missing school_year VARCHAR in grades');
  assert.ok(sql.includes('idx_grades_sy_student'), 'Missing idx_grades_sy_student index');
  assert.ok(sql.includes('idx_grades_sy_label'), 'Missing idx_grades_sy_label index');
  assert.ok(sql.includes('grades_student_subject_quarter_sy_unique'), 'Missing multi-year unique constraint on grades');
  assert.ok(sql.includes('idx_sections_sy_grade_name_unique'), 'Missing multi-year unique index on sections');
});

// ==========================================
// TEST SUITE 5: Strict Codebase Rules
// ==========================================

test('Codebase check: strictly zero emojis in UI labels, notices, and tooltips across modified files', () => {
  const targetFiles = [
    path.join(rootDir, 'src', 'components', 'SchoolYearSelector.jsx'),
    path.join(rootDir, 'src', 'components', 'DashboardLayout.jsx'),
    path.join(rootDir, 'src', 'components', 'TeacherLayout.jsx'),
    path.join(rootDir, 'src', 'pages', 'SubjectsPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'SchedulesPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'StudentsPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'),
    path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherSchedulesPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'teacher', 'ClassListPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentGradesPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentProfilePage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentSchedulesPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentTranscriptPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentAttendancePage.jsx'),
    path.join(rootDir, 'src', 'pages', 'student', 'StudentBalancePage.jsx'),
    path.join(rootDir, 'src', 'pages', 'FinancePage.jsx'),
    path.join(rootDir, 'src', 'pages', 'ScholarshipsPage.jsx'),
    path.join(rootDir, 'src', 'pages', 'TranscriptsPage.jsx'),
    path.join(rootDir, 'src', 'utils', 'assistanceRegistry.js'),
    path.join(rootDir, 'src', 'utils', 'financeRules.js'),
    path.join(rootDir, 'src', 'utils', 'schoolFeesRegistry.js'),
    path.join(rootDir, 'src', 'utils', 'returningStudents.js'),
    path.join(rootDir, 'src', 'utils', 'subjectSyRegistry.js'),
    path.join(rootDir, 'src', 'components', 'Sidebar.jsx'),
    path.join(rootDir, 'src', 'components', 'StudentSidebar.jsx'),
    path.join(rootDir, 'src', 'components', 'StudentLayout.jsx'),
  ];

  const emojiRegex = /[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F1E0}-\u{1F1FF}]/u;

  for (const file of targetFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const match = content.match(emojiRegex);
    assert.ok(!match, `File ${path.basename(file)} contains an emoji: ${match ? match[0] : ''}`);
  }
});

// ==========================================
// TEST SUITE 6: Post-Defense Panelist Revisions
// ==========================================

test('Sibling detection matches shared parent/guardian records and respects eligibility rules', () => {
  const roster = [
    {
      student_record_id: 's-1',
      student_id: '2026-0001',
      first_name: 'Juan',
      last_name: 'Dela Cruz',
      guardian_name: 'Maria Santos-Dela Cruz',
      guardian_contact: '0917-555-1234',
      status: 'Active',
    },
    {
      student_record_id: 's-2',
      student_id: '2026-0002',
      first_name: 'Ana',
      last_name: 'Dela Cruz',
      guardian_name: '  maria santos dela cruz ',
      guardian_contact: '+63 917 555 1234',
      status: 'Active',
    },
    {
      student_record_id: 's-3',
      student_id: '2026-0003',
      first_name: 'Pedro',
      last_name: 'Dela Cruz',
      guardian_name: 'Maria Santos Dela Cruz',
      guardian_contact: '09175551234',
      status: 'Dropped',
    },
  ];
  const grants = [
    { id: 'sch-esc', code: 'ESC', name: 'ESC Grant', discount_type: 'fixed_amount', discount_value: 9000, is_active: true },
    { id: 'sch-sib', code: 'SIBLING-10', name: 'Sibling Discount', discount_type: 'percentage', discount_value: 10, is_active: true },
    { id: 'sch-full', code: 'ACAD-100', name: 'Academic Full Scholar', discount_type: 'percentage', discount_value: 100, is_active: true },
  ];

  const matched = findMatchedSiblings(roster[1], roster);
  assert.equal(matched.length, 1, 'Should exclude self and dropped sibling, matching 1 active sibling');
  assert.equal(matched[0].student_record_id, 's-1');

  const eligibleRes = resolveAutoSiblingEligibility({
    targetStudent: roster[1],
    allStudents: roster,
    scholarships: grants,
    primaryGrantId: 'sch-esc',
    secondaryGrantId: '',
  });
  assert.equal(eligibleRes.eligible, true);
  assert.equal(eligibleRes.canAutoApply, true, 'Should auto-apply 10% sibling discount into open secondary slot');
  assert.equal(eligibleRes.siblingGrant?.id, 'sch-sib');

  const fullWaiverRes = resolveAutoSiblingEligibility({
    targetStudent: roster[1],
    allStudents: roster,
    scholarships: grants,
    primaryGrantId: 'sch-full',
    secondaryGrantId: '',
  });
  assert.equal(fullWaiverRes.hasFullWaiver, true);
  assert.equal(fullWaiverRes.eligible, false, 'Should block sibling discount when 100% waiver already applies');
  assert.equal(fullWaiverRes.canAutoApply, false);

  const dupRes = resolveAutoSiblingEligibility({
    targetStudent: roster[1],
    allStudents: roster,
    scholarships: grants,
    primaryGrantId: 'sch-sib',
    secondaryGrantId: '',
  });
  assert.equal(dupRes.alreadyHasSibling, true);
  assert.equal(dupRes.canAutoApply, false, 'Should not duplicate existing sibling discount');
});

test('All 3 portals (Admin, Teacher, Student) anchor roles and include SchoolYearSelector', () => {
  const authCode = fs.readFileSync(path.join(rootDir, 'src', 'contexts', 'AuthContext.jsx'), 'utf8');
  assert.ok(authCode.includes("eq('user_id', authUid)"), 'AuthContext should anchor profile lookup on user_id');
  assert.ok(authCode.includes("findAnchoredProfile('admins')"), 'AuthContext must check admins table');
  assert.ok(authCode.includes("findAnchoredProfile('faculty')"), 'AuthContext must check faculty table');
  assert.ok(authCode.includes("findAnchoredProfile('students')"), 'AuthContext must check students table');

  const adminSidebar = fs.readFileSync(path.join(rootDir, 'src', 'components', 'Sidebar.jsx'), 'utf8');
  const teacherSidebar = fs.readFileSync(path.join(rootDir, 'src', 'components', 'TeacherSidebar.jsx'), 'utf8');
  const studentSidebar = fs.readFileSync(path.join(rootDir, 'src', 'components', 'StudentSidebar.jsx'), 'utf8');
  const studentLayout = fs.readFileSync(path.join(rootDir, 'src', 'components', 'StudentLayout.jsx'), 'utf8');

  assert.ok(adminSidebar.includes('<SchoolYearSelector'), 'Admin sidebar must include SchoolYearSelector');
  assert.ok(adminSidebar.includes('/dashboard/scholarships'), 'Admin sidebar must link to Scholarships & Grants');
  assert.ok(teacherSidebar.includes('<SchoolYearSelector'), 'Teacher sidebar must include SchoolYearSelector');
  assert.ok(studentSidebar.includes('<SchoolYearSelector'), 'Student sidebar must include SchoolYearSelector');
  assert.ok(studentLayout.includes('Viewing archived records for'), 'StudentLayout must show historical S.Y. notice');
});

test('Settings School Year modal is editable before activation and Scholarships module is routed', () => {
  const settingsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(settingsCode.includes('function openSyModal(sy = null)'), 'SettingsPage must define openSyModal');
  assert.ok(settingsCode.includes('async function handleSaveSchoolYear(e)'), 'SettingsPage must define handleSaveSchoolYear');
  assert.ok(settingsCode.includes('Edit School Year'), 'SettingsPage must render editable School Year modal header');
  assert.ok(settingsCode.includes('onClick={() => openSyModal(sy)}'), 'School year cards must provide Edit button');

  const appCode = fs.readFileSync(path.join(rootDir, 'src', 'App.jsx'), 'utf8');
  assert.ok(appCode.includes('path="scholarships"') && appCode.includes('ScholarshipsPage'), 'App.jsx must mount /dashboard/scholarships');
  assert.ok(fs.existsSync(path.join(rootDir, 'src', 'pages', 'ScholarshipsPage.jsx')), 'ScholarshipsPage.jsx must exist');
  assert.ok(fs.existsSync(path.join(rootDir, 'src', 'utils', 'assistanceRegistry.js')), 'assistanceRegistry.js must exist');
});

// ==========================================
// TEST SUITE 7: Archive Rules, Graduated S.Y. Search & Subject S.Y. Isolation
// ==========================================

test('Subjects are partitioned per School Year with clean slate on new S.Y. and copy support', () => {
  const catalog = [
    { subject_id: 'subj-1', subject_name: 'English 7', grade_level: 7 },
    { subject_id: 'subj-2', subject_name: 'Mathematics 7', grade_level: 7 },
  ];
  const parsed = parseSubjectRegistry(JSON.stringify({
    bySy: {
      'sy-2025': ['subj-1', 'subj-2'],
      'sy-2026': [],
    },
  }));

  assert.equal(filterSubjectsForSy(catalog, parsed, { id: 'sy-2025' }).length, 2, 'Past S.Y. retains its 2 subjects');
  assert.equal(filterSubjectsForSy(catalog, parsed, { id: 'sy-2026' }).length, 0, 'New clean-slate S.Y. starts empty');
  assert.equal(isSubjectUsedInOtherSy('subj-1', parsed, 'sy-2026'), true, 'Detects subject still used in prior S.Y.');

  const subjectsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SubjectsPage.jsx'), 'utf8');
  assert.ok(subjectsCode.includes('isHistoricalYear'), 'SubjectsPage must lock actions in historical mode');
  assert.ok(subjectsCode.includes('handleCopySubjectsFromPreviousSy'), 'SubjectsPage must allow copying subjects from previous S.Y.');
  assert.ok(subjectsCode.includes('Copy Subjects from Previous S.Y.'), 'SubjectsPage must expose Copy Subjects action');

  const settingsCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(settingsCode.includes('saveSubjectRegistry'), 'Settings S.Y. switch must initialize empty subject slate for new active S.Y.');
});

test('Archived records forbid Delete everywhere, Teachers cannot edit when archived, and Graduated students are searchable by S.Y.', () => {
  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(facCode.includes('!isHistoricalYear && !isArch && ('), 'Faculty row must hide Edit button when archived');
  assert.ok(facCode.includes("!isHistoricalYear && !isArch && statusTab !== 'archived'"), 'Faculty row must hide Delete button in archive');
  assert.ok(facCode.includes('isFacultyArchived(deleteTarget)'), 'Faculty handleDelete must guard against deleting archived records');

  const stuCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'StudentsPage.jsx'), 'utf8');
  assert.ok(stuCode.includes("statusTab !== 'archived' && !isArchivedOrGraduated(s)"), 'Students row must hide Delete button in archive/graduated views');
  assert.ok(stuCode.includes('isArchivedOrGraduated(deleteTarget)'), 'Students handleDelete must forbid deleting archived or graduated records');
  assert.ok(stuCode.includes("statusTab === 'graduated' && !isGraduatedStudent(s)"), 'StudentsPage must isolate Graduated records into their own tab');
  assert.ok(stuCode.includes('!isGraduatedStudent(s) &&'), 'Archived classification must exclude Graduated students');
  assert.ok(stuCode.includes("statusTab !== 'active' && syFilter"), 'Students School Year filter should scope to Graduated, Archived, and All views');
  assert.ok(stuCode.includes('School Year (Graduated / Record)'), 'Students filter bar must let admins search/filter graduated students by School Year');

  const trCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'TranscriptsPage.jsx'), 'utf8');
  assert.ok(trCode.includes('value="graduated"'), 'Transcripts page must include Graduated status filter');
});

test('Auto-generated Student IDs, Faculty IDs, and OR numbers align with active School Year start year', () => {
  assert.equal(getSchoolYearStartYear({ year_label: '2032-2033' }), 2032);
  assert.equal(getSchoolYearStartYear({ year_label: '2025-2026' }), 2025);
  assert.equal(formatStudentId(getSchoolYearStartYear({ year_label: '2032-2033' }), 1), 'STU-2032-0001');
  assert.equal(formatFacultyId(getSchoolYearStartYear({ year_label: '2032-2033' }), 1), 'FAC-2032-001');

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(enrCode.includes('getNextStudentId(supabase, activeSyYear)'), 'EnrollmentPage must pass activeSyYear to getNextStudentId');
  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(facCode.includes('getNextFacultyId(supabase, activeSyYear'), 'FacultyPage must pass activeSyYear to getNextFacultyId');
});

test('Transferee carried-over scholarships prorate fixed grants and require verification workflow', () => {
  const registryCode = fs.readFileSync(path.join(rootDir, 'src', 'utils', 'assistanceRegistry.js'), 'utf8');
  assert.ok(
    registryCode.includes('Carried-Over Grant (Transferee)'),
    'Assistance categories must include Carried-Over Grant (Transferee)'
  );
  assert.ok(
    registryCode.includes('calculateProratedGrantValue'),
    'syncStudentAssistanceToFinance must apply calculateProratedGrantValue for transferee carry-over grants'
  );

  // Fixed annual ₱9,000 ESC grant transferring after 4 months elapsed -> 6/10 remaining = ₱5,400
  const fixedProrated = calculateProratedGrantValue({
    discountType: 'fixed_amount',
    discountValue: 9000,
    monthsElapsed: 4,
    prorateWithTransferee: true,
  });
  assert.equal(fixedProrated.effectiveValue, 5400);
  assert.equal(fixedProrated.remainingMonths, 6);
  assert.equal(fixedProrated.wasProrated, true);

  // Percentage grant stays 50% because calculateStackedDiscount applies it onto already-prorated tuition
  const pctUnchanged = calculateProratedGrantValue({
    discountType: 'percentage',
    discountValue: 50,
    monthsElapsed: 4,
    prorateWithTransferee: true,
  });
  assert.equal(pctUnchanged.effectiveValue, 50);
  assert.equal(pctUnchanged.wasProrated, false);

  // Disabled proration keeps full fixed grant
  const nonProrated = calculateProratedGrantValue({
    discountType: 'fixed_amount',
    discountValue: 9000,
    monthsElapsed: 4,
    prorateWithTransferee: false,
  });
  assert.equal(nonProrated.effectiveValue, 9000);
  assert.equal(nonProrated.wasProrated, false);

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(enrCode.includes('has_prior_scholarship'), 'EnrollmentPage must capture transferee prior-school scholarship flag');
  assert.ok(enrCode.includes('prior_scholarship_status'), 'EnrollmentPage must support Pending vs Approved verification status on intake');

  const schCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'ScholarshipsPage.jsx'), 'utf8');
  assert.ok(schCode.includes('handleVerifyAndApprove'), 'ScholarshipsPage must provide Verify & Approve workflow for pending grants');
  assert.ok(schCode.includes('verifiedFilter'), 'ScholarshipsPage must expose Document Verification filter');
});

test('Search, Section, Role, and Clear Filters controls exist across key portal pages', () => {
  const trCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'TranscriptsPage.jsx'), 'utf8');
  assert.ok(trCode.includes('holdFilter') && trCode.includes('sectionFilter') && trCode.includes('Clear Filters'));

  const stuCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'StudentsPage.jsx'), 'utf8');
  assert.ok(stuCode.includes('sectionFilter') && stuCode.includes('typeFilter') && stuCode.includes('Clear Filters'));

  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(facCode.includes('roleFilter') && facCode.includes('Clear Filters'));

  const subCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SubjectsPage.jsx'), 'utf8');
  assert.ok(subCode.includes('statusFilter') && subCode.includes('Clear Filters'));

  const attCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherAttendancePage.jsx'), 'utf8');
  assert.ok(attCode.includes('statusFilter') && attCode.includes('displayedStudents'));
});

test('Finance Other School Fees supports All/Grade/Section/Student scoping and For-All vs Not-For-All filtering', () => {
  const accounts = [
    { student: { student_record_id: 1 }, gradeLevel: 8, sectionId: 'sec-8a', sectionName: 'Loyalty', inSelectedSy: true },
    { student: { student_record_id: 2 }, gradeLevel: 8, sectionId: 'sec-8b', sectionName: 'Faith', inSelectedSy: true },
    { student: { student_record_id: 3 }, gradeLevel: 9, sectionId: 'sec-9a', sectionName: 'Hope', inSelectedSy: true },
    { student: { student_record_id: 4 }, gradeLevel: 9, sectionId: 'sec-9a', sectionName: 'Hope', inSelectedSy: false },
  ];
  const sections = [
    { id: 'sec-8a', grade_level: 8, section_name: 'Loyalty' },
    { id: 'sec-8b', grade_level: 8, section_name: 'Faith' },
  ];

  assert.equal(resolveTargetFeeAccounts({ accounts, scope: 'all' }).length, 3);
  assert.equal(resolveTargetFeeAccounts({ accounts, scope: 'grade', gradeLevel: 8 }).length, 2);
  assert.equal(resolveTargetFeeAccounts({ accounts, scope: 'section', sectionId: 'sec-8a', sections }).length, 1);
  assert.equal(resolveTargetFeeAccounts({ accounts, scope: 'student', studentId: 3 }).length, 1);

  const charges = [
    { id: 'c1', scope: 'all', school_year_id: 'sy1', student_record_ids: [1, 2, 3], fee_name: 'Books' },
    { id: 'c2', scope: 'grade', target_grade: 8, school_year_id: 'sy1', student_record_ids: [1, 2], fee_name: 'Lab' },
    { id: 'c3', scope: 'student', school_year_id: 'sy2', student_record_ids: [1], fee_name: 'Old ID' },
  ];

  const stu1Charges = getStudentFeeChargesForSy(charges, 1, { id: 'sy1' });
  const stu3Charges = getStudentFeeChargesForSy(charges, 3, { id: 'sy1' });
  assert.equal(stu1Charges.length, 2);
  assert.equal(matchesFeeScopeFilter(stu1Charges, 'for_all'), true);
  assert.equal(matchesFeeScopeFilter(stu1Charges, 'not_for_all'), true);
  assert.equal(matchesFeeScopeFilter(stu3Charges, 'for_all'), true);
  assert.equal(matchesFeeScopeFilter(stu3Charges, 'not_for_all'), false);
  assert.equal(matchesFeeScopeFilter([], 'none'), true);
  assert.equal(formatFeeScopeLabel(charges[0]), 'For All Students');
  assert.equal(formatFeeScopeLabel(charges[1]), 'Grade 8 Only');

  const finCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FinancePage.jsx'), 'utf8');
  assert.ok(finCode.includes('feeScopeFilter') && finCode.includes('handleConfirmReverseFee'));
});

test('Re-Enroll Continuing defaults dynamically to previous S.Y. while supporting older Returnees', () => {
  const syList = [
    { id: 'sy25', year_label: '2025-2026', start_date: '2025-06-01', is_active: false },
    { id: 'sy26', year_label: '2026-2027', start_date: '2026-06-01', is_active: false },
    { id: 'sy27', year_label: '2027-2028', start_date: '2027-06-01', is_active: true },
  ];
  const prev = findPreviousSchoolYear(syList, syList[2]);
  assert.equal(prev?.id, 'sy26', 'Active 2027-2028 must detect 2026-2027 as previous S.Y.');

  const stuRows = [
    { student_record_id: 1, student_id: 'STU-2026-0001', first_name: 'Ana', last_name: 'LastYr', status: 'Archived' },
    { student_record_id: 2, student_id: 'STU-2025-0002', first_name: 'Ben', last_name: 'GapYr', status: 'Archived' },
    { student_record_id: 3, student_id: 'STU-2026-0003', first_name: 'Cara', last_name: 'Dropped', status: 'Transferred Out' },
    { student_record_id: 4, student_id: 'STU-2026-0004', first_name: 'Dan', last_name: 'Grad', status: 'Graduated' },
  ];
  const enrRows = [
    { student_record_id: 1, school_year_id: 'sy26', enrollment_status: 'Enrolled', created_at: '2026-06-05' },
    { student_record_id: 2, school_year_id: 'sy25', enrollment_status: 'Enrolled', created_at: '2025-06-05' },
    { student_record_id: 3, school_year_id: 'sy26', enrollment_status: 'Transferred Out', created_at: '2026-06-05' },
    { student_record_id: 4, school_year_id: 'sy26', enrollment_status: 'Graduated', created_at: '2026-06-05' },
  ];

  const { prevSy, metaMap } = buildStudentReturnMetaMap({
    students: stuRows,
    allEnrollments: enrRows,
    schoolYears: syList,
    currentSy: syList[2],
  });

  assert.equal(metaMap.get(1).isFromPrevSy, true);
  assert.equal(metaMap.get(2).isFromPrevSy, false);
  assert.equal(metaMap.get(2).lastSyLabel, '2025-2026');
  assert.equal(metaMap.get(3).isFromPrevSy, false);
  assert.equal(metaMap.get(3).wasDroppedOrTransferred, true);

  const defaultOnly = filterReturningLookup({
    students: stuRows,
    enrolledInSySet: new Set(),
    metaMap,
    prevSy,
    includeOlderReturnees: false,
    lookupQuery: '',
  });
  assert.equal(defaultOnly.results.length, 1);
  assert.equal(defaultOnly.results[0].student_record_id, 1);
  assert.equal(defaultOnly.hiddenOlderCount, 2);

  const withReturnees = filterReturningLookup({
    students: stuRows,
    enrolledInSySet: new Set(),
    metaMap,
    prevSy,
    includeOlderReturnees: true,
    lookupQuery: '',
  });
  assert.equal(withReturnees.results.length, 3);
  assert.equal(withReturnees.results.some(r => r.student_record_id === 4), false, 'Graduated must remain excluded');

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(enrCode.includes('includeOlderReturnees') && enrCode.includes('Include Older Years / Returnees'));
});

test('Student Portal My Balance route uses shared quarterly math and read-only ledger queries', () => {
  const qs = computeQuarterlyBreakdown(10000, 3000);
  assert.equal(qs.length, 4);
  assert.equal(qs[0].status, 'Paid');
  assert.equal(qs[0].credited, 2500);
  assert.equal(qs[1].status, 'Partial');
  assert.equal(qs[1].credited, 500);
  assert.equal(qs[1].balance, 2000);
  assert.equal(qs[2].status, 'Due');
  assert.equal(qs[3].status, 'Due');

  const oddQs = computeQuarterlyBreakdown(10003, 10003);
  const oddTotal = oddQs.reduce((sum, q) => sum + q.due, 0);
  assert.equal(oddTotal, 10003);
  assert.ok(oddQs.every(q => q.status === 'Paid'));

  assert.equal(isOtherFeePayment({ payment_for: 'Books (1x @ ₱3,500.00)', remarks: '[other_fee]' }), true);
  assert.equal(isOtherFeePayment({ payment_for: 'Tuition Fee', remarks: '2nd installment' }), false);

  const appCode = fs.readFileSync(path.join(rootDir, 'src', 'App.jsx'), 'utf8');
  const sideCode = fs.readFileSync(path.join(rootDir, 'src', 'components', 'StudentSidebar.jsx'), 'utf8');
  const balCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'student', 'StudentBalancePage.jsx'), 'utf8');

  assert.ok(appCode.includes('StudentBalancePage') && appCode.includes('path="balance"'));
  assert.ok(sideCode.includes('/student/balance') && sideCode.includes('My Balance'));
  assert.ok(balCode.includes("from('student_finances')") && balCode.includes("from('payments')"));
  assert.ok(!/\.(insert|update|upsert|delete)\s*\(/.test(balCode), 'StudentBalancePage must be strictly read-only');
});

test('Faculty subject picker scopes selection per grade so other grades of the same subject stay unlocked', () => {
  assert.equal(formatFacultySubjectLabel('Mathematics', 7), 'Mathematics (Gr 7)');
  assert.equal(formatFacultySubjectLabel('Mathematics (Gr 7)', 7), 'Mathematics (Gr 7)');
  assert.equal(formatFacultySubjectLabel('Homeroom', ''), 'Homeroom');

  const gr7Math = { subject_id: 1, subject_name: 'Mathematics', grade_level: 7 };
  const gr8Math = { subject_id: 2, subject_name: 'Mathematics', grade_level: 8 };
  const gr9Math = { subject_id: 3, subject_name: 'Mathematics', grade_level: 9 };

  const selected = ['Mathematics (Gr 7)'];
  assert.equal(isFacultySubjectEntrySelected(selected, gr7Math), true, 'Exact Mathematics (Gr 7) must be marked added');
  assert.equal(isFacultySubjectEntrySelected(selected, gr8Math), false, 'Mathematics (Gr 8) must remain selectable');
  assert.equal(isFacultySubjectEntrySelected(selected, gr9Math), false, 'Mathematics (Gr 9) must remain selectable');
  assert.equal(isFacultySubjectEntrySelected(['Mathematics'], gr7Math), false, 'Legacy plain label must not block grade-specific entry');

  const sorted = sortSubjectsByNameAndGrade([gr9Math, gr7Math, { subject_id: 4, subject_name: 'English', grade_level: 8 }, gr8Math]);
  assert.deepEqual(sorted.map(s => `${s.subject_name}:${s.grade_level}`), ['English:8', 'Mathematics:7', 'Mathematics:8', 'Mathematics:9']);

  const facCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FacultyPage.jsx'), 'utf8');
  assert.ok(facCode.includes('isFacultySubjectEntrySelected') && facCode.includes('formatFacultySubjectLabel'));
});

// ==========================================
// TEST SUITE 8: Centralized DB Client, Cross-Role Fixes & Hardening
// ==========================================

test('Single centralized Supabase client is used by AuthContext and authProvisioning with no duplicate createClient in pages', () => {
  const clientPath = path.join(rootDir, 'src', 'lib', 'supabaseClient.js');
  assert.ok(fs.existsSync(clientPath), 'src/lib/supabaseClient.js must exist');
  const clientCode = fs.readFileSync(clientPath, 'utf8');
  assert.ok(clientCode.includes('isSupabaseConfigured'), 'supabaseClient must export isSupabaseConfigured');
  assert.ok(clientCode.includes('createEphemeralSupabaseClient'), 'supabaseClient must export createEphemeralSupabaseClient');
  assert.ok(clientCode.includes('logDbError'), 'supabaseClient must export logDbError');

  const authCode = fs.readFileSync(path.join(rootDir, 'src', 'contexts', 'AuthContext.jsx'), 'utf8');
  assert.ok(!authCode.includes("from '@supabase/supabase-js'"), 'AuthContext must not call createClient directly');
  assert.ok(authCode.includes("from '../lib/supabaseClient'"), 'AuthContext must import centralized supabaseClient');
  assert.ok(authCode.includes('!isSupabaseConfigured'), 'AuthContext must guard missing Supabase config cleanly');

  const provCode = fs.readFileSync(path.join(rootDir, 'src', 'utils', 'authProvisioning.js'), 'utf8');
  assert.ok(!provCode.includes("from '@supabase/supabase-js'"), 'authProvisioning must not duplicate createClient');
  assert.ok(provCode.includes('createEphemeralSupabaseClient'), 'authProvisioning must delegate to centralized client');

  assert.ok(fs.existsSync(path.join(rootDir, '.env.example')), '.env.example must exist');
});

test('TeacherGradesPage calls fetchScopedStudents with object options and fails closed on lock query errors', () => {
  const tgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'), 'utf8');
  assert.ok(
    !tgCode.includes('fetchScopedStudents(supabase,'),
    'TeacherGradesPage must not call fetchScopedStudents with positional supabase argument'
  );
  assert.ok(
    tgCode.includes('fetchScopedStudents({') && tgCode.includes('assignmentScope: scope'),
    'TeacherGradesPage must pass assignmentScope inside options object to fetchScopedStudents'
  );
  assert.ok(
    tgCode.includes('setGradingLocked(qErr ? true'),
    'TeacherGradesPage must fail closed when quarter lock lookup errors'
  );
});

test('EnrollmentPage preserves UUID strings for school_year_id and scholarship_id on transferee carried-over grants', () => {
  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(!enrCode.includes('syId ? Number(syId)'), 'EnrollmentPage must not cast UUID school_year_id with Number()');
  assert.ok(!enrCode.includes('Number(schObj.id)'), 'EnrollmentPage must not cast UUID scholarship_id with Number()');
  assert.ok(enrCode.includes('school_year_id: syId || null'), 'EnrollmentPage must store UUID school_year_id as string');
  assert.ok(enrCode.includes('school_year: syLabel'), 'EnrollmentPage must store school_year label for ScholarshipsPage filter');
});

test('CreateLoginModal links auth user_id back to students/faculty, and TeacherSidebar avoids admin fallback label', () => {
  const modalCode = fs.readFileSync(path.join(rootDir, 'src', 'components', 'CreateLoginModal.jsx'), 'utf8');
  assert.ok(modalCode.includes('update({ user_id: res.user.id })'), 'CreateLoginModal must anchor auth user_id onto students/faculty');

  const tsCode = fs.readFileSync(path.join(rootDir, 'src', 'components', 'TeacherSidebar.jsx'), 'utf8');
  assert.ok(!tsCode.includes('System Administrator'), 'TeacherSidebar must not fall back to System Administrator');
});

test('Student Grades & Transcript guard unenrolled historical S.Y. against false Financial Hold, and StudentBalance uses scoped RPC', () => {
  const sgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'student', 'StudentGradesPage.jsx'), 'utf8');
  const stCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'student', 'StudentTranscriptPage.jsx'), 'utf8');
  const sbCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'student', 'StudentBalancePage.jsx'), 'utf8');
  const sfCode = fs.readFileSync(path.join(rootDir, 'src', 'utils', 'schoolFeesRegistry.js'), 'utf8');

  assert.ok(sgCode.includes('const hasRecordInSy = Boolean('), 'StudentGradesPage must guard unenrolled historical S.Y.');
  assert.ok(stCode.includes('const hasRecordInSy = Boolean('), 'StudentTranscriptPage must guard unenrolled historical S.Y.');
  assert.ok(sbCode.includes('fetchStudentOwnAdditionalFees'), 'StudentBalancePage must use student-scoped additional fees loader');
  assert.ok(sfCode.includes("rpc('get_my_additional_fees')"), 'schoolFeesRegistry must call get_my_additional_fees RPC');
});

test('SettingsPage aborts S.Y. bulk archiving on read error and hides all 4 internal JSON registries from Policies UI', () => {
  const setCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(setCode.includes('if (readFailures.length > 0)'), 'handleSetActiveSY must abort bulk archiving when any DB read fails');
  assert.ok(setCode.includes('Student Financial Assistance Registry'), 'SettingsPage must hide Financial Assistance Registry row');
  assert.ok(setCode.includes('Student Additional Fees Registry'), 'SettingsPage must hide Additional Fees Registry row');
  assert.ok(setCode.includes('School Year Subject Assignments'), 'SettingsPage must hide Subject SY Registry row');
});

// ==========================================
// TEST SUITE 9: Doc vs. Code Conflict Resolutions & Role Mapping
// ==========================================

test('Centralized role mapping reconciles Doc portal names, DB tables, routes, and blocked statuses', () => {
  assert.equal(ROLE_HOME[PORTAL_ROLES.ADMIN], '/dashboard');
  assert.equal(ROLE_HOME[PORTAL_ROLES.TEACHER], '/teacher');
  assert.equal(ROLE_HOME[PORTAL_ROLES.STUDENT], '/student');
  assert.equal(getRoleDocLabel(PORTAL_ROLES.ADMIN), 'Admin / Registrar / Finance');
  assert.equal(getRoleDocLabel(PORTAL_ROLES.TEACHER), 'Teacher / Adviser');
  assert.equal(getRoleDocLabel(PORTAL_ROLES.STUDENT), 'Student');
  assert.equal(PORTAL_ROLE_MAP[PORTAL_ROLES.ADMIN].dbTable, 'admins');
  assert.equal(PORTAL_ROLE_MAP[PORTAL_ROLES.TEACHER].dbTable, 'faculty');
  assert.equal(PORTAL_ROLE_MAP[PORTAL_ROLES.STUDENT].dbTable, 'students');
  assert.equal(getAdminDisplayRole({ account_type: 'Registrar' }), 'Registrar');
  assert.equal(getAdminDisplayRole({}), 'Admin / Registrar / Finance');
  assert.ok(BLOCKED_STUDENT_STATUSES.includes('archived') && BLOCKED_STUDENT_STATUSES.includes('dropped'));
  assert.ok(BLOCKED_FACULTY_STATUSES.includes('archived') && BLOCKED_FACULTY_STATUSES.includes('resigned'));

  const setCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'SettingsPage.jsx'), 'utf8');
  assert.ok(!setCode.includes('System Role: </span>Super Administrator'), 'SettingsPage must not hardcode Super Administrator');
  assert.ok(setCode.includes('getAdminDisplayRole(profile)'), 'SettingsPage must render role via getAdminDisplayRole');
});

test('Grade Access Rules (5 cases): taught (view+edit), advisory (view-only), other section (hidden), unrelated teacher (hidden), coverage auth (edit)', () => {
  // Teacher 1 is Class Adviser of Grade 6-Araneta and teaches Mathematics in Grade 6-Araneta
  const teacher1 = {
    faculty_record_id: 10,
    faculty_id: 'FAC-2026-010',
    role: 'Both',
    position: 'Subject Teacher',
    coverage_authorized: false,
  };
  // Teacher 2 teaches Grade 7-Diamond Science only (unrelated to Grade 6-Araneta)
  const unrelatedTeacher = {
    faculty_record_id: 20,
    faculty_id: 'FAC-2026-020',
    role: 'Teacher',
    position: 'Subject Teacher',
    coverage_authorized: false,
  };
  // Teacher 3 has active Coverage Authorization
  const coverageTeacher = {
    faculty_record_id: 30,
    faculty_id: 'FAC-2026-030',
    role: 'Teacher',
    position: 'Subject Teacher',
    coverage_authorized: true,
  };

  const sections = [
    { id: 'sec-6a', grade_level: 6, section_name: 'Araneta', adviser_id: 10 },
    { id: 'sec-6b', grade_level: 6, section_name: 'Bonifacio', adviser_id: 99 },
    { id: 'sec-7d', grade_level: 7, section_name: 'Diamond', adviser_id: 20 },
  ];
  const teacher1Schedules = [{ grade_level: 6, section_name: 'Araneta', subject: 'Mathematics' }];
  const unrelatedSchedules = [{ grade_level: 7, section_name: 'Diamond', subject: 'Science' }];

  const studentAraneta = { student_record_id: 101, grade_level: 6, section_name: 'Araneta' };
  const studentAraneta2 = { student_record_id: 102, grade_level: 6, section_name: 'Araneta' };
  const studentBonifacio = { student_record_id: 103, grade_level: 6, section_name: 'Bonifacio' };

  // Case 1: Taught subject in assigned section -> VIEW + EDIT allowed
  assert.equal(
    getTeacherGradeAccess({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Mathematics' }),
    'edit'
  );
  assert.equal(
    canTeacherViewGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Mathematics' }),
    true
  );
  assert.equal(
    canTeacherEditGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Mathematics' }),
    true
  );

  // Case 2: Other subject in advisory section -> VIEW allowed, EDIT blocked
  assert.equal(
    getTeacherGradeAccess({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Science' }),
    'view_advisory'
  );
  assert.equal(
    canTeacherViewGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Science' }),
    true
  );
  assert.equal(
    canTeacherEditGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, subject: 'Science' }),
    false
  );
  assert.equal(
    canTeacherEditStudent({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, requireSubject: 'Science' }),
    false
  );
  // Attendance (non-grade) for advisory section still allowed
  assert.equal(
    canTeacherEditStudent({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentAraneta, requireSubject: null }),
    true
  );

  // Case 3: Other section (Grade 6-Bonifacio) -> HIDDEN (no view, no edit)
  assert.equal(
    getTeacherGradeAccess({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentBonifacio, subject: 'Mathematics' }),
    'hidden'
  );
  assert.equal(
    canTeacherViewGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentBonifacio, subject: 'Mathematics' }),
    false
  );
  assert.equal(
    canTeacherEditGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentBonifacio, subject: 'Mathematics' }),
    false
  );
  assert.equal(
    canTeacherViewGrade({ profile: teacher1, teacherSchedules: teacher1Schedules, sectionsList: sections, student: studentBonifacio, subject: null }),
    false
  );

  // Case 4: Unrelated teacher (Teacher 2 viewing Grade 6-Araneta) -> HIDDEN (no view, no edit)
  assert.equal(
    getTeacherGradeAccess({ profile: unrelatedTeacher, teacherSchedules: unrelatedSchedules, sectionsList: sections, student: studentAraneta, subject: 'Mathematics' }),
    'hidden'
  );
  assert.equal(
    canTeacherViewGrade({ profile: unrelatedTeacher, teacherSchedules: unrelatedSchedules, sectionsList: sections, student: studentAraneta, subject: 'Science' }),
    false
  );
  assert.equal(
    canTeacherEditGrade({ profile: unrelatedTeacher, teacherSchedules: unrelatedSchedules, sectionsList: sections, student: studentAraneta, subject: 'Mathematics' }),
    false
  );

  // Case 5: Active Coverage Authorization -> VIEW + EDIT allowed across sections/subjects
  assert.equal(
    getTeacherGradeAccess({ profile: coverageTeacher, teacherSchedules: [], sectionsList: sections, student: studentBonifacio, subject: 'Science' }),
    'edit'
  );
  assert.equal(
    canTeacherViewGrade({ profile: coverageTeacher, teacherSchedules: [], sectionsList: sections, student: studentBonifacio, subject: 'Science' }),
    true
  );
  assert.equal(
    canTeacherEditGrade({ profile: coverageTeacher, teacherSchedules: [], sectionsList: sections, student: studentBonifacio, subject: 'Science' }),
    true
  );

  // Advisory completeness indicator check
  const completeness = computeSectionSubjectCompleteness({
    students: [studentAraneta, studentAraneta2],
    summaryMap: {
      101: [{ subject: 'Mathematics', quarter_grade: 90 }, { subject: 'Science', quarter_grade: 88 }],
      102: [{ subject: 'Mathematics', quarter_grade: 85 }],
    },
    subjects: ['Mathematics', 'Science', 'English'],
    profile: teacher1,
    teacherSchedules: teacher1Schedules,
    sectionsList: sections,
  });
  const bySubj = new Map(completeness.map(c => [c.subject, c]));
  assert.equal(bySubj.get('Mathematics').isComplete, true);
  assert.equal(bySubj.get('Mathematics').canEdit, true);
  assert.equal(bySubj.get('Science').isComplete, false);
  assert.equal(bySubj.get('Science').gradedCount, 1);
  assert.equal(bySubj.get('Science').canEdit, false);
  assert.equal(bySubj.get('English').status, 'missing');

  // UI enforcement check in TeacherGradesPage
  const tgCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'teacher', 'TeacherGradesPage.jsx'), 'utf8');
  assert.ok(tgCode.includes('View only (advisory)'), 'TeacherGradesPage must show View only (advisory) label');
  assert.ok(tgCode.includes('Advisory Grade Completeness'), 'TeacherGradesPage must render Advisory Grade Completeness indicator');
  assert.ok(tgCode.includes('{isAuthorizedToGrade && ('), 'TeacherGradesPage must hide Save Grades button when view-only');
});

test('Conflict #4 & #6: FinancePage flags/filters Financial Hold and printed receipts/slips use dynamic school_settings', () => {
  const finCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'FinancePage.jsx'), 'utf8');
  assert.ok(finCode.includes('evaluateFinancialHold'), 'FinancePage must compute Financial Hold using evaluateFinancialHold');
  assert.ok(finCode.includes('On Financial Hold'), 'FinancePage must display and filter On Financial Hold status');
  assert.ok(!finCode.includes('San Pedro, Laguna'), 'FinancePage must not hardcode San Pedro, Laguna on receipts');
  assert.ok(!finCode.includes('A.B SIMPSONS ALLIANCE SCHOOL'), 'FinancePage must not hardcode misspelled school name');
  assert.ok(finCode.includes("from('school_settings')"), 'FinancePage must load school_settings dynamically');

  const enrCode = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'EnrollmentPage.jsx'), 'utf8');
  assert.ok(enrCode.includes("from('school_settings')"), 'EnrollmentPage must load school_settings dynamically');
  assert.ok(!enrCode.includes('A.B SIMPSON ALLIANCE SCHOOL, INC'), 'EnrollmentPage must not hardcode school header');
});

await runTeacherFilteringTests({ testAsync, rootDir });
await runTeacherWriteIntegrityTests({ testAsync, rootDir });

console.log('----------------------------------------------------');
console.log(`TOTAL TESTS: ${totalTests}`);
console.log(`PASSED: ${passedTests}`);
console.log(`FAILED: ${failedTests}`);
console.log('----------------------------------------------------');

if (failedTests > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
