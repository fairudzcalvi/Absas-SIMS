import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { logDbError } from '../../lib/supabaseClient';
import { buildStudentSubjectList, subjectsMatch } from '../../utils/curriculum';
import { getBaseFees, fetchFeeMatrix } from '../../utils/feeMatrix';
import { calculateProratedTuition, evaluateFinancialHold } from '../../utils/financeRules';
import { fetchStudentSySnapshot } from '../../utils/teacherRoster';
import { fetchSubjectRegistry, filterSubjectsForSy } from '../../utils/subjectSyRegistry';

function IcoTranscript() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
      <polyline points="10 9 9 9 8 9"/>
    </svg>
  );
}

const DEFAULT_QUARTERS = ['1Q', '2Q', '3Q', '4Q'];
const DEFAULT_Q_LABELS = { '1Q': '1st Qtr', '2Q': '2nd Qtr', '3Q': '3rd Qtr', '4Q': '4th Qtr' };

export default function StudentTranscriptPage() {
  const { supabase, profile, activePolicy, selectedSchoolYear, activeSchoolYear, activeQuarter, isHistoricalYear } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;
  const passingMark = activePolicy?.passing_grade != null ? Number(activePolicy.passing_grade) : 75;
  const [grades, setGrades]         = useState([]);
  const [dbSubjects, setDbSubjects] = useState([]);
  const [strandCode, setStrandCode] = useState(null);
  const [sySnapshot, setSySnapshot] = useState(null);
  const [transcript, setTranscript] = useState(null);
  const [quarterList, setQuarterList] = useState(DEFAULT_QUARTERS);
  const [quarterLabels, setQuarterLabels] = useState(DEFAULT_Q_LABELS);
  const [financialHold, setFinancialHold] = useState({ isOverdue: false, overdueAmount: 0, balance: 0 });
  const [loading, setLoading]       = useState(false);

  const s = profile ?? {};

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

        let trQuery = supabase
          .from('transcripts')
          .select('*')
          .eq('student_record_id', profile.student_record_id)
          .order('created_at', { ascending: false })
          .limit(1);
        if (currentSy?.year_label) {
          trQuery = trQuery.eq('school_year', currentSy.year_label);
        }

        const [
          { data: g, error: gErr },
          { data: t, error: tErr },
          { data: subjs, error: subjsErr },
          snap,
          { data: finRows, error: finErr },
          { data: schList, error: schErr },
          feesData,
        ] = await Promise.all([
          gQuery,
          trQuery.maybeSingle(),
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

        if (gErr) logDbError('StudentTranscriptPage.grades', gErr);
        if (tErr) logDbError('StudentTranscriptPage.transcripts', tErr);
        if (subjsErr) logDbError('StudentTranscriptPage.subjects', subjsErr);
        if (finErr) logDbError('StudentTranscriptPage.student_finances', finErr);
        if (schErr) logDbError('StudentTranscriptPage.scholarships', schErr);

        if (ignore) return;
        const subReg = await fetchSubjectRegistry(supabase, subjs ?? []);
        const syDbSubjects = filterSubjectsForSy(subjs ?? [], subReg, currentSy);

        if (currentSy?.id) {
          const { data: qData, error: qErr } = await supabase
            .from('quarters')
            .select('*')
            .eq('school_year_id', currentSy.id)
            .order('quarter_number', { ascending: true });
          if (qErr) logDbError('StudentTranscriptPage.quarters', qErr);
          if (!ignore && qData && qData.length > 0) {
            const keys = qData.map(q => `${q.quarter_number}Q`);
            const labels = {};
            qData.forEach(q => {
              labels[`${q.quarter_number}Q`] = q.quarter_name;
            });
            setQuarterList(keys);
            setQuarterLabels(labels);
          }
        }

        const finRow =
          (finRows ?? []).find(
            f => (currentSy?.id && f.school_year_id && String(f.school_year_id) === String(currentSy.id)) || (currentSy?.year_label && f.school_year === currentSy.year_label)
          ) ||
          (!isHistoricalYear ? (finRows ?? []).find(f => !f.school_year_id && !f.school_year) : null) ||
          null;
        const priSchId = finRow ? finRow.scholarship_id : snap.scholarshipId;
        const secSchId = finRow ? finRow.secondary_scholarship_id : snap.secondaryScholarshipId;
        const priSch = (schList ?? []).find(sc => String(sc.id) === String(priSchId)) || null;
        const secSch = (schList ?? []).find(sc => String(sc.id) === String(secSchId)) || null;

        const hasRecordInSy = Boolean(snap?.enrolled || finRow || (g && g.length > 0) || t);
        const effectiveGrade = snap.gradeLevel ?? (g?.[0]?.grade_level ?? null);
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

          setFinancialHold(evaluateFinancialHold({
            financeRow: effectiveFinRow,
            baseFees: effectiveFees,
            primaryScholarship: priSch,
            secondaryScholarship: secSch,
            activeQuarterNumber: activeQuarter?.quarter_number || 1,
            schoolYear: currentSy,
          }));
        }

        if (!ignore) {
          setSySnapshot(snap);
          setGrades(g ?? []);
          setTranscript(t);
          setDbSubjects(syDbSubjects);
          setStrandCode(snap.strandCode ?? null);
        }
      } catch (err) {
        console.error('Error fetching transcript details:', err);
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

  const rows = subjects.map(subj => {
    const row = { subject: subj };
    quarterList.forEach(q => {
      const g = grades.find(x => (x.subject === subj || subjectsMatch(x.subject, subj)) && x.quarter === q);
      row[q] = g?.quarter_grade ?? null;
    });
    const vals = quarterList.map(q => row[q]).filter(v => v != null && String(v).trim() !== '' && !isNaN(Number(v)));
    row.avg = vals.length ? (vals.reduce((a, b) => a + Number(b), 0) / vals.length).toFixed(2) : null;
    return row;
  });

  const overallAvg = rows.filter(r => r.avg).length
    ? (rows.filter(r => r.avg).reduce((a, r) => a + Number(r.avg), 0) / rows.filter(r => r.avg).length).toFixed(2)
    : null;

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });

  return (
    <>
      <div className="top-header">
        <h1><IcoTranscript /> Transcript</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {/* Student info */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title"><IcoTranscript /> Academic Transcript</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {transcript?.generated_date && !financialHold.isOverdue && (
                <span className="badge badge-success">
                  Generated: {new Date(String(transcript.generated_date).includes('T') ? transcript.generated_date : `${transcript.generated_date}T00:00:00`).toLocaleDateString()}
                </span>
              )}
              {!financialHold.isOverdue && !loading && rows.length > 0 && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
                  Print Transcript
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 32px', fontSize: '14px', marginBottom: '20px', backgroundColor: '#f9f9f9', padding: '16px', borderRadius: '8px' }}>
            {[
              ['Student Name', `${s.first_name ?? ''} ${s.last_name ?? ''}`],
              ['DepEd LRN',    s.lrn_id || s.student_id || '—'],
              ['Grade Level',  studentGrade ? `Grade ${studentGrade}` : '—'],
              ['Section',      sySnapshot?.sectionName || (!isHistoricalYear ? s.section_name : '')],
              ['School Year',  currentSy?.year_label ?? transcript?.school_year ?? '2026-2027'],
            ].map(([label, val]) => (
              <div key={label}>
                <span style={{ color: '#8B0000', fontWeight: '600' }}>{label}: </span>
                <span>{val ?? '—'}</span>
              </div>
            ))}
          </div>

          {loading ? (
            <p className="empty-message">Loading grades...</p>
          ) : financialHold.isOverdue ? (
            <div style={{ background: '#fef2f2', border: '2px solid #dc2626', borderRadius: '8px', padding: '18px', color: '#7f1d1d', lineHeight: '1.6' }}>
              <h4 style={{ margin: '0 0 8px 0', color: '#991b1b' }}>Transcript Access &amp; Printing Held — Overdue Balance</h4>
              <p style={{ margin: '0 0 10px 0', fontSize: '14px' }}>
                Your official and unofficial transcript grade breakdown is temporarily withheld due to an overdue account balance.
              </p>
              <div style={{ fontSize: '14px', fontWeight: '600' }}>
                Overdue Amount Due: ₱{Number(financialHold.overdueAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })} • Total Balance: ₱{Number(financialHold.balance).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
              <p style={{ margin: '10px 0 0 0', fontSize: '13px' }}>
                Please settle your overdue balance at the Accounting / Cashier&apos;s Office to view and print your transcript.
              </p>
            </div>
          ) : rows.length === 0 ? (
            <p className="empty-message">No grade records found.</p>
          ) : (
            <>
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      {quarterList.map(q => <th key={q}>{quarterLabels[q] || q}</th>)}
                      <th style={{ color: '#8B0000' }}>Final Average</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(row => {
                      const avg = parseFloat(row.avg);
                      const pass = !isNaN(avg) && avg >= passingMark;
                      return (
                        <tr key={row.subject}>
                          <td style={{ fontWeight: '600' }}>{row.subject}</td>
                          {quarterList.map(q => <td key={q}>{row[q] ?? '—'}</td>)}
                          <td>
                            <span style={{ fontWeight: '700', color: isNaN(avg) ? '#888' : pass ? '#28a745' : '#dc3545' }}>
                              {row.avg ?? '—'}
                            </span>
                          </td>
                          <td>
                            <span className={`badge ${isNaN(avg) ? 'badge-info' : pass ? 'badge-success' : 'badge-danger'}`}>
                              {isNaN(avg) ? '—' : pass ? 'Passed' : 'Failed'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ backgroundColor: '#f5f5f5' }}>
                      <td colSpan={quarterList.length + 1} style={{ fontWeight: '700', textAlign: 'right', color: '#8B0000' }}>General Average:</td>
                      <td>
                        <span style={{ fontWeight: '700', fontSize: '16px', color: parseFloat(overallAvg) >= passingMark ? '#28a745' : '#dc3545' }}>
                          {overallAvg ?? '—'}
                        </span>
                      </td>
                      <td>
                        {overallAvg && (
                          <span className={`badge ${parseFloat(overallAvg) >= passingMark ? 'badge-success' : 'badge-danger'}`}>
                            {parseFloat(overallAvg) >= passingMark ? 'Promoted' : 'Failed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <p style={{ fontSize: '12px', color: '#888', marginTop: '16px', fontStyle: 'italic' }}>
                This is an unofficial transcript for reference only. Official transcripts are issued by the Registrar's Office.
              </p>
            </>
          )}
        </div>
      </div>
    </>
  );
}
