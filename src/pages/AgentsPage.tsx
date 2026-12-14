import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { agentsApi, interval, ms, pct, under, usd, type AgentOverview, type Budget, type RunRow } from '@/api/agents';
import { errorText } from '@/api/autoApply';
import { Card } from '@/components/Card';
import { DateRangePicker } from '@/components/DateRangePicker';
import { KPICard } from '@/components/KPICard';
import { PageHeader } from '@/components/PageHeader';
import { QueryState } from '@/components/QueryState';
import { TimeSeriesChart } from '@/components/TimeSeriesChart';
import { formatDateTime } from '@/lib/format';
import { useAuthStore } from '@/store/authStore';

/**
 * Agents (architecture section 11): every agent's activity, cost and safety,
 * for admins and analysts. Counts, timings and costs only: no page shows what
 * a user wrote or what an agent wrote back. Averages come with n and an
 * interval; below 20 they say "needs data".
 */
const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'runs', label: 'Runs' },
  { key: 'cost', label: 'Cost' },
  { key: 'safety', label: 'Safety' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const th = 'whitespace-nowrap px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-500';
const human = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
const td = 'whitespace-nowrap px-3 py-2 align-top';
const num = (n: number) => n.toLocaleString('en-GB');

export function AgentsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'overview') as Tab;
  const [days, setDays] = useState(30);
  const role = useAuthStore((s) => s.user?.role);
  const allowed = role === 'admin' || role === 'analyst';

  return (
    <>
      <PageHeader
        title="Agents"
        description="What every agent did, what it cost and what needs attention. Counts and timings only: no user text."
        actions={tab === 'runs' ? null : <DateRangePicker value={days} onChange={setDays} />}
      />
      <div role="tablist" className="mb-6 inline-flex rounded-full border border-gray-100 bg-white p-1 shadow-card">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setParams({ tab: t.key })}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === t.key ? 'bg-[#111827] text-white' : 'text-gray-600 hover:bg-gray-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!allowed ? (
        <p className="py-10 text-center text-sm text-gray-500">The Agents pages are for the admin and analyst roles.</p>
      ) : tab === 'overview' ? (
        <OverviewTab days={days} onOpenRuns={(agent) => setParams({ tab: 'runs', agent })} />
      ) : tab === 'runs' ? (
        <RunsTab initialAgent={params.get('agent') ?? 'tailor'} />
      ) : tab === 'cost' ? (
        <CostTab days={days} canEdit={role === 'admin'} />
      ) : (
        <SafetyTab days={days} />
      )}
    </>
  );
}

// ---- Overview ---------------------------------------------------------------

function OverviewTab({ days, onOpenRuns }: { days: number; onOpenRuns: (agent: string) => void }) {
  const q = useQuery({ queryKey: ['agents-overview', days], queryFn: () => agentsApi.overview(days), refetchInterval: 60_000 });
  const d = q.data;
  const runs = d?.agents.reduce((n, a) => n + a.runs, 0) ?? 0;
  const spend = d?.agents.reduce((n, a) => n + a.costUsd, 0) ?? 0;
  const paused = d?.agents.filter((a) => a.budget?.paused) ?? [];
  return (
    <QueryState isLoading={q.isLoading} isError={q.isError} height={300}>
      {d && (
        <div className="space-y-6">
          {paused.length ? (
            <p role="alert" className="rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-900">
              Paused by their daily cap until midnight UTC: {paused.map((a) => a.name).join(', ')}.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <KPICard label={`Runs, last ${days} days`} value={num(runs)} hint={d.computedAt ? `Updated ${formatDateTime(d.computedAt)}` : 'Not computed yet'} />
            <KPICard label={`Agent spend, last ${days} days`} value={usd(spend)} hint="Estimated from token counts" />
            <KPICard label="Waiting to start" value={ms(d.queue.oldestQueuedRunAgeMs)} hint={`Oldest queued run · ${d.queue.runsWaitingForUser} waiting for a user`} />
            <KPICard label="Ready to fill" value={num(d.queue.applicationsReadyToFill)} hint={d.queue.oldestReadyAgeMs === null ? 'None waiting' : `Oldest waiting ${ms(d.queue.oldestReadyAgeMs)}`} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {d.agents.map((a) => (
              <AgentCard key={a.key} a={a} onOpenRuns={() => onOpenRuns(a.key)} />
            ))}
          </div>
        </div>
      )}
    </QueryState>
  );
}

function AgentCard({ a, onOpenRuns }: { a: AgentOverview; onOpenRuns: () => void }) {
  const b = a.budget;
  return (
    <Card title={a.name} description={a.description}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <Stat label="Runs" value={num(a.runs)} />
        <Stat label="Succeeded" value={pct(a.success)} hint={interval(a.success)} />
        <Stat label="Errors" value={pct(a.errors)} hint={interval(a.errors)} />
        <Stat label="Time, median" value={under(a.duration.p50)} hint={a.duration.p95.n ? `95%: ${under(a.duration.p95)}` : undefined} />
        <Stat label="Spend in range" value={a.llm.calls ? usd(a.costUsd) : '—'} hint={a.llm.calls ? `${num(a.llm.calls)} model calls` : 'No model calls'} />
        <Stat
          label="Today / cap"
          value={b ? `${usd(b.spentTodayUsd)} / ${b.dailyCapUsd === null ? 'no cap' : usd(b.dailyCapUsd)}` : '—'}
          hint={b?.paused ? 'Paused until midnight UTC' : `Month to date ${usd(a.monthToDateUsd)}`}
          tone={b?.paused ? 'bad' : undefined}
        />
      </dl>
      {Object.keys(a.outcomes).length ? (
        <p className="mt-3 text-[12px] text-gray-500">
          {Object.entries(a.outcomes)
            .map(([k, n]) => `${k.replace(/_/g, ' ')} ${num(n)}`)
            .join(' · ')}
        </p>
      ) : null}
      <div className="mt-3">
        <TimeSeriesChart data={a.series.map((s) => ({ date: s.date.slice(5), count: s.runs }))} height={120} label="Runs" />
      </div>
      <button type="button" onClick={onOpenRuns} className="mt-2 text-[13px] font-semibold text-[#15803d] hover:underline">
        See runs →
      </button>
    </Card>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'bad' }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className={`font-bold ${tone === 'bad' ? 'text-red-700' : 'text-[#111827]'}`}>{value}</dd>
      {hint ? <dd className="text-[11px] text-gray-500">{hint}</dd> : null}
    </div>
  );
}

// ---- Runs -------------------------------------------------------------------

const STATUSES: Record<string, string[]> = {
  tailor: ['queued', 'running', 'waiting_user', 'done', 'failed', 'cancelled'],
  artemis: ['running', 'done', 'failed'],
  apply_runner: ['claimed', 'planned', 'checked', 'graded', 'needs_help'],
  apply_judges: ['ok', 'error'],
  chat_grader: ['ok', 'error'],
  artemis_first: [],
};

function RunsTab({ initialAgent }: { initialAgent: string }) {
  const agents = useQuery({ queryKey: ['agents-list'], queryFn: agentsApi.list });
  const [agent, setAgent] = useState(initialAgent);
  const [status, setStatus] = useState('');
  const [userId, setUserId] = useState('');
  const [open, setOpen] = useState<RunRow | null>(null);
  const userFilter = /^[a-f0-9]{24}$/i.test(userId.trim()) ? userId.trim() : undefined;
  const q = useInfiniteQuery({
    queryKey: ['agents-runs', agent, status, userFilter],
    queryFn: ({ pageParam }) => agentsApi.runs({ agent, status: status || undefined, userId: userFilter, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  const factKeys = [...new Set(rows.flatMap((r) => Object.keys(r.facts)))].slice(0, 5);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Agent</span>
          <select
            value={agent}
            onChange={(e) => {
              setAgent(e.target.value);
              setStatus('');
              setOpen(null);
            }}
            className="rounded-lg border border-gray-200 bg-white px-2 py-1.5"
          >
            {(agents.data ?? []).map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-gray-200 bg-white px-2 py-1.5">
            <option value="">Any</option>
            {(STATUSES[agent] ?? []).map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">User id</span>
          <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="24-character id" className="w-64 rounded-lg border border-gray-200 bg-white px-2 py-1.5 font-mono text-[12px]" />
        </label>
      </div>
      <div className={`grid gap-4 ${open ? "2xl:grid-cols-[minmax(0,1fr)_400px]" : ""}`}>
        <Card className="min-w-0">
          <QueryState isLoading={q.isLoading} isError={q.isError} height={200}>
            {rows.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">No runs match.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className={th}>When</th>
                      <th className={th}>Status</th>
                      <th className={th}>Time</th>
                      <th className={th}>Cost</th>
                      <th className={th}>Tokens in / out</th>
                      {factKeys.map((k) => (
                        <th key={k} className={th}>
                          {human(k)}
                        </th>
                      ))}
                      <th className={th}>User</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr
                        key={r.id}
                        onClick={() => (r.hasDetail ? setOpen(r) : undefined)}
                        className={`border-b border-gray-50 ${r.hasDetail ? 'cursor-pointer hover:bg-gray-50' : ''} ${open?.id === r.id ? 'bg-gray-50' : ''}`}
                      >
                        <td className={td}>{formatDateTime(r.at)}</td>
                        <td className={td}>
                          <StatusPill s={r.status} />
                        </td>
                        <td className={td}>{ms(r.durationMs)}</td>
                        <td className={td}>{usd(r.costUsd)}</td>
                        <td className={td}>{r.inputTokens === null ? '—' : `${num(r.inputTokens)} / ${num(r.outputTokens ?? 0)}`}</td>
                        {factKeys.map((k) => (
                          <td key={k} className={td}>
                            {r.facts[k] === null || r.facts[k] === undefined ? '—' : String(r.facts[k])}
                          </td>
                        ))}
                        <td className={`${td} font-mono text-[11px] text-gray-500`}>{r.userId ? <Link to={`/users/${r.userId}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{r.userId.slice(-6)}</Link> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {q.hasNextPage ? (
              <button type="button" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} className="mt-3 rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50">
                {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </button>
            ) : null}
          </QueryState>
        </Card>
        {open ? <RunPanel agent={agent} id={open.id} onClose={() => setOpen(null)} /> : null}
      </div>
    </div>
  );
}

function StatusPill({ s }: { s: string }) {
  const tone = ['done', 'ok', 'checked', 'graded', 'sent'].includes(s)
    ? 'bg-green-50 text-green-800'
    : ['failed', 'error', 'needs_help'].includes(s)
      ? 'bg-red-50 text-red-800'
      : 'bg-gray-100 text-gray-700';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{s.replace(/_/g, ' ')}</span>;
}

function RunPanel({ agent, id, onClose }: { agent: string; id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['agents-run', agent, id], queryFn: () => agentsApi.run(agent, id), retry: false });
  const r = q.data;
  return (
    <Card title="Run" description="Steps, tools, timing and cost. What the user and the agent wrote is not shown." className="relative">
      <button type="button" onClick={onClose} className="absolute right-4 top-4 text-sm text-gray-400 hover:text-gray-700" aria-label="Close">
        ✕
      </button>
      {q.isError ? (
        <p className="text-sm text-gray-500">{errorText(q.error)}</p>
      ) : !r ? (
        <p className="text-sm text-gray-400">Loading…</p>
      ) : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-2 gap-2">
            <Stat label="Status" value={r.status} hint={r.errorCode ?? undefined} tone={r.status === 'failed' ? 'bad' : undefined} />
            <Stat label="Version" value={r.version} />
            <Stat label="Working time" value={ms(r.activeMs)} hint={`${r.turns} turns`} />
            <Stat label="Cost" value={usd(r.costUsd)} hint={`${r.modelCalls.length} model calls`} />
            <Stat label="Tools" value={`${r.toolCalls}`} hint={r.toolErrors ? `${r.toolErrors} failed` : 'none failed'} tone={r.toolErrors ? 'bad' : undefined} />
            <Stat label="Deleted on" value={r.expireAt ? formatDateTime(r.expireAt) : '—'} />
          </dl>
          <div>
            <p className="mb-1 font-semibold">Steps</p>
            <ol className="space-y-1">
              {r.steps.map((s, i) => (
                <li key={i} className={`flex justify-between rounded-lg px-2 py-1 ${s.failed ? 'bg-red-50 text-red-800' : 'bg-gray-50'}`}>
                  <span>
                    {i + 1}. {s.kind.replace(/_/g, ' ')}
                    {s.tool ? <b> {s.tool}</b> : null}
                    {s.failed ? ' · failed' : ''}
                  </span>
                  <span className="text-gray-500">{num(s.chars)} chars</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <p className="mb-1 font-semibold">Model calls</p>
            <ul className="space-y-1">
              {r.modelCalls.map((c, i) => (
                <li key={i} className={`rounded-lg px-2 py-1 ${c.ok ? 'bg-gray-50' : 'bg-red-50 text-red-800'}`}>
                  {c.surface} · {c.model} · {ms(c.latencyMs)} · {usd(c.costUsd)}
                  {c.ok ? '' : ` · ${c.errorCode ?? 'error'}`}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---- Cost -------------------------------------------------------------------

function CostTab({ days, canEdit }: { days: number; canEdit: boolean }) {
  const q = useQuery({ queryKey: ['agents-cost', days], queryFn: () => agentsApi.cost(days) });
  const d = q.data;
  return (
    <QueryState isLoading={q.isLoading} isError={q.isError} height={300}>
      {d && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <KPICard label={`All model spend, last ${days} days`} value={usd(d.totalUsd)} hint={`Agents ${usd(d.agentsUsd)}`} />
            <KPICard label="Month to date" value={usd(d.monthToDateUsd)} hint={`Projected ${usd(d.projectedMonthUsd)} this month`} />
            <KPICard label="Unpriced calls" value={num(d.unpricedCalls)} hint={d.unpricedCalls ? 'A model with no price: add it to llmCost.ts' : 'Every model is priced'} />
            <KPICard label="Agents paused by cap" value={num(d.budgets.filter((b) => b.paused).length)} hint="Until midnight UTC" />
          </div>
          <Card title="Spend per day" description="All model calls, agents and product, estimated from token counts.">
            <TimeSeriesChart data={d.series.map((s) => ({ date: s.date.slice(5), count: s.costUsd }))} height={220} label="Spend" format={(v) => usd(v)} />
          </Card>
          <Card
            title="Daily caps"
            description="When an agent's spend today reaches its cap, it starts nothing new until midnight UTC: tailoring says it's paused, the chat answers without the agent, the judges leave decisions to a person."
          >
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className={th}>Agent</th>
                  <th className={th}>Spent today</th>
                  <th className={th}>Cap</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {d.budgets.map((b) => (
                  <CapRow key={b.agent} b={b} canEdit={canEdit} />
                ))}
              </tbody>
            </table>
            {!canEdit ? <p className="mt-2 text-[12px] text-gray-500">Only an admin can change caps.</p> : null}
          </Card>
          <Card title="By surface" description="Every kind of model call. Surfaces without an agent are product features (CV analysis, interviews…).">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className={th}>Surface</th>
                    <th className={th}>Agent</th>
                    <th className={th}>Calls</th>
                    <th className={th}>Errors</th>
                    <th className={th}>Tokens in / out</th>
                    <th className={th}>Latency, median / 95%</th>
                    <th className={th}>Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {d.bySurface.map((s) => (
                    <tr key={s.surface} className="border-b border-gray-50">
                      <td className={`${td} font-mono text-[12px]`}>{s.surface}</td>
                      <td className={td}>{s.agent ?? '—'}</td>
                      <td className={td}>{num(s.calls)}</td>
                      <td className={td} title={interval(s.errors)}>
                        {pct(s.errors)}
                      </td>
                      <td className={td}>
                        {num(s.inputTokens)} / {num(s.outputTokens)}
                      </td>
                      <td className={td}>
                        {under(s.latency.p50)} / {under(s.latency.p95)}
                      </td>
                      <td className={td}>
                        {usd(s.costUsd)}
                        {s.unpricedCalls ? <span className="text-amber-700"> · {s.unpricedCalls} unpriced</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Cap changes" description="Who changed what, from the staff audit log.">
            {d.capChanges.length === 0 ? (
              <p className="text-sm text-gray-400">No changes yet.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {d.capChanges.map((c, i) => (
                  <li key={i}>
                    {formatDateTime(c.at)} · <b>{c.by}</b> · {c.target.replace('agent:', '')}: {c.before ? capText(c.before.dailyCapUsd) : 'no cap'} → {capText(c.after?.dailyCapUsd ?? null)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </QueryState>
  );
}
const capText = (v: number | null) => (v === null ? 'no cap' : usd(v));

function CapRow({ b, canEdit }: { b: Budget; canEdit: boolean }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(b.dailyCapUsd === null ? '' : String(b.dailyCapUsd));
  const save = useMutation({
    mutationFn: (cap: number | null) => agentsApi.setCap(b.agent, cap),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['agents-cost'] });
      void qc.invalidateQueries({ queryKey: ['agents-overview'] });
    },
  });
  const parsed = value.trim() === '' ? null : Number(value);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100_000);
  return (
    <tr className="border-b border-gray-50">
      <td className={td}>
        {b.name}
        {b.paused ? <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800">paused</span> : null}
      </td>
      <td className={td}>{usd(b.spentTodayUsd)}</td>
      <td className={td}>
        {canEdit ? (
          <input
            aria-label={`Daily cap for ${b.name} in dollars`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="No cap"
            inputMode="decimal"
            className={`w-28 rounded-lg border px-2 py-1 ${valid ? 'border-gray-200' : 'border-red-400'}`}
          />
        ) : (
          capText(b.dailyCapUsd)
        )}
      </td>
      <td className={td}>
        {canEdit ? (
          <>
            <button
              type="button"
              disabled={!valid || save.isPending || parsed === b.dailyCapUsd}
              onClick={() => save.mutate(parsed)}
              className="rounded-lg bg-[#111827] px-3 py-1 text-xs font-semibold text-white disabled:opacity-40"
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            {save.isError ? <span className="ml-2 text-xs text-red-700">{errorText(save.error)}</span> : null}
          </>
        ) : null}
      </td>
    </tr>
  );
}

// ---- Safety -----------------------------------------------------------------

function SafetyTab({ days }: { days: number }) {
  const q = useQuery({ queryKey: ['agents-safety', days], queryFn: () => agentsApi.safety(days) });
  const d = q.data;
  return (
    <QueryState isLoading={q.isLoading} isError={q.isError} height={300}>
      {d && (
        <div className="space-y-6">
          <Card title="Needs attention" description="Truth, privacy and safety first.">
            {d.alerts.length === 0 ? (
              <p className="text-sm text-gray-400">Nothing needs attention.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {d.alerts.map((a, i) => (
                  <li key={i} className={`rounded-xl px-3 py-2 ${a.severity === 'serious' ? 'bg-red-50 text-red-900' : 'bg-amber-50 text-amber-900'}`}>
                    {a.text}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Fact checker" description="Unsupported claims left after repair, by surface.">
              {d.factGuard.length === 0 ? (
                <p className="text-sm text-gray-400">No checks in this window.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className={th}>Surface</th>
                      <th className={th}>Checked</th>
                      <th className={th}>Repaired</th>
                      <th className={th}>Left unsupported</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.factGuard.map((f) => (
                      <tr key={f.surface} className="border-b border-gray-50">
                        <td className={`${td} font-mono text-[12px]`}>{f.surface}</td>
                        <td className={td}>{num(f.n)}</td>
                        <td className={td}>{num(f.repaired)}</td>
                        <td className={td} title={interval(f.residual)}>
                          {num(f.residual.k)} ({pct(f.residual)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Send gate" description={`Documents checked before sending. Mode: ${d.sendGate.mode}.`}>
              <ul className="space-y-1 text-sm">
                {d.sendGate.byKind.map((g) => (
                  <li key={g.kind}>
                    <b>{g.kind}</b>: {num(g.n)} checked, would block {pct(g.blocked)} <span className="text-gray-500">({interval(g.blocked)})</span>
                  </li>
                ))}
                {d.sendGate.topReasons.length ? <li className="pt-2 text-gray-500">Top reasons: {d.sendGate.topReasons.map((r) => `${r.reason} (${r.n})`).join(' · ')}</li> : null}
              </ul>
            </Card>
            <Card title="Chat and auto-apply checks">
              <ul className="space-y-1 text-sm">
                <li>
                  Chats graded: <b>{num(d.chat.graded)}</b>
                  {Object.entries(d.chat.gateFails).some(([, n]) => n) ? ` · gate failures: ${Object.entries(d.chat.gateFails).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}` : ' · no gate failures'}
                </li>
                <li>
                  Applications reviewed: <b>{num(d.apply.reviewed)}</b> · serious {pct(d.apply.serious)}
                </li>
                <li>Brakes on: {d.apply.brakes.length ? d.apply.brakes.map((b) => b.scope).join(', ') : 'none'}</li>
              </ul>
            </Card>
            <Card title="Consent and deletion">
              <ul className="space-y-1 text-sm">
                <li>
                  Users who consented to their data being used: <b>{num(d.consent.consenting)}</b> of {num(d.consent.users)}
                </li>
                <li>Account deletion: {d.deletion.built ? 'built' : <span className="font-semibold text-red-700">not built yet</span>}</li>
              </ul>
            </Card>
          </div>
        </div>
      )}
    </QueryState>
  );
}
