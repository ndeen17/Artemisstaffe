import { apiClient } from '@/lib/apiClient';

/**
 * Auto-apply report (architecture section 20): the backend's /operator/apply/*.
 * Deciding findings, agreeing with reviews, signing off and brakes are for
 * the admin role; the backend refuses anyone else.
 */

export interface ReportSummary {
  period: string;
  filled: number;
  approved: number;
  serious: number;
  undecided: number;
  signedOffAt: string | null;
}

export interface Finding {
  id: string;
  kind: string;
  title: string;
  evidence: string;
  recommendation: string;
  changes: string;
  affected: string[];
  ownerDecision: 'accept' | 'reject' | null;
}

export interface ReportMetrics {
  filled: number;
  checked: number;
  needsHelp: number;
  approved: number;
  sent: number;
  approvalPath: { try1: number; try2: number; try3: number; denied: number };
  reviews: { n: number; good: number; minor: number; serious: number; unavailable: number; seriousRate: number | null };
  reviewerAgreesWithCoach: { n: number; agree: number; rate: number | null };
  ownerAgreesWithReviewer: { n: number; agree: number; rate: number | null };
  seriousErrors: { reviewId: string; jobId: string; problems: string[] }[];
  newQuestionsLearned: number;
  brakes: { scope: string; since: string; reason: string }[];
  /** Ask Artemis conversations graded on R-CHAT (absent on reports built before it). */
  chat?: ChatMetrics;
}

export interface ChatMetrics {
  graded: number;
  passed: number;
  passRate: number | null;
  unavailable: number;
  meanTotal: number | null;
  byDimension: Record<string, { mean: number | null; of: number }>;
  gateFails: Record<string, number>;
  examples: {
    gradeId: string;
    runId: string;
    total: number;
    passed: boolean;
    failedGates: { key: string; evidence: string }[];
    weakest: { key: string; evidence: string } | null;
    note: string;
  }[];
}

export interface Report {
  period: string;
  metrics: ReportMetrics;
  findings: Finding[];
  signedOffAt: string | null;
  signOffNote: string | null;
}

export interface Review {
  _id: string;
  jobId: string;
  blindVerdict: 'good' | 'minor' | 'serious';
  shadow: boolean;
  checklist: { item: string; pass: boolean; note: string }[];
  findings: { label: string | null; severity: 'minor' | 'serious'; problem: string; errorPlace: string }[];
  disagreements: { label: string; reviewer: string; grader: string }[];
  ownerDecision: 'agree' | 'disagree' | null;
  unavailable: boolean;
  createdAt: string;
}

export interface Brake {
  _id: string;
  scope: string;
  engagedAt: string;
  reason: string;
  releasedAt: string | null;
}

export const autoApplyApi = {
  async reports(): Promise<ReportSummary[]> {
    return (await apiClient.get<{ reports: ReportSummary[] }>('/operator/apply/reports')).data.reports;
  },
  async report(period: string): Promise<{ report: Report; reviews: Review[] }> {
    return (await apiClient.get<{ report: Report; reviews: Review[] }>(`/operator/apply/reports/${period}`)).data;
  },
  async build(period: string): Promise<Report> {
    return (await apiClient.post<{ report: Report }>(`/operator/apply/reports/${period}/build`)).data.report;
  },
  async decideFinding(period: string, id: string, decision: 'accept' | 'reject'): Promise<Report> {
    return (await apiClient.post<{ report: Report }>(`/operator/apply/reports/${period}/findings/decision`, { id, decision })).data.report;
  },
  async decideReview(id: string, decision: 'agree' | 'disagree'): Promise<void> {
    await apiClient.post(`/operator/apply/reviews/${id}/decision`, { decision, note: null });
  },
  async signOff(period: string, note: string | null): Promise<Report> {
    return (await apiClient.post<{ report: Report }>(`/operator/apply/reports/${period}/sign-off`, { note })).data.report;
  },
  async brakes(): Promise<Brake[]> {
    return (await apiClient.get<{ brakes: Brake[] }>('/operator/apply/brakes')).data.brakes;
  },
  async releaseBrake(scope: string): Promise<void> {
    await apiClient.post('/operator/apply/brakes/release', { scope });
  },
  async weeklyDraft(end: string): Promise<{ subject: string; text: string }> {
    return (await apiClient.get<{ draft: { subject: string; text: string } }>(`/operator/apply/weekly-email`, { params: { end } })).data.draft;
  },
};

/** The server's message, for buttons that can be refused (e.g. not an admin). */
export function errorText(err: unknown): string {
  const data = (err as { response?: { data?: { message?: string } } }).response?.data;
  return data?.message ?? (err instanceof Error ? err.message : 'Something went wrong.');
}
