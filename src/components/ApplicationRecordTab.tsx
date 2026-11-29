import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle } from 'lucide-react';
import {
  isSubmittedApplication,
  type LoanApplication,
} from '../types/loan';

export type ApplicationFormPatch = {
  personal?: Partial<LoanApplication['personal']>;
  employment?: Partial<LoanApplication['employment']>;
  income?: Partial<LoanApplication['income']>;
  loan?: Partial<LoanApplication['loan']>;
};

interface ApplicationRecordTabProps {
  application: LoanApplication;
  focusedSection: 'personal' | 'employment' | 'income' | 'loan' | null;
  onSavePatch: (patch: ApplicationFormPatch) => Promise<void>;
  onDraftChange?: (pendingPatch: ApplicationFormPatch) => void;
}

function parseNumberOrNull(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function hasPatchKeys(patch: ApplicationFormPatch): boolean {
  return Boolean(
    (patch.personal && Object.keys(patch.personal).length > 0) ||
      (patch.employment && Object.keys(patch.employment).length > 0) ||
      (patch.income && Object.keys(patch.income).length > 0) ||
      (patch.loan && Object.keys(patch.loan).length > 0)
  );
}

export const ApplicationRecordTab: React.FC<ApplicationRecordTabProps> = ({
  application,
  focusedSection,
  onSavePatch,
  onDraftChange,
}) => {
  const [personal, setPersonal] = useState(application.personal);
  const [employment, setEmployment] = useState(application.employment);
  const [income, setIncome] = useState(application.income);
  const [loan, setLoan] = useState(application.loan);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const pendingPatchRef = useRef<ApplicationFormPatch>({});
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSavePatchRef = useRef(onSavePatch);
  const onDraftChangeRef = useRef(onDraftChange);
  onSavePatchRef.current = onSavePatch;
  onDraftChangeRef.current = onDraftChange;

  const isLocked = isSubmittedApplication(application);

  const flushPendingPatch = useCallback(async () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (isLocked) {
      pendingPatchRef.current = {};
      return;
    }
    const snapshot = pendingPatchRef.current;
    if (!hasPatchKeys(snapshot)) return;
    pendingPatchRef.current = {};
    onDraftChangeRef.current?.({});
    await onSavePatchRef.current(snapshot);
    setSaveNotice('Saved');
    setTimeout(() => setSaveNotice(null), 1800);
  }, [isLocked]);

  useEffect(() => {
    const pending = pendingPatchRef.current;
    setPersonal({ ...application.personal, ...(pending.personal ?? {}) });
    setEmployment({ ...application.employment, ...(pending.employment ?? {}) });
    setIncome({ ...application.income, ...(pending.income ?? {}) });
    setLoan({ ...application.loan, ...(pending.loan ?? {}) });
  }, [application]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const snapshot = pendingPatchRef.current;
      if (!isLocked && hasPatchKeys(snapshot)) {
        pendingPatchRef.current = {};
        onDraftChangeRef.current?.({});
        void onSavePatchRef.current(snapshot);
      }
    };
  }, [isLocked]);

  useEffect(() => {
    if (focusedSection) {
      const el = document.getElementById(`section-${focusedSection}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusedSection]);

  const stagePatch = (patch: ApplicationFormPatch, immediate = false) => {
    if (isLocked) return;
    pendingPatchRef.current = {
      personal: patch.personal
        ? { ...(pendingPatchRef.current.personal ?? {}), ...patch.personal }
        : pendingPatchRef.current.personal,
      employment: patch.employment
        ? { ...(pendingPatchRef.current.employment ?? {}), ...patch.employment }
        : pendingPatchRef.current.employment,
      income: patch.income
        ? { ...(pendingPatchRef.current.income ?? {}), ...patch.income }
        : pendingPatchRef.current.income,
      loan: patch.loan
        ? { ...(pendingPatchRef.current.loan ?? {}), ...patch.loan }
        : pendingPatchRef.current.loan,
    };
    onDraftChangeRef.current?.(pendingPatchRef.current);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (immediate) {
      void flushPendingPatch();
    } else {
      debounceTimerRef.current = setTimeout(() => {
        void flushPendingPatch();
      }, 180);
    }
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
            Auto-saved across sessions · Synced from chat or editable below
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
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, fullName: val });
                stagePatch({ personal: { fullName: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, email: val });
                stagePatch({ personal: { email: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, phone: val });
                stagePatch({ personal: { phone: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
                stagePatch({ personal: { dateOfBirth: val } }, true);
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
              onChange={(e) => {
                const val = e.target.value.replace(/\D/g, '');
                setPersonal({ ...personal, ssnLast4: val });
                stagePatch({ personal: { ssnLast4: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, address: val });
                stagePatch({ personal: { address: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setPersonal({ ...personal, cityStateZip: val });
                stagePatch({ personal: { cityStateZip: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
                stagePatch({ employment: { employmentStatus: val } }, true);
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setEmployment({ ...employment, yearsAtEmployer: val });
                stagePatch({ employment: { yearsAtEmployer: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setEmployment({ ...employment, employerName: val });
                stagePatch({ employment: { employerName: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setEmployment({ ...employment, jobTitle: val });
                stagePatch({ employment: { jobTitle: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setIncome({ ...income, annualGrossIncome: val });
                stagePatch({ income: { annualGrossIncome: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setIncome({ ...income, additionalAnnualIncome: val });
                stagePatch({ income: { additionalAnnualIncome: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setIncome({ ...income, monthlyHousingPayment: val });
                stagePatch({ income: { monthlyHousingPayment: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setIncome({ ...income, monthlyDebtObligations: val });
                stagePatch({ income: { monthlyDebtObligations: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
                stagePatch({ loan: { loanPurpose: val } }, true);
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, vehicleYear: val });
                stagePatch({ loan: { vehicleYear: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, vehicleMileage: val });
                stagePatch({ loan: { vehicleMileage: val } });
              }}
              onBlur={() => void flushPendingPatch()}
              placeholder="15000"
              className={`${inputClass} font-mono-tabular`}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">
              VIN (17 Characters, Optional)
            </label>
            <input
              type="text"
              maxLength={17}
              disabled={isLocked}
              value={loan.vehicleVin ?? ''}
              onChange={(e) => {
                const val = e.target.value.toUpperCase();
                setLoan({ ...loan, vehicleVin: val });
                stagePatch({ loan: { vehicleVin: val } });
              }}
              onBlur={() => void flushPendingPatch()}
              placeholder="e.g. 1HGCV1F30JA000001"
              className={`${inputClass} font-mono-tabular uppercase`}
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Vehicle Make</label>
            <input
              type="text"
              disabled={isLocked}
              value={loan.vehicleMake}
              onChange={(e) => {
                const val = e.target.value;
                setLoan({ ...loan, vehicleMake: val });
                stagePatch({ loan: { vehicleMake: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = e.target.value;
                setLoan({ ...loan, vehicleModel: val });
                stagePatch({ loan: { vehicleModel: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, vehiclePrice: val });
                stagePatch({ loan: { vehiclePrice: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, downPayment: val });
                stagePatch({ loan: { downPayment: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
              onChange={(e) => {
                const val = parseNumberOrNull(e.target.value);
                setLoan({ ...loan, requestedAmount: val });
                stagePatch({ loan: { requestedAmount: val } });
              }}
              onBlur={() => void flushPendingPatch()}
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
                stagePatch({ loan: { termMonths: val } }, true);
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
