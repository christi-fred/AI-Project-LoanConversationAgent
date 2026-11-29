import type { LoanApplication } from '../types/loan';

const ACTIVE_APP_ID_KEY = 'vfpa_active_app_id';
const LEGACY_SESSION_ID_KEY = 'meridian_loan_app_id';
const SAVED_APPS_KEY = 'vfpa_saved_applications_v1';
const DELETED_IDS_KEY = 'vfpa_deleted_application_ids_v1';
const MAX_LOCAL_APPS = 30;

export function hasLocalApplicationActivity(app: LoanApplication): boolean {
  if (app.status !== 'draft') return true;
  if (app.metrics.completionPercent > 0) return true;
  if (app.messages.some((m) => m.role === 'user')) return true;
  if (Object.values(app.documents).some((d) => d.status !== 'not_uploaded')) {
    return true;
  }
  if (
    app.vehicleVerification ||
    app.underwriting ||
    app.creditApproval ||
    app.compliance ||
    app.signatureName ||
    app.submittedAt ||
    app.submissionConfirmationCode
  ) {
    return true;
  }

  const { personal, employment, income, loan } = app;
  const hasPersonal =
    Boolean(
      personal.fullName.trim() ||
        personal.email.trim() ||
        personal.phone.trim() ||
        personal.dateOfBirth.trim() ||
        personal.address.trim() ||
        personal.cityStateZip.trim() ||
        personal.ssnLast4.trim()
    ) ||
    (personal.citizenshipStatus.trim() !== '' &&
      personal.citizenshipStatus.trim() !== 'U.S. Citizen');

  const hasEmployment = Boolean(
    employment.employmentStatus.trim() ||
      employment.employerName.trim() ||
      employment.jobTitle.trim() ||
      employment.industry.trim() ||
      employment.workEmail.trim() ||
      employment.yearsAtEmployer !== null
  );

  const hasIncome = Boolean(
    income.annualGrossIncome !== null ||
      income.additionalAnnualIncome !== null ||
      income.monthlyHousingPayment !== null ||
      income.monthlyDebtObligations !== null ||
      income.housingStatus.trim()
  );

  const hasLoan = Boolean(
    loan.loanPurpose.trim() ||
      (loan.vehicleVin ?? '').trim() ||
      loan.vehicleYear !== null ||
      loan.vehicleMake.trim() ||
      loan.vehicleModel.trim() ||
      loan.vehicleMileage !== null ||
      loan.vehiclePrice !== null ||
      loan.downPayment !== null ||
      loan.requestedAmount !== null ||
      loan.termMonths !== null ||
      (loan.preferredPaymentDay !== null && loan.preferredPaymentDay !== 1)
  );

  return hasPersonal || hasEmployment || hasIncome || hasLoan;
}

export function getSavedActiveAppId(): string | null {
  try {
    const localId = window.localStorage.getItem(ACTIVE_APP_ID_KEY);
    if (localId) return localId;
  } catch {
    // Ignore storage restrictions
  }
  try {
    return window.sessionStorage.getItem(LEGACY_SESSION_ID_KEY);
  } catch {
    return null;
  }
}

export function setSavedActiveAppId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_APP_ID_KEY, id);
  } catch {
    // Ignore storage restrictions
  }
  try {
    window.sessionStorage.setItem(LEGACY_SESSION_ID_KEY, id);
  } catch {
    // Ignore storage restrictions
  }
}

export function clearSavedActiveAppId(): void {
  try {
    window.localStorage.removeItem(ACTIVE_APP_ID_KEY);
  } catch {
    // Ignore storage restrictions
  }
  try {
    window.sessionStorage.removeItem(LEGACY_SESSION_ID_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

function getDeletedAppIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DELETED_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

function addDeletedAppId(id: string): void {
  try {
    const ids = getDeletedAppIds();
    ids.add(id);
    const trimmed = Array.from(ids).slice(-100);
    window.localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage restrictions
  }
}

function removeDeletedAppId(id: string): void {
  try {
    const ids = getDeletedAppIds();
    if (!ids.delete(id)) return;
    window.localStorage.setItem(DELETED_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage restrictions
  }
}

export function loadLocalApplications(): LoanApplication[] {
  try {
    const raw = window.localStorage.getItem(SAVED_APPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deletedIds = getDeletedAppIds();
    return parsed.filter(
      (item): item is LoanApplication =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        !deletedIds.has(item.id) &&
        hasLocalApplicationActivity(item)
    );
  } catch {
    return [];
  }
}

export function getLocalApplicationById(id: string): LoanApplication | undefined {
  return loadLocalApplications().find((app) => app.id === id);
}

export function saveLocalApplication(app: LoanApplication): void {
  if (!hasLocalApplicationActivity(app)) return;
  try {
    removeDeletedAppId(app.id);
    const existing = loadLocalApplications();
    const withoutCurrent = existing.filter((item) => item.id !== app.id);
    const next = [app, ...withoutCurrent]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, MAX_LOCAL_APPS);
    window.localStorage.setItem(SAVED_APPS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or iframe restrictions
  }
}

export function removeLocalApplication(id: string): void {
  addDeletedAppId(id);
  try {
    const existing = loadLocalApplications();
    const next = existing.filter((item) => item.id !== id);
    window.localStorage.setItem(SAVED_APPS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage restrictions
  }
}
