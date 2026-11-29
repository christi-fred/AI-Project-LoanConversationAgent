import fs from 'node:fs';
import path from 'node:path';

export interface BorrowingGuideLoanType {
  id: string;
  name: string;
  description: string;
  typicalTermsMonths: number[];
  baseIndicativeApr: number;
  indicativeAprRange: string;
  maxVehicleAgeYears: number;
  maxMileage: number;
  maxLtvPercent: number;
  recommendedDownPaymentPercent: number;
}

export interface BorrowingGuideDtiTier {
  tier: string;
  rangeLabel: string;
  maxDtiPercent: number;
  aprAdjustmentPercent: number;
  notes: string;
}

export interface BorrowingGuideDocument {
  docType: string;
  label: string;
  required: boolean;
  acceptedFormats: string[];
  maxSizeMb: number;
  requirements: string;
}

export interface BorrowingGuideData {
  programName: string;
  lastUpdated: string;
  currency: string;
  loanLimits: {
    minAmount: number;
    maxAmount: number;
    supportedTermsMonths: number[];
  };
  feesAndPolicies: {
    originationFee: number;
    applicationFee: number;
    prepaymentPenalty: number;
    creditCheckForPreApprovalEstimate: string;
    autopayDiscountPercent: number;
    underwritingTurnaround: string;
  };
  loanTypes: BorrowingGuideLoanType[];
  dtiGuidelines: BorrowingGuideDtiTier[];
  ltvGuidelines: {
    formula: string;
    preferredMaxPercent: number;
    preferredAprAdjustmentPercent: number;
    highLtvThresholdPercent: number;
    highLtvAprAdjustmentPercent: number;
    notes: string;
  };
  requiredDocuments: BorrowingGuideDocument[];
}

export interface LoanFaqItem {
  id: string;
  category: string;
  question: string;
  keywords: string[];
  answer: string;
}

export interface LoanFaqData {
  lastUpdated: string;
  faqs: LoanFaqItem[];
}

let cachedBorrowingGuide: BorrowingGuideData | null = null;
let cachedLoanFaqs: LoanFaqData | null = null;

function resolveDataFile(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), 'data', filename),
    path.resolve(import.meta.dirname, '..', 'data', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Knowledge base file not found: data/${filename}`);
}

export function getBorrowingGuide(): BorrowingGuideData {
  if (cachedBorrowingGuide) return cachedBorrowingGuide;
  const filePath = resolveDataFile('borrowing-guide.json');
  const raw = fs.readFileSync(filePath, 'utf-8');
  cachedBorrowingGuide = JSON.parse(raw) as BorrowingGuideData;
  return cachedBorrowingGuide;
}

export function getLoanFaqs(): LoanFaqData {
  if (cachedLoanFaqs) return cachedLoanFaqs;
  const filePath = resolveDataFile('loan-faq.json');
  const raw = fs.readFileSync(filePath, 'utf-8');
  cachedLoanFaqs = JSON.parse(raw) as LoanFaqData;
  return cachedLoanFaqs;
}

export function getBorrowingGuideSection(
  section: string = 'all',
  loanType?: string
): Record<string, unknown> {
  const guide = getBorrowingGuide();
  const normalizedSection = section.toLowerCase();

  let matchedLoanTypes = guide.loanTypes;
  if (loanType && loanType.trim()) {
    const queryLower = loanType.toLowerCase();
    const filtered = guide.loanTypes.filter(
      (lt) =>
        lt.name.toLowerCase().includes(queryLower) ||
        lt.id.toLowerCase().includes(queryLower)
    );
    if (filtered.length > 0) {
      matchedLoanTypes = filtered;
    }
  }

  if (normalizedSection === 'rates') {
    return {
      source: 'data/borrowing-guide.json',
      loanLimits: guide.loanLimits,
      loanTypes: matchedLoanTypes,
      autopayDiscountPercent: guide.feesAndPolicies.autopayDiscountPercent,
    };
  }
  if (normalizedSection === 'eligibility') {
    return {
      source: 'data/borrowing-guide.json',
      loanLimits: guide.loanLimits,
      loanTypes: matchedLoanTypes.map((lt) => ({
        name: lt.name,
        maxVehicleAgeYears: lt.maxVehicleAgeYears,
        maxMileage: lt.maxMileage,
        maxLtvPercent: lt.maxLtvPercent,
      })),
    };
  }
  if (normalizedSection === 'dti_ltv') {
    return {
      source: 'data/borrowing-guide.json',
      dtiGuidelines: guide.dtiGuidelines,
      ltvGuidelines: guide.ltvGuidelines,
    };
  }
  if (normalizedSection === 'documents') {
    return {
      source: 'data/borrowing-guide.json',
      requiredDocuments: guide.requiredDocuments,
    };
  }
  if (normalizedSection === 'policies') {
    return {
      source: 'data/borrowing-guide.json',
      feesAndPolicies: guide.feesAndPolicies,
    };
  }

  return {
    source: 'data/borrowing-guide.json',
    ...guide,
    loanTypes: matchedLoanTypes,
  };
}

export function searchLoanKnowledge(
  query: string,
  category?: string
): {
  sources: string[];
  matchedFaqs: LoanFaqItem[];
  guideHighlights: Partial<BorrowingGuideData>;
} {
  const faqData = getLoanFaqs();
  const guide = getBorrowingGuide();

  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scoredFaqs = faqData.faqs
    .filter((item) => {
      if (!category || !category.trim()) return true;
      return item.category.toLowerCase().includes(category.toLowerCase());
    })
    .map((item) => {
      const haystack = `${item.category} ${item.question} ${item.keywords.join(
        ' '
      )} ${item.answer}`.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (item.keywords.some((kw) => kw.toLowerCase().includes(token))) {
          score += 3;
        }
        if (item.question.toLowerCase().includes(token)) {
          score += 2;
        }
        if (haystack.includes(token)) {
          score += 1;
        }
      }
      return { item, score };
    })
    .filter((entry) => entry.score > 0 || tokens.length === 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((entry) => entry.item);

  const matchedLoanTypes = guide.loanTypes.filter((lt) =>
    tokens.some(
      (t) =>
        lt.name.toLowerCase().includes(t) ||
        lt.description.toLowerCase().includes(t)
    )
  );

  const includeDocs = tokens.some((t) =>
    ['doc', 'document', 'documents', 'upload', 'id', 'income', 'pay', 'stub', 'tax', 'title', 'payoff', 'insurance', 'order'].includes(t)
  );
  const includeDtiLtv = tokens.some((t) =>
    ['dti', 'ltv', 'debt', 'ratio', 'down', 'equity', 'rate', 'apr'].includes(t)
  );
  const includePolicies = tokens.some((t) =>
    ['fee', 'fees', 'origination', 'penalty', 'prepayment', 'credit', 'score', 'inquiry', 'autopay', 'submit', 'timeline'].includes(t)
  );

  const guideHighlights: Partial<BorrowingGuideData> = {
    loanLimits: guide.loanLimits,
  };
  if (matchedLoanTypes.length > 0) {
    guideHighlights.loanTypes = matchedLoanTypes;
  }
  if (includeDocs) {
    guideHighlights.requiredDocuments = guide.requiredDocuments;
  }
  if (includeDtiLtv) {
    guideHighlights.dtiGuidelines = guide.dtiGuidelines;
    guideHighlights.ltvGuidelines = guide.ltvGuidelines;
  }
  if (includePolicies) {
    guideHighlights.feesAndPolicies = guide.feesAndPolicies;
  }

  return {
    sources: ['data/loan-faq.json', 'data/borrowing-guide.json'],
    matchedFaqs:
      scoredFaqs.length > 0 ? scoredFaqs : faqData.faqs.slice(0, 3),
    guideHighlights,
  };
}
