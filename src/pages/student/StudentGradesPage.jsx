import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { logDbError } from '../../lib/supabaseClient';
import { buildStudentSubjectList, subjectsMatch } from '../../utils/curriculum';
import { getBaseFees, fetchFeeMatrix } from '../../utils/feeMatrix';
import { calculateProratedTuition, evaluateFinancialHold } from '../../utils/financeRules';
import { fetchStudentSySnapshot } from '../../utils/teacherRoster';
import { fetchSubjectRegistry, filterSubjectsForSy } from '../../utils/subjectSyRegistry';

function IcoGrades() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  );
}

const DEFAULT_QUARTERS = ['1Q', '2Q', '3Q', '4Q'];
const DEFAULT_Q_LABELS = { '1Q': '1st Quarter', '2Q': '2nd Quarter', '3Q': '3rd Quarter', '4Q': '4th Quarter' };

export default function StudentGradesPage() {
  const { supabase, profile, activePolicy, selectedSchoolYear, activeSchoolYear, activeQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const passingMark = activePolicy?.passing_grade != null ? Number(activePolicy.passing_grade) : 75;
  const [grades, setGrades]         = useState([]);
  const [dbSubjects, setDbSubjects] = useState([]);
  const [strandCode, setStrandCode] = useState(null);
  const [sySnapshot, setSySnapshot] = useState(null);
  const [financialHold, setFinancialHold] = useState({ isOverdue: false, overdueAmount: 0, balance: 0 });
  const [loading, setLoading]       = useState(false);
  const [quarter, setQuarter]       = useState('1Q');
  const [quarterList, setQuarterList] = useState(DEFAULT_QUARTERS);
  const [quarterLabels, setQuarterLabels] = useState(DEFAULT_Q_LABELS);

  useEffect(() => {
    if (!profile?.student_record_id) return;
    let ignore = false;
    async function fetch() {
      setLoading(true);
      try {
        let gQuery = supabase
          .from('grades')
          .select('*')
          .eq('student_record_id', profile.student_record_id);

        if (currentSy?.id) {
          gQuery = gQuery.or(`school_year_id.eq.${currentSy.id},school_year.eq.${currentSy.year_label}`);
        } else if (currentSy?.year_label) {
          gQuery = gQuery.eq('school_year', currentSy.year_label);
        }

        const [
          { data: gData, error: gErr },
          { data: sData, error: sErr },
          snap,
          { data: finRows, error: finErr },
          { data: schList, error: schErr },
          feesData,
        ] = await Promise.all([
          gQuery,
          supabase
            .from('subjects')
            .select('subject_id, subject_name, grade_level, strand_id, status')
            .eq('status', 'Active'),
          fetchStudentSySnapshot(supabase, profile, currentSy, { isHistoricalYear }),
          supabase
            .from('student_finances')
            .select('*')
            .eq('student_record_id', profile.student_record_id),
          supabase.from('scholarships').select('*'),
          fetchFeeMatrix(supabase),
        ]);

        if (gErr) logDbError('StudentGradesPage.grades', gErr);
        if (sErr) logDbError('StudentGradesPage.subjects', sErr);
        if (finErr) logDbError('StudentGradesPage.student_finances', finErr);
        if (schErr) logDbError('StudentGradesPage.scholarships', schErr);

        if (ignore) return;
        const subReg = await fetchSubjectRegistry(supabase, sData ?? []);
        const syDbSubjects = filterSubjectsForSy(sData ?? [], subReg, currentSy);

        // Evaluate financial hold for overdue balance (strictly match current S.Y., falling back only to unscoped legacy rows)
        const finRow =
          (finRows ?? []).find(
            f => (currentSy?.id && f.school_year_id && String(f.school_year_id) === String(currentSy.id)) || (currentSy?.year_label && f.school_year === currentSy.year_label)
          ) ||
          (!isHistoricalYear ? (finRows ?? []).find(f => !f.school_year_id && !f.school_year) : null) ||
          null;
        const priSchId = finRow ? finRow.scholarship_id : snap.scholarshipId;
        const secSchId = finRow ? finRow.secondary_scholarship_id : snap.secondaryScholarshipId;
        const priSch = (schList ?? []).find(s => String(s.id) === String(priSchId)) || null;
        const secSch = (schList ?? []).find(s => String(s.id) === String(secSchId)) || null;

        const hasRecordInSy = Boolean(snap?.enrolled || finRow || (gData && gData.length > 0));
        const effectiveGrade = snap.gradeLevel ?? (gData?.[0]?.grade_level ?? null);
        if (!hasRecordInSy) {
          setFinancialHold({
            isOverdue: false,
            overdueAmount: 0,
            expectedCumulativeDue: 0,
            balance: 0,
            netAssessment: 0,
            amountPaid: 0,
          });
        } else {
          let effectiveFees = getBaseFees(effectiveGrade, feesData);
          let effectiveFinRow = finRow;
          if (!finRow && !isHistoricalYear && profile.student_type === 'Transferee' && Number(profile.months_elapsed) > 0) {
            const prorated = calculateProratedTuition(effectiveFees.tuition, profile.months_elapsed);
            effectiveFees = { ...effectiveFees, tuition: prorated.proratedTuition };
            effectiveFinRow = { months_elapsed: prorated.monthsElapsed, prorated_months: prorated.remainingMonths };
          }

          const hold = evaluateFinancialHold({
            financeRow: effectiveFinRow,
            baseFees: effectiveFees,
            primaryScholarship: priSch,
            secondaryScholarship: secSch,
            activeQuarterNumber: activeQuarter?.quarter_number || 1,
            schoolYear: currentSy,
          });
          setFinancialHold(hold);
        }

        if (currentSy?.id) {
          const { data: qData, error: qErr } = await supabase
            .from('quarters')
            .select('*')
            .eq('school_year_id', currentSy.id)
            .order('quarter_number', { ascending: true });
          if (qErr) logDbError('StudentGradesPage.quarters', qErr);

          if (!ignore && qData && qData.length > 0) {
            const keys = qData.map(q => `${q.quarter_number}Q`);
            const labels = {};
            qData.forEach(q => {
              labels[`${q.quarter_number}Q`] = q.quarter_name + (q.semester_name ? ` (${q.semester_name})` : '');
            });
            setQuarterList(keys);
            setQuarterLabels(labels);
            setQuarter(q => (keys.includes(q) ? q : keys[0]));
          }
        }

        if (!ignore) {
          setSySnapshot(snap);
          setGrades(gData ?? []);
          setDbSubjects(syDbSubjects);
          setStrandCode(snap.strandCode ?? null);
        }
      } catch (err) {
        console.error('Error fetching grades and subjects:', err);
      } finally {
        if (!ignore) setLoading(false);
      }
    }
    fetch();
    return () => { ignore = true; };
  }, [supabase, profile, currentSy, activeQuarter, isHistoricalYear]);

  // Derive complete subject list strictly ordered by DepEd curriculum
  const effectiveGrade = sySnapshot?.gradeLevel ?? (isHistoricalYear ? (grades[0]?.grade_level ?? null) : profile?.grade_level);
  const studentGrade = effectiveGrade ? Number(effectiveGrade) : null;
  const subjects = buildStudentSubjectList({
    gradeLevel: studentGrade,
    strandCode: strandCode || (!isHistoricalYear ? profile?.strand_code : null),
    strandId: sySnapshot?.strandId || (!isHistoricalYear ? profile?.current_strand_id : null) || null,
    dbSubjects,
    grades,
  });

  // Group by subject across all quarters for summary
  const summary = subjects.map(subj => {
    const row = { subject: subj };
    quarterList.forEach(q => {
      const g = grades.find(x => (x.subject === subj || subjectsMatch(x.subject, subj)) && x.quarter === q);
      row[q] = g?.quarter_grade ?? null;
    });
    const vals = quarterList.map(q => row[q]).filter(v => v != null && String(v).trim() !== '' && !isNaN(v));
    row.avg = vals.length ? (vals.reduce((a, b) => a + Number(b), 0) / vals.length).toFixed(2) : null;
    return row;
  });

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });

  return (
    <>
      <div className="top-header">
        <h1><IcoGrades /> My Grades</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {financialHold.isOverdue ? (
          <div className="card" style={{ border: '2px solid #dc2626', background: '#fef2f2' }}>
            <div className="card-header" style={{ borderBottomColor: '#fecaca' }}>
              <h2 className="card-title" style={{ color: '#991b1b' }}>Grade Viewing &amp; Report Card Restricted — Financial Hold</h2>
            </div>
            <div style={{ fontSize: '14px', color: '#7f1d1d', lineHeight: '1.6' }}>
              <p style={{ marginTop: 0 }}>
                Your grade report card and academic standings are temporarily <strong>on hold</strong> due to an overdue tuition/fee balance for the active grading period ({activeQuarter?.quarter_name || 'Current Quarter'}).
              </p>
              <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', margin: '14px 0', padding: '12px 16px', background: '#fff', border: '1px solid #fecaca', borderRadius: '8px' }}>
                <div>
                  <div style={{ fontSize: '12px', color: '#666' }}>Overdue Installment Due</div>
                  <div style={{ fontSize: '20px', fontWeight: '700', color: '#dc2626' }}>₱{Number(financialHold.overdueAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', color: '#666' }}>Total Remaining Balance</div>
                  <div style={{ fontSize: '20px', fontWeight: '700', color: '#991b1b' }}>₱{Number(financialHold.balance).toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
                </div>
              </div>
              <p style={{ marginBottom: 0, fontSize: '13px' }}>
                Please settle your overdue account at the ABSAS Finance / Cashier&apos;s Office to immediately unlock grade viewing and report card printing.
              </p>
            </div>
          </div>
        ) : (
          <>
        {/* Quarter selector */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title"><IcoGrades /> Grade Report</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
              Print Report Card
            </button>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {quarterList.map(q => (
              <button
                key={q}
                className={`btn ${quarter === q ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setQuarter(q)}
              >
                {quarterLabels[q] || q}
              </button>
            ))}
          </div>
        </div>

        {/* Quarter grades */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{quarterLabels[quarter] || quarter} Grades</h2>
          </div>
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th style={{ textAlign: 'center', width: '180px' }}>Quarter Grade</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={2} className="empty-message">Loading...</td></tr>
                ) : subjects.length === 0 ? (
                  <tr><td colSpan={2} className="empty-message">No subjects found.</td></tr>
                ) : subjects.map(subj => {
                  const g = grades.find(x => (x.subject === subj || subjectsMatch(x.subject, subj)) && x.quarter === quarter);
                  const qg = g?.quarter_grade != null ? parseFloat(g.quarter_grade) : null;
                  const hasGrade = qg != null && !isNaN(qg);
                  const pass = hasGrade && qg >= passingMark;
                  return (
                    <tr key={subj}>
                      <td style={{ fontWeight: '600' }}>{subj}</td>
                      <td style={{ textAlign: 'center' }}>
                        {hasGrade ? (
                          <span style={{
                            fontWeight: '700',
                            fontSize: '15px',
                            color: pass ? '#137333' : '#dc3545',
                            background: pass ? '#e6f4ea' : '#fce8e6',
                            padding: '4px 12px',
                            borderRadius: '12px'
                          }}>
                            {g.quarter_grade}
                          </span>
                        ) : (
                          <span style={{ color: '#aaa', fontSize: '15px' }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Summary across all quarters */}
        {summary.length > 0 && (
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Grade Summary (All Quarters)</h2>
            </div>
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    {quarterList.map(q => <th key={q}>{quarterLabels[q] || q}</th>)}
                    <th>General Average</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map(row => (
                    <tr key={row.subject}>
                      <td style={{ fontWeight: '600' }}>{row.subject}</td>
                      {quarterList.map(q => (
                        <td key={q} style={{ textAlign: 'center' }}>
                          {row[q] != null ? (
                            <span style={{
                              fontWeight: '600',
                              color: Number(row[q]) >= passingMark ? '#137333' : '#dc3545',
                            }}>
                              {row[q]}
                            </span>
                          ) : (
                            <span style={{ color: '#aaa' }}>—</span>
                          )}
                        </td>
                      ))}
                      <td style={{ textAlign: 'center', fontWeight: '700' }}>
                        {row.avg != null ? (
                          <span style={{
                            color: Number(row.avg) >= passingMark ? '#137333' : '#dc3545',
                            background: Number(row.avg) >= passingMark ? '#e6f4ea' : '#fce8e6',
                            padding: '2px 8px',
                            borderRadius: '8px',
                          }}>
                            {row.avg}
                          </span>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    </>
  );
}
