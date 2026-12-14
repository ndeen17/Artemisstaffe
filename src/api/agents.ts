import { apiClient } from '@/lib/apiClient';

/**
 * The Agents dashboard (architecture section 11): the backend's
 * /admin/learning/*. Admins and analysts read; only admins set caps (the
 * backend refuses anyone else). Nothing here carries user text.
 */
export interface Rate {
  k: number;
  n: number;
  rate: number | null;
  interval: { low: number; high: number } | null;
  needsData: boolean;
}
export interface Pct {
  underMs: number | null;
  n: number;
}
export interface Budget {
  agent: string;
  name: string;
  dailyCapUsd: number | null;
  spentTodayUsd: number;
  paused: boolean;
  updatedAt: string | null;
}
export interface AgentOverview {
  key: string;
  name: string;
  description: string;
  runs: number;
  outcomes: Record<string, number>;
  success: Rate;
  errors: Rate;
  toolErrors: Rate;
  duration: { p50: Pct; p95: Pct };
  llm: { calls: number; errors: Rate; inputTokens: number; outputTokens: number; latencyP95: Pct; unpricedCalls: number };
  costUsd: number;
  monthToDateUsd: number;
  budget: Budget | null;
  series: { date: string; runs: number; costUsd: number }[];
}
export interface Overview {
  days: number;
  computedAt: string | null;
  agents: AgentOverview[];
  queue: { oldestQueuedRunAgeMs: number | null; runsWaitingForUser: number; applicationsReadyToFill: number; oldestReadyAgeMs: number | null };
}
export interface RunRow {
  id: string;
  agent: string;
  at: string;
  status: string;
  userId: string | null;
  durationMs: number | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  facts: Record<string, string | number | boolean | null>;
  hasDetail: boolean;
}
export interface RunDetail {
  id: string;
  agent: string;
  version: string;
  status: string;
  userId: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  activeMs: number;
  turns: number;
  toolCalls: number;
  toolErrors: number;
  errorCode: string | null;
  expireAt: string | null;
  events: { at: string; type: string }[];
  steps: { kind: string; tool: string | null; chars: number; failed: boolean }[];
  modelCalls: { at: string; surface: string; model: string; inputTokens: number | null; outputTokens: number | null; latencyMs: number; ok: boolean; errorCode: string | null; costUsd: number }[];
  costUsd: number;
}
export interface Cost {
  days: number;
  totalUsd: number;
  agentsUsd: number;
  unpricedCalls: number;
  monthToDateUsd: number;
  projectedMonthUsd: number;
  byAgent: { agent: string; name: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number; unpricedCalls: number }[];
  bySurface: { surface: string; agent: string | null; calls: number; errors: Rate; inputTokens: number; outputTokens: number; costUsd: number; unpricedCalls: number; latency: { p50: Pct; p95: Pct } }[];
  series: { date: string; costUsd: number }[];
  budgets: Budget[];
  capChanges: { at: string; by: string; target: string; before: { dailyCapUsd: number | null } | null; after: { dailyCapUsd: number | null } | null }[];
}
export interface Safety {
  days: number;
  alerts: { severity: 'serious' | 'warning'; text: string }[];
  factGuard: { surface: string; n: number; clean: number; repaired: number; residual: Rate }[];
  sendGate: { byKind: { kind: string; n: number; blocked: Rate }[]; topReasons: { reason: string; n: number }[]; mode: string };
  chat: { graded: number; gateFails: Record<string, number> };
  apply: { reviewed: number; serious: Rate; brakes: { scope: string; since: string; reason: string }[] };
  consent: { users: number; consenting: number; rate: number | null };
  deletion: { built: boolean };
}
export interface AgentListItem {
  key: string;
  name: string;
  description: string;
  source: string;
}

export const agentsApi = {
  list: async () => (await apiClient.get<{ agents: AgentListItem[] }>('/admin/learning/agents')).data.agents,
  overview: async (days: number) => (await apiClient.get<Overview>('/admin/learning/overview', { params: { days } })).data,
  cost: async (days: number) => (await apiClient.get<Cost>('/admin/learning/cost', { params: { days } })).data,
  safety: async (days: number) => (await apiClient.get<Safety>('/admin/learning/safety', { params: { days } })).data,
  runs: async (q: { agent: string; status?: string; userId?: string; cursor?: string | null }) =>
    (await apiClient.get<{ items: RunRow[]; nextCursor: string | null }>('/admin/learning/runs', { params: { ...q, cursor: q.cursor ?? undefined, limit: 50 } })).data,
  run: async (agent: string, id: string) => (await apiClient.get<RunDetail>(`/admin/learning/runs/${agent}/${id}`)).data,
  setCap: async (agent: string, dailyCapUsd: number | null) => {
    await apiClient.put(`/admin/learning/budgets/${agent}`, { dailyCapUsd });
  },
};

export const usd = (n: number | null | undefined, digits = 2) =>
  n === null || n === undefined ? '—' : `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const pct = (r: Rate) => (r.needsData ? 'needs data' : r.rate === null ? '—' : `${(r.rate * 100).toFixed(1)}%`);
export const interval = (r: Rate) => (r.interval && !r.needsData ? `${(r.interval.low * 100).toFixed(0)}–${(r.interval.high * 100).toFixed(0)}%, n = ${r.n}` : `n = ${r.n}`);
export function ms(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (v < 1000) return `${Math.round(v)} ms`;
  if (v < 60_000) return `${(v / 1000).toFixed(1)} s`;
  if (v < 3_600_000) return `${Math.round(v / 60_000)} min`;
  return `${(v / 3_600_000).toFixed(1)} h`;
}
export const under = (p: Pct) => (p.n === 0 ? '—' : p.underMs === null ? 'over 30 min' : `under ${ms(p.underMs)}`);
