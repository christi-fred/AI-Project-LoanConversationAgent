import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import type { LoanApplication } from '../types/loan';

interface ApplicationRecordTabProps {
  application: LoanApplication;
  focusedSection: 'personal' | 'employment' | 'income' | 'loan' | null;
  onSavePatch: (patch: {
    personal?: Partial<LoanApplication['personal']>;
    employment?: Partial<LoanApplication['employment']>;
    income?: Partial<LoanApplication['income']>;
    loan?: Partial<LoanApplication['loan']>;
  }) => Promise<void>;
}

function parseNumberOrNull(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export const ApplicationRecordTab: React.FC<ApplicationRecordTabProps> = ({
  application,
  focusedSection,
  onSavePatch,
}) => {
  const [personal, setPersonal] = useState(application.personal);
  const [employment, setEmployment] = useState(application.employment);
  const [income, setIncome] = useState(application.income);
  const [loan, setLoan] = useState(application.loan);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  useEffect(() => {
    setPersonal(application.personal);
    setEmployment(application.employment);
    setIncome(application.income);
    setLoan(application.loan);
  }, [application]);

  useEffect(() => {
    if (focusedSection) {
      const el = document.getElementById(`section-${focusedSection}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusedSection]);

  const isLocked = application.status === 'submitted';

  const persist = async (patch: Parameters<ApplicationRecordTabProps['onSavePatch']>[0]) => {
    if (isLocked) return;
    await onSavePatch(patch);
    setSaveNotice('Saved');
    setTimeout(() => setSaveNotice(null), 1800);
  };

  const inputClass =
    'w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F4C81] disabled:bg-slate-50 disabled:text-slate-600';

  return (
    <div className="p-5 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Live Application Record
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Synced automatically from chat or editable directly below
          </p>
        </div>
        {saveNotice && (
          <span className="text-xs font-medium text-[#16A34A]">{saveNotice}</span>
        )}
      </div>

      {/* Section 1: Personal Details */}
      <div id="section-personal" className="pt-5 border-t border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            {application.metrics.personalComplete ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
            ) : (
              <Circle className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
            )}
            <span>01. Personal Details</span>
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">Full Legal Name</label>
            <input
              type="text"
              disabled={isLocked}
              value={personal.fullName}
              onChange={(e) => setPersonal({ ...personal, fullName: e.target.value })}
              onBlur={() => void persist({ personal: { fullName: personal.fullName } })}
              placeholder="e.g. Jordan Rivera"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Email</label>
            <input
              type="email"
              disabled={isLocked}
              value={personal.email}
              onChange={(e) => setPersonal({ ...personal, email: e.target.value })}
              onBlur={() => void persist({ personal: { email: personal.email } })}
              placeholder="jordan@example.com"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Phone</label>
            <input
              type="tel"
              disabled={isLocked}
              value={personal.phone}
              onChange={(e) => setPersonal({ ...personal, phone: e.target.value })}
              onBlur={() => void persist({ personal: { phone: personal.phone } })}
              placeholder="(555) 234-5678"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Date of Birth</label>
            <input
              type="date"
              disabled={isLocked}
              value={personal.dateOfBirth}
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, dateOfBirth: val });
                void persist({ personal: { dateOfBirth: val } });
              }}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">SSN Last 4 (Optional)</label>
            <input
              type="text"
              maxLength={4}
              disabled={isLocked}
              value={personal.ssnLast4}
              onChange={(e) =>
                setPersonal({ ...personal, ssnLast4: e.target.value.replace(/\D/g, '') })
              }
              onBlur={() => void persist({ personal: { ssnLast4: personal.ssnLast4 } })}
              placeholder="1234"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">Street Address</label>
            <input
              type="text"
              disabled={isLocked}
              value={personal.address}
              onChange={(e) => setPersonal({ ...personal, address: e.target.value })}
              onBlur={() => void persist({ personal: { address: personal.address } })}
              placeholder="742 Evergreen Terrace, Apt 4B"
              className={inputClass}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">City, State & ZIP</label>
            <input
              type="text"
              disabled={isLocked}
              value={personal.cityStateZip}
              onChange={(e) => setPersonal({ ...personal, cityStateZip: e.target.value })}
              onBlur={() =>
                void persist({ personal: { cityStateZip: personal.cityStateZip } })
              }
              placeholder="Austin, TX 78701"
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Section 2: Employment */}
      <div id="section-employment" className="pt-5 border-t border-slate-200 space-y-3">
        <h3 className="font-display text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          {application.metrics.employmentComplete ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
          ) : (
            <Circle className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
          )}
          <span>02. Employment</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Employment Status</label>
            <select
              disabled={isLocked}
              value={employment.employmentStatus}
              onChange={(e) => {
                const val = e.target.value;
                setEmployment({ ...employment, employmentStatus: val });
                void persist({ employment: { employmentStatus: val } });
              }}
              className={inputClass}
            >
              <option value="">Select status</option>
              <option value="Full-Time">Full-Time</option>
              <option value="Part-Time">Part-Time</option>
              <option value="Self-Employed">Self-Employed</option>
              <option value="Contractor">Contractor</option>
              <option value="Retired">Retired</option>
              <option value="Unemployed">Unemployed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Years at Employer</label>
            <input
              type="number"
              step="0.5"
              min="0"
              disabled={isLocked}
              value={employment.yearsAtEmployer ?? ''}
              onChange={(e) =>
                setEmployment({
                  ...employment,
                  yearsAtEmployer: parseNumberOrNull(e.target.value),
                })
              }
              onBlur={() =>
                void persist({
                  employment: { yearsAtEmployer: employment.yearsAtEmployer },
                })
              }
              placeholder="e.g. 3.5"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Employer Name</label>
            <input
              type="text"
              disabled={isLocked}
              value={employment.employerName}
              onChange={(e) =>
                setEmployment({ ...employment, employerName: e.target.value })
              }
              onBlur={() =>
                void persist({ employment: { employerName: employment.employerName } })
              }
              placeholder="e.g. Northstar Health"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Job Title</label>
            <input
              type="text"
              disabled={isLocked}
              value={employment.jobTitle}
              onChange={(e) => setEmployment({ ...employment, jobTitle: e.target.value })}
              onBlur={() =>
                void persist({ employment: { jobTitle: employment.jobTitle } })
              }
              placeholder="e.g. Product Manager"
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Section 3: Income & Liabilities */}
      <div id="section-income" className="pt-5 border-t border-slate-200 space-y-3">
        <h3 className="font-display text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          {application.metrics.incomeComplete ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
          ) : (
            <Circle className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
          )}
          <span>03. Income & Monthly Obligations</span>
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Annual Gross Income ($)
            </label>
            <input
              type="number"
              min="0"
              disabled={isLocked}
              value={income.annualGrossIncome ?? ''}
              onChange={(e) =>
                setIncome({
                  ...income,
                  annualGrossIncome: parseNumberOrNull(e.target.value),
                })
              }
              onBlur={() =>
                void persist({
                  income: { annualGrossIncome: income.annualGrossIncome },
                })
              }
              placeholder="95000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Additional Annual Income ($)
            </label>
            <input
              type="number"
              min="0"
              disabled={isLocked}
              value={income.additionalAnnualIncome ?? ''}
              onChange={(e) =>
                setIncome({
                  ...income,
                  additionalAnnualIncome: parseNumberOrNull(e.target.value),
                })
              }
              onBlur={() =>
                void persist({
                  income: { additionalAnnualIncome: income.additionalAnnualIncome },
                })
              }
              placeholder="0"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Monthly Rent / Mortgage ($)
            </label>
            <input
              type="number"
              min="0"
              disabled={isLocked}
              value={income.monthlyHousingPayment ?? ''}
              onChange={(e) =>
                setIncome({
                  ...income,
                  monthlyHousingPayment: parseNumberOrNull(e.target.value),
                })
              }
              onBlur={() =>
                void persist({
                  income: { monthlyHousingPayment: income.monthlyHousingPayment },
                })
              }
              placeholder="1850"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Other Monthly Debts ($)
            </label>
            <input
              type="number"
              min="0"
              disabled={isLocked}
              value={income.monthlyDebtObligations ?? ''}
              onChange={(e) =>
                setIncome({
                  ...income,
                  monthlyDebtObligations: parseNumberOrNull(e.target.value),
                })
              }
              onBlur={() =>
                void persist({
                  income: { monthlyDebtObligations: income.monthlyDebtObligations },
                })
              }
              placeholder="450"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
        </div>
      </div>

      {/* Section 4: Auto Loan & Vehicle Request */}
      <div id="section-loan" className="pt-5 border-t border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            {application.metrics.loanComplete ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
            ) : (
              <Circle className="w-3.5 h-3.5 text-slate-300" aria-hidden="true" />
            )}
            <span>04. Auto Loan & Vehicle Details</span>
          </h3>
          {application.metrics.ltvRatioPercent !== null && (
            <span className="font-mono-tabular text-xs text-slate-500">
              LTV {application.metrics.ltvRatioPercent}%
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">Auto Loan Type</label>
            <select
              disabled={isLocked}
              value={loan.loanPurpose}
              onChange={(e) => {
                const val = e.target.value;
                setLoan({ ...loan, loanPurpose: val });
                void persist({ loan: { loanPurpose: val } });
              }}
              className={inputClass}
            >
              <option value="">Select auto loan type</option>
              <option value="New Vehicle Purchase">New Vehicle Purchase</option>
              <option value="Used Vehicle Purchase">Used Vehicle Purchase</option>
              <option value="Auto Loan Refinance">Auto Loan Refinance</option>
              <option value="Lease Buyout">Lease Buyout</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Vehicle Year</label>
            <input
              type="number"
              min="1990"
              max="2027"
              disabled={isLocked}
              value={loan.vehicleYear ?? ''}
              onChange={(e) =>
                setLoan({ ...loan, vehicleYear: parseNumberOrNull(e.target.value) })
              }
              onBlur={() => void persist({ loan: { vehicleYear: loan.vehicleYear } })}
              placeholder="2024"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Mileage (Optional)
            </label>
            <input
              type="number"
              min="0"
              disabled={isLocked}
              value={loan.vehicleMileage ?? ''}
              onChange={(e) =>
                setLoan({ ...loan, vehicleMileage: parseNumberOrNull(e.target.value) })
              }
              onBlur={() =>
                void persist({ loan: { vehicleMileage: loan.vehicleMileage } })
              }
              placeholder="15000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Vehicle Make</label>
            <input
              type="text"
              disabled={isLocked}
              value={loan.vehicleMake}
              onChange={(e) => setLoan({ ...loan, vehicleMake: e.target.value })}
              onBlur={() => void persist({ loan: { vehicleMake: loan.vehicleMake } })}
              placeholder="e.g. Toyota"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Vehicle Model</label>
            <input
              type="text"
              disabled={isLocked}
              value={loan.vehicleModel}
              onChange={(e) => setLoan({ ...loan, vehicleModel: e.target.value })}
              onBlur={() => void persist({ loan: { vehicleModel: loan.vehicleModel } })}
              placeholder="e.g. RAV4 Hybrid"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Vehicle Price / Value ($)
            </label>
            <input
              type="number"
              min="0"
              step="500"
              disabled={isLocked}
              value={loan.vehiclePrice ?? ''}
              onChange={(e) =>
                setLoan({ ...loan, vehiclePrice: parseNumberOrNull(e.target.value) })
              }
              onBlur={() => void persist({ loan: { vehiclePrice: loan.vehiclePrice } })}
              placeholder="36000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Down Payment / Trade-In ($)
            </label>
            <input
              type="number"
              min="0"
              step="500"
              disabled={isLocked}
              value={loan.downPayment ?? ''}
              onChange={(e) =>
                setLoan({ ...loan, downPayment: parseNumberOrNull(e.target.value) })
              }
              onBlur={() => void persist({ loan: { downPayment: loan.downPayment } })}
              placeholder="6000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              Financed Loan Amount ($)
            </label>
            <input
              type="number"
              min="2000"
              step="500"
              disabled={isLocked}
              value={loan.requestedAmount ?? ''}
              onChange={(e) =>
                setLoan({ ...loan, requestedAmount: parseNumberOrNull(e.target.value) })
              }
              onBlur={() =>
                void persist({ loan: { requestedAmount: loan.requestedAmount } })
              }
              placeholder="30000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Term (Months)</label>
            <select
              disabled={isLocked}
              value={loan.termMonths ?? ''}
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, termMonths: val });
                void persist({ loan: { termMonths: val } });
              }}
              className={`${inputClass} font-mono-tabular`}
            >
              <option value="">Select term</option>
              <option value="36">36 months</option>
              <option value="48">48 months</option>
              <option value="60">60 months</option>
              <option value="72">72 months</option>
              <option value="84">84 months</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};
