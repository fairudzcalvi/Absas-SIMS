import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { formatGradeSection } from '../../utils/formatters';
import { getBaseFees, fetchFeeMatrix } from '../../utils/feeMatrix';
import {
  NO_REFUND_DISCLAIMER,
  SCHOOL_YEAR_MONTHS,
  calculateStackedDiscount,
  calculateProratedTuition,
  getRemainingSchoolMonths,
  calculateMonthlyInstallment,
  evaluateFinancialHold,
  computeQuarterlyBreakdown,
  isOtherFeePayment,
} from '../../utils/financeRules';
import { fetchStudentSySnapshot } from '../../utils/teacherRoster';
import {
  fetchStudentOwnAdditionalFees,
  getStudentFeeChargesForSy,
  formatFeeScopeLabel,
} from '../../utils/schoolFeesRegistry';

function peso(n) {
  return '₱' + Number(n ?? 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/* ── Inline SVG Icons (strictly zero emojis) ────────────── */
function IcoWallet() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </svg>
  );
}

function IcoCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

function IcoAlert() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function IcoReceipt() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
      <path d="M8 7h8" />
      <path d="M8 11h8" />
      <path d="M8 15h5" />
    </svg>
  );
}

function IcoSchedule() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function IcoPrint() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

export default function StudentBalancePage() {
  const {
    supabase,
    profile,
    selectedSchoolYear,
    activeSchoolYear,
    activeQuarter,
    isHistoricalYear,
  } = useAuth();
  const currentSy = selectedSchoolYear || activeSchoolYear;

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [ledger, setLedger] = useState(null);

  useEffect(() => {
    if (!profile?.student_record_id) return;
    let ignore = false;

    async function fetchBalance() {
      setLoading(true);
      setErrorMsg('');
      try {
        const isViewingActiveSy =
          !activeSchoolYear?.id ||
          !currentSy?.id ||
          String(currentSy.id) === String(activeSchoolYear.id);

        const [
          { data: finRows, error: finErr },
          { data: payRows, error: payErr },
          { data: schList },
          snap,
          feesData,
          feeCharges,
        ] = await Promise.all([
          supabase
            .from('student_finances')
            .select('*')
            .eq('student_record_id', profile.student_record_id),
          supabase
            .from('payments')
            .select('*')
            .eq('student_record_id', profile.student_record_id)
            .order('payment_date', { ascending: false }),
          supabase.from('scholarships').select('*'),
          fetchStudentSySnapshot(supabase, profile, currentSy, { isHistoricalYear }),
          fetchFeeMatrix(supabase),
          fetchStudentOwnAdditionalFees(supabase),
        ]);

        if (ignore) return;
        if (finErr) throw finErr;
        if (payErr) throw payErr;

        // Match S.Y. strictly (falling back to unscoped legacy rows only on active S.Y.)
        const finRow =
          (finRows ?? []).find(
            f =>
              (currentSy?.id && f.school_year_id && String(f.school_year_id) === String(currentSy.id)) ||
              (currentSy?.year_label && f.school_year === currentSy.year_label)
          ) ||
          (!isHistoricalYear && isViewingActiveSy
            ? (finRows ?? []).find(f => !f.school_year_id && !f.school_year)
            : null) ||
          null;

        const syPayments = (payRows ?? []).filter(p => {
          if (!currentSy?.id && !currentSy?.year_label) return true;
          if (currentSy?.id && p.school_year_id) {
            return String(p.school_year_id) === String(currentSy.id);
          }
          if (currentSy?.year_label && p.school_year) {
            return p.school_year === currentSy.year_label;
          }
          return !isHistoricalYear && isViewingActiveSy;
        });

        const hasRecordInSy = Boolean(snap?.enrolled || finRow || syPayments.length > 0);
        if (!hasRecordInSy) {
          setLedger({ empty: true, snap, payments: [] });
          return;
        }

        const effectiveGrade = snap?.gradeLevel ?? null;
        const isTransferee = Boolean(
          finRow?.is_transferee_prorated ||
          snap?.enrollmentType === 'Transferee' ||
          (!isHistoricalYear && isViewingActiveSy && profile.student_type === 'Transferee')
        );
        const monthsElapsed = isTransferee
          ? Number(
              finRow?.months_elapsed ??
              (!isHistoricalYear && isViewingActiveSy ? profile.months_elapsed : 0) ??
              0
            )
          : 0;

        const base = getBaseFees(effectiveGrade, feesData);
        const proration = calculateProratedTuition(base.tuition, monthsElapsed);
        const tuition =
          finRow?.tuition_fee != null && finRow?.tuition_fee !== ''
            ? Number(finRow.tuition_fee)
            : (isTransferee && monthsElapsed > 0 ? proration.proratedTuition : base.tuition);
        const misc =
          finRow?.miscellaneous_fee != null && finRow?.miscellaneous_fee !== ''
            ? Number(finRow.miscellaneous_fee)
            : base.misc;
        const grossTotal = round2(tuition + misc);

        // Treat finRow as authoritative once created for this S.Y.
        const priSchId = finRow ? (finRow.scholarship_id || '') : (snap?.scholarshipId || '');
        const secSchId = finRow ? (finRow.secondary_scholarship_id || '') : (snap?.secondaryScholarshipId || '');
        const priSch = (schList ?? []).find(s => String(s.id) === String(priSchId)) || null;
        const secSch = (schList ?? []).find(s => String(s.id) === String(secSchId)) || null;

        const stacked = calculateStackedDiscount({
          tuition,
          grossTotal,
          primaryScholarship: priSch,
          secondaryScholarship: secSch,
        });
        const storedBdLen = Array.isArray(finRow?.discount_breakdown) ? finRow.discount_breakdown.length : 0;
        const hasFinDiscount = finRow?.discount_amount != null && Number(finRow.discount_amount) > 0;
        const mismatchExternalSec = Boolean(
          secSch && storedBdLen < stacked.breakdown.length && Number(finRow?.discount_amount || 0) < stacked.discount
        );
        const useStoredDiscount = hasFinDiscount && !mismatchExternalSec;
        const discount = round2(useStoredDiscount ? Number(finRow.discount_amount) : stacked.discount);
        const discountBreakdown =
          !mismatchExternalSec && storedBdLen > 0 ? finRow.discount_breakdown : stacked.breakdown;

        const netAssessment = Math.max(0, round2(grossTotal - discount));
        const amountPaid = round2(finRow?.amount_paid ?? 0);
        const balance = Math.max(0, round2(netAssessment - amountPaid));

        const now = new Date();
        const remainingSchoolMonths = getRemainingSchoolMonths(currentSy, now);
        const remainingMonths = finRow?.prorated_months
          ? Math.min(remainingSchoolMonths, Math.max(1, Number(finRow.prorated_months)))
          : isTransferee && monthsElapsed > 0
            ? Math.min(remainingSchoolMonths, Math.max(1, SCHOOL_YEAR_MONTHS - monthsElapsed))
            : remainingSchoolMonths;
        const monthlyPlan = calculateMonthlyInstallment(balance, remainingMonths);

        const alignedFinRow = {
          ...(finRow || {}),
          tuition_fee: tuition,
          miscellaneous_fee: misc,
          discount_amount: discount,
          discount_breakdown: discountBreakdown,
          amount_paid: amountPaid,
          months_elapsed: monthsElapsed,
          prorated_months: remainingMonths,
        };
        const financialHold = evaluateFinancialHold({
          financeRow: alignedFinRow,
          baseFees: { tuition, misc },
          primaryScholarship: priSch,
          secondaryScholarship: secSch,
          activeQuarterNumber: activeQuarter?.quarter_number || 1,
          schoolYear: currentSy,
          now,
        });

        const quarterlySchedule = computeQuarterlyBreakdown(netAssessment, amountPaid);
        const studentFeeCharges = getStudentFeeChargesForSy(
          feeCharges,
          profile.student_record_id,
          currentSy
        );
        const assessedCharges = studentFeeCharges.filter(c => c.billing_mode === 'assess');
        const otherFeesPaid = round2(
          syPayments.reduce((sum, p) => (isOtherFeePayment(p) ? sum + (Number(p.amount) || 0) : sum), 0)
        );

        let status = 'Unpaid';
        if (netAssessment <= 0 || balance <= 0.005) {
          status = 'Fully Paid';
        } else if (amountPaid > 0) {
          status = 'Partial';
        }

        setLedger({
          empty: false,
          snap,
          finRow,
          baseTuition: base.tuition,
          baseMisc: base.misc,
          tuition,
          misc,
          grossTotal,
          discount,
          discountBreakdown,
          priSch,
          secSch,
          isTransferee,
          monthsElapsed,
          netAssessment,
          amountPaid,
          balance,
          remainingMonths,
          monthlyPlan,
          financialHold,
          quarterlySchedule,
          assessedCharges,
          payments: syPayments,
          otherFeesPaid,
          status,
        });
      } catch (err) {
        if (!ignore) {
          setErrorMsg(err.message || 'Unable to load your financial balance right now.');
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    fetchBalance();
    return () => {
      ignore = true;
    };
  }, [
    supabase,
    profile,
    currentSy,
    activeSchoolYear,
    activeQuarter,
    isHistoricalYear,
  ]);

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const syLabel = currentSy?.year_label || 'Active S.Y.';

  return (
    <>
      <div className="top-header">
        <h1><IcoWallet /> My Balance &amp; Payments</h1>
        <span className="date-time">{dateStr}</span>
      </div>

      <div className="content-area">
        {errorMsg && (
          <div className="card" style={{ border: '1px solid #fecaca', background: '#fef2f2', color: '#991b1b', marginBottom: '20px' }}>
            <strong>Notice:</strong> {errorMsg}
          </div>
        )}

        {loading && !ledger ? (
          <div className="card">
            <p className="empty-message">Loading your account balance and payment history...</p>
          </div>
        ) : !ledger || ledger.empty ? (
          <div className="card">
            <div className="card-header">
              <h2 className="card-title"><IcoWallet /> Account Summary — S.Y. {syLabel}</h2>
            </div>
            <p className="empty-message">
              No tuition assessment or billing record was found for S.Y. {syLabel}. If you believe this is an error, please contact the ABSAS Finance / Cashier&apos;s Office.
            </p>
          </div>
        ) : (
          <>
            {/* Status Banner: Cleared vs Financial Hold */}
            {ledger.financialHold?.isOverdue ? (
              <div
                className="card"
                style={{
                  border: '2px solid #dc2626',
                  background: '#fef2f2',
                  marginBottom: '20px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', color: '#991b1b', flex: '1 1 320px' }}>
                    <div style={{ marginTop: '2px', flexShrink: 0 }}><IcoAlert /></div>
                    <div>
                      <div style={{ fontWeight: '700', fontSize: '15px', marginBottom: '4px' }}>
                        Account On Financial Hold — Overdue Installment Due
                      </div>
                      <div style={{ fontSize: '13px', color: '#7f1d1d', lineHeight: '1.5' }}>
                        Minimum due for <strong>{activeQuarter?.quarter_name || 'the current grading period'}</strong> is{' '}
                        <strong>{peso(ledger.financialHold.expectedCumulativeDue)}</strong>. Settling at least{' '}
                        <strong>{peso(ledger.financialHold.overdueAmount)}</strong> at the ABSAS Finance / Cashier&apos;s Office lifts the grade-viewing hold immediately.
                      </div>
                    </div>
                  </div>
                  <div style={{ padding: '8px 14px', borderRadius: '8px', background: '#fff', border: '1px solid #fecaca', textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#7f1d1d', textTransform: 'uppercase', fontWeight: '600' }}>Overdue Amount</div>
                    <div style={{ fontSize: '18px', fontWeight: '700', color: '#dc2626' }}>{peso(ledger.financialHold.overdueAmount)}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                className="card"
                style={{
                  border: '1px solid #bbf7d0',
                  background: '#f0fdf4',
                  marginBottom: '20px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#166534' }}>
                    <IcoCheck />
                    <div>
                      <div style={{ fontWeight: '700', fontSize: '14px' }}>
                        {ledger.balance <= 0.005 ? 'Account Fully Settled & Cleared' : 'Account Up to Date — Cleared for Current Period'}
                      </div>
                      <div style={{ fontSize: '12px', color: '#15803d' }}>
                        {ledger.balance <= 0.005
                          ? `You have no remaining balance for S.Y. ${syLabel}.`
                          : `No overdue installment for ${activeQuarter?.quarter_name || 'the current quarter'}. Estimated monthly plan: ${peso(ledger.monthlyPlan.perMonth)} / mo (${ledger.remainingMonths} mo left).`}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* KPI Summary Cards */}
            <div className="stats-grid" style={{ marginBottom: '20px' }}>
              <div className="stat-card" style={{ padding: '20px', gap: '16px' }}>
                <div className="stat-icon" style={{ width: '52px', height: '52px', flexShrink: 0 }}>
                  <IcoWallet />
                </div>
                <div className="stat-info" style={{ minWidth: 0 }}>
                  <div className="stat-number" style={{ fontSize: '22px', lineHeight: '1.25' }}>{peso(ledger.netAssessment)}</div>
                  <div className="stat-label" style={{ fontSize: '13px' }}>Net Assessment</div>
                </div>
              </div>

              <div className="stat-card green" style={{ padding: '20px', gap: '16px' }}>
                <div className="stat-icon" style={{ width: '52px', height: '52px', flexShrink: 0 }}>
                  <IcoCheck />
                </div>
                <div className="stat-info" style={{ minWidth: 0 }}>
                  <div className="stat-number" style={{ fontSize: '22px', lineHeight: '1.25', color: '#15803d' }}>{peso(ledger.amountPaid)}</div>
                  <div className="stat-label" style={{ fontSize: '13px' }}>Tuition &amp; Misc Paid</div>
                </div>
              </div>

              <div
                className={`stat-card ${ledger.balance > 0 ? 'gold' : 'green'}`}
                style={{ padding: '20px', gap: '16px' }}
              >
                <div className="stat-icon" style={{ width: '52px', height: '52px', flexShrink: 0 }}>
                  <IcoSchedule />
                </div>
                <div className="stat-info" style={{ minWidth: 0 }}>
                  <div className="stat-number" style={{ fontSize: '22px', lineHeight: '1.25', color: ledger.balance > 0 ? '#8B0000' : '#15803d' }}>
                    {peso(ledger.balance)}
                  </div>
                  <div className="stat-label" style={{ fontSize: '13px' }}>Remaining Balance</div>
                </div>
              </div>

              <div
                className={`stat-card ${ledger.financialHold?.isOverdue ? '' : 'blue'}`}
                style={{
                  padding: '20px',
                  gap: '16px',
                  ...(ledger.financialHold?.isOverdue ? { borderLeftColor: '#dc2626' } : {}),
                }}
              >
                <div
                  className="stat-icon"
                  style={{
                    width: '52px',
                    height: '52px',
                    flexShrink: 0,
                    ...(ledger.financialHold?.isOverdue
                      ? { background: 'linear-gradient(135deg, #dc2626, #991b1b)', color: '#ffffff' }
                      : {}),
                  }}
                >
                  <IcoReceipt />
                </div>
                <div className="stat-info" style={{ minWidth: 0 }}>
                  <div className="stat-number" style={{ fontSize: '22px', lineHeight: '1.25', color: ledger.financialHold?.isOverdue ? '#dc2626' : '#0369a1' }}>
                    {ledger.financialHold?.isOverdue ? 'On Hold' : ledger.balance <= 0.005 ? 'Cleared' : `${peso(ledger.monthlyPlan.perMonth)}/mo`}
                  </div>
                  <div className="stat-label" style={{ fontSize: '13px' }}>
                    {ledger.financialHold?.isOverdue
                      ? 'Overdue Balance Hold'
                      : ledger.balance <= 0.005
                        ? 'Payment Clearance'
                        : `${ledger.remainingMonths} mos remaining`}
                  </div>
                </div>
              </div>
            </div>

            {/* Fee, Added Charges & Scholarship Breakdown */}
            <div className="card" style={{ marginBottom: '20px' }}>
              <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <h2 className="card-title"><IcoWallet /> Fee &amp; Discount Breakdown — S.Y. {syLabel}</h2>
                  <div style={{ fontSize: '12px', color: '#555', marginTop: '2px' }}>
                    {ledger.snap?.gradeLevel
                      ? formatGradeSection(ledger.snap.gradeLevel, ledger.snap.sectionName)
                      : 'Enrolled Record'}
                    {ledger.snap?.strandCode ? ` (${ledger.snap.strandCode})` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => window.print()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <IcoPrint /> Print Account Summary
                </button>
              </div>

              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Assessment Item</th>
                      <th style={{ textAlign: 'right', width: '180px' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <strong>Tuition Fee</strong>
                        {ledger.isTransferee && ledger.monthsElapsed > 0 && (
                          <div style={{ fontSize: '12px', color: '#0369a1', marginTop: '2px' }}>
                            Prorated transferee rate ({SCHOOL_YEAR_MONTHS - Math.min(9, ledger.monthsElapsed)} of {SCHOOL_YEAR_MONTHS} months; base {peso(ledger.baseTuition)})
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: '600' }}>{peso(ledger.tuition)}</td>
                    </tr>
                    <tr>
                      <td>
                        <strong>Miscellaneous &amp; School Fees</strong>
                        {ledger.assessedCharges.length > 0 && (
                          <div style={{ fontSize: '12px', color: '#555', marginTop: '2px' }}>
                            Includes {ledger.assessedCharges.length} added school fee item(s) listed below
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: '600' }}>{peso(ledger.misc)}</td>
                    </tr>
                    {ledger.assessedCharges.map(ch => (
                      <tr key={ch.id} style={{ background: '#f8fafc', color: '#0369a1', fontSize: '13px' }}>
                        <td style={{ paddingLeft: '24px' }}>
                          Included Added Fee: {ch.fee_name} ({formatFeeScopeLabel(ch)})
                        </td>
                        <td style={{ textAlign: 'right' }}>{peso(ch.total_amount)} (incl.)</td>
                      </tr>
                    ))}
                    <tr style={{ background: '#fafafa' }}>
                      <td><strong>Gross Assessment Total</strong></td>
                      <td style={{ textAlign: 'right', fontWeight: '700' }}>{peso(ledger.grossTotal)}</td>
                    </tr>
                    {ledger.discount > 0 && (
                      ledger.discountBreakdown?.length > 0 ? (
                        ledger.discountBreakdown.map((d, idx) => (
                          <tr key={`${d.code || d.name}-${idx}`} style={{ color: '#15803d', fontWeight: '600' }}>
                            <td>
                              Scholarship / Discount Grant: {d.name} {d.code ? `(${d.code})` : ''}
                            </td>
                            <td style={{ textAlign: 'right' }}>- {peso(d.amount)}</td>
                          </tr>
                        ))
                      ) : (
                        <tr style={{ color: '#15803d', fontWeight: '600' }}>
                          <td>
                            Scholarship / Grant ({ledger.priSch?.name || ledger.secSch?.name || 'Applied'})
                          </td>
                          <td style={{ textAlign: 'right' }}>- {peso(ledger.discount)}</td>
                        </tr>
                      )
                    )}
                    <tr style={{ background: '#fff8f8', fontWeight: '700' }}>
                      <td style={{ color: '#8B0000' }}>NET TOTAL ASSESSMENT</td>
                      <td style={{ textAlign: 'right', color: '#8B0000', fontSize: '15px' }}>{peso(ledger.netAssessment)}</td>
                    </tr>
                    <tr>
                      <td>Less: Total Tuition &amp; Miscellaneous Payments Credited</td>
                      <td style={{ textAlign: 'right', color: '#15803d', fontWeight: '700' }}>- {peso(ledger.amountPaid)}</td>
                    </tr>
                    <tr style={{ background: ledger.balance > 0 ? '#fef2f2' : '#f0fdf4', fontWeight: '700' }}>
                      <td style={{ color: ledger.balance > 0 ? '#8B0000' : '#15803d' }}>REMAINING BALANCE</td>
                      <td style={{ textAlign: 'right', fontSize: '16px', color: ledger.balance > 0 ? '#8B0000' : '#15803d' }}>
                        {peso(ledger.balance)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {ledger.otherFeesPaid > 0 && (
                <div style={{ marginTop: '12px', padding: '10px 14px', borderRadius: '6px', background: '#fffbeb', border: '1px solid #fde68a', fontSize: '13px', color: '#92400e' }}>
                  <strong>Other School Fees Paid Separately (Non-Tuition Official Receipts):</strong> {peso(ledger.otherFeesPaid)}. Walk-in receipts (such as books, uniforms, or certificates) are recorded in your receipt log below and do not alter your tuition balance unless billed directly to Miscellaneous Fees.
                </div>
              )}
            </div>

            {/* Q1 - Q4 Quarterly Installment Schedule */}
            <div className="card" style={{ marginBottom: '20px' }}>
              <div className="card-header">
                <h2 className="card-title"><IcoSchedule /> Quarterly Installment Schedule (Q1–Q4)</h2>
              </div>
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Quarter</th>
                      <th>Target Milestone</th>
                      <th style={{ textAlign: 'right' }}>Quarter Due</th>
                      <th style={{ textAlign: 'right' }}>Amount Credited</th>
                      <th style={{ textAlign: 'right' }}>Quarter Balance</th>
                      <th style={{ textAlign: 'center' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.quarterlySchedule.map(q => {
                      const isActiveQ = Number(activeQuarter?.quarter_number) === Number(q.id.replace('Q', ''));
                      const statusColors =
                        q.status === 'Paid'
                          ? { bg: '#dcfce7', fg: '#166534' }
                          : q.status === 'Partial'
                            ? { bg: '#fef3c7', fg: '#92400e' }
                            : { bg: '#fee2e2', fg: '#991b1b' };
                      return (
                        <tr key={q.id} style={isActiveQ ? { background: '#fffdf5' } : undefined}>
                          <td style={{ fontWeight: '600' }}>
                            {q.name}
                            {isActiveQ && (
                              <span style={{ marginLeft: '8px', fontSize: '11px', padding: '2px 7px', borderRadius: '10px', background: '#8B0000', color: '#fff', fontWeight: '600' }}>
                                Active
                              </span>
                            )}
                          </td>
                          <td style={{ color: '#555' }}>{q.targetDate}</td>
                          <td style={{ textAlign: 'right' }}>{peso(q.due)}</td>
                          <td style={{ textAlign: 'right', color: '#15803d', fontWeight: '600' }}>{peso(q.credited)}</td>
                          <td style={{ textAlign: 'right', fontWeight: '700', color: q.balance > 0 ? '#8B0000' : '#15803d' }}>
                            {peso(q.balance)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '3px 10px',
                              borderRadius: '12px',
                              fontSize: '12px',
                              fontWeight: '700',
                              background: statusColors.bg,
                              color: statusColors.fg,
                            }}>
                              {q.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Official Receipt / Payment History Ledger */}
            <div className="card">
              <div className="card-header">
                <h2 className="card-title"><IcoReceipt /> Payment History &amp; Official Receipts — S.Y. {syLabel}</h2>
              </div>

              {ledger.payments.length === 0 ? (
                <p className="empty-message">No payment transactions recorded yet for S.Y. {syLabel}.</p>
              ) : (
                <div className="table-container">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>OR #</th>
                        <th>Payment Date</th>
                        <th>Description / Payment For</th>
                        <th>Type</th>
                        <th>Method</th>
                        <th>Reference #</th>
                        <th style={{ textAlign: 'right' }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.payments.map(p => {
                        const isOther = isOtherFeePayment(p);
                        return (
                          <tr key={p.payment_id || p.id || p.or_number}>
                            <td style={{ fontWeight: '700', color: '#8B0000', fontFamily: 'monospace' }}>
                              {p.or_number || '—'}
                            </td>
                            <td>{p.payment_date || '—'}</td>
                            <td>
                              <div>{p.payment_for || 'Tuition / School Fee'}</div>
                              {p.remarks && !p.remarks.includes('[other_fee]') && (
                                <div style={{ fontSize: '11px', color: '#6b7280' }}>{p.remarks}</div>
                              )}
                            </td>
                            <td>
                              <span style={{
                                display: 'inline-block',
                                padding: '2px 8px',
                                borderRadius: '10px',
                                fontSize: '11px',
                                fontWeight: '600',
                                background: isOther ? '#fef3c7' : '#dcfce7',
                                color: isOther ? '#92400e' : '#166534',
                              }}>
                                {isOther ? 'Other Fee Receipt' : 'Tuition / Misc'}
                              </span>
                            </td>
                            <td>{p.payment_method || 'Cash'}</td>
                            <td>{p.reference_number || '—'}</td>
                            <td style={{ textAlign: 'right', fontWeight: '700', color: isOther ? '#b45309' : '#15803d' }}>
                              {peso(p.amount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div style={{ marginTop: '14px', padding: '10px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '11px', color: '#7f1d1d', lineHeight: '1.45' }}>
                {NO_REFUND_DISCLAIMER}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
