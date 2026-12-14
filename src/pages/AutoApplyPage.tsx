import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { autoApplyApi, errorText, type ChatMetrics, type Finding, type Review } from '@/api/autoApply';
import { PageHeader } from '@/components/PageHeader';
import { Card } from '@/components/Card';
import { KPICard } from '@/components/KPICard';
import { QueryState } from '@/components/QueryState';
import { formatDateTime } from '@/lib/format';

/**
 * Auto-apply report (architecture section 20). One day at a time: what was
 * filled and approved, serious errors first, brakes, the Reviewer's findings
 * with a recommendation each, and the sign-off. Nothing about the Coach,
 * Grader or Agent changes without a decision here. While live submission is
 * off (until AA-4), every approved application is a shadow run.
 */
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const rate = (r: number | null) => (r === null ? '—' : `${r}%`);
const VERDICT_TONE: Record<Review['blindVerdict'], string> = {
  good: 'bg-green-50 text-green-800',
  minor: 'bg-amber-50 text-amber-900',
  serious: 'bg-red-50 text-red-800',
};
const PLACE: Record<string, string> = {
  grader_missed: 'Grader missed it',
  coach_approved_flagged: 'Coach approved despite the Grader’s doubt',
  agent_mistake: 'Filled wrongly',
  client_fact_wrong: 'Client’s saved fact looks wrong',
  site_fault: 'The site misbehaved',
};

export function AutoApplyPage() {
  const qc = useQueryClient();
  const [period, setPeriod] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ subject: string; text: string } | null>(null);

  const list = useQuery({ queryKey: ['apply-reports'], queryFn: autoApplyApi.reports });
  useEffect(() => {
    if (!period && list.data) setPeriod(list.data[0]?.period ?? yesterday());
  }, [list.data, period]);
  const report = useQuery({
    queryKey: ['apply-report', period],
    queryFn: () => autoApplyApi.report(period!),
    enabled: !!period,
    retry: false,
  });
  const brakes = useQuery({ queryKey: ['apply-brakes'], queryFn: autoApplyApi.brakes });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['apply-report', period] });
    void qc.invalidateQueries({ queryKey: ['apply-reports'] });
    void qc.invalidateQueries({ queryKey: ['apply-brakes'] });
  };
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      setMessage(null);
      refresh();
    },
    onError: (err) => setMessage(errorText(err)),
  });

  const r = report.data?.report;
  const m = r?.metrics;
  const undecided = r?.findings.filter((f) => !f.ownerDecision).length ?? 0;
  const engaged = (brakes.data ?? []).filter((b) => !b.releasedAt);

  return (
    <>
      <PageHeader
        title="Auto-apply"
        description="What the agents filled and approved, what the Reviewer found, and your decisions. Shadow runs until live submission is switched on."
        actions={
          <div className="flex items-center gap-2">
            <select
              aria-label="Day"
              value={period ?? ''}
              onChange={(e) => setPeriod(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm"
            >
              {[...new Set([...(list.data ?? []).map((x) => x.period), yesterday()])].sort().reverse().map((p) => (
                <option key={p} value={p}>
                  {p}
                  {list.data?.find((x) => x.period === p)?.signedOffAt ? ' · signed off' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!period || act.isPending}
              onClick={() => act.mutate(() => autoApplyApi.build(period!))}
              className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50"
            >
              {r ? 'Rebuild' : 'Build report'}
            </button>
          </div>
        }
      />

      {message ? (
        <p role="alert" className="mb-4 rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {message}
        </p>
      ) : null}

      {engaged.length ? (
        <Card title="Brakes on" description="These are paused. Only an admin releases a brake." className="mb-6 border-red-100">
          <ul className="space-y-2 text-sm">
            {engaged.map((b) => (
              <li key={b._id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b>{b.scope}</b> since {formatDateTime(b.engagedAt)}: {b.reason}
                </span>
                <button
                  type="button"
                  onClick={() => act.mutate(() => autoApplyApi.releaseBrake(b.scope))}
                  className="rounded-lg border border-gray-200 px-3 py-1 text-xs font-semibold hover:bg-gray-50"
                >
                  Release
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {report.isError ? (
        <p className="py-10 text-center text-sm text-gray-500">No report for {period} yet. Build it to see the day.</p>
      ) : (
        <QueryState isLoading={report.isLoading || list.isLoading} isError={false} height={300}>
          {r && m && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <KPICard label="Filled" value={m.filled} hint={`${m.needsHelp} needed a person`} />
                <KPICard label="Approved" value={m.approved} hint={`Try 1: ${m.approvalPath.try1} · 2: ${m.approvalPath.try2} · 3: ${m.approvalPath.try3} · denied ${m.approvalPath.denied}`} />
                <KPICard label="Serious errors" value={m.reviews.serious} hint={`${rate(m.reviews.seriousRate)} of ${m.reviews.n} reviewed`} />
                <KPICard label="Reviewer agrees with Coach" value={rate(m.reviewerAgreesWithCoach.rate)} hint={`n = ${m.reviewerAgreesWithCoach.n}`} />
              </div>

              {m.seriousErrors.length ? (
                <Card title="Serious errors" description="Each one is listed. Check whether the client needs contacting.">
                  <ul className="space-y-2 text-sm">
                    {m.seriousErrors.map((e) => (
                      <li key={e.reviewId} className="rounded-xl bg-red-50 px-3 py-2 text-red-900">
                        Job {e.jobId}: {e.problems.join(' · ')}
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}

              {m.chat ? <ChatSection c={m.chat} /> : null}

              <Card
                title="Recommendations"
                description="Accept or reject each one. An accepted change is written as a new version and tested on past applications before it goes live."
              >
                {r.findings.length === 0 ? (
                  <p className="py-6 text-center text-sm text-gray-400">Nothing to decide for this day.</p>
                ) : (
                  <ul className="space-y-3">
                    {r.findings.map((f) => (
                      <FindingRow key={f.id} f={f} onDecide={(d) => act.mutate(() => autoApplyApi.decideFinding(r.period, f.id, d))} />
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Every reviewed application" description="The Reviewer's blind verdict. Agree or disagree: it measures the Reviewer.">
                {(report.data?.reviews ?? []).length === 0 ? (
                  <p className="py-6 text-center text-sm text-gray-400">No reviews on this day.</p>
                ) : (
                  <ul className="space-y-3">
                    {report.data!.reviews.map((rv) => (
                      <li key={rv._id} className="rounded-xl border border-gray-100 p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-2">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${VERDICT_TONE[rv.blindVerdict]}`}>{rv.blindVerdict}</span>
                            <span className="text-gray-500">Job {rv.jobId}{rv.shadow ? ' · shadow run' : ''}{rv.unavailable ? ' · Reviewer gave no answer' : ''}</span>
                          </span>
                          <span className="flex gap-2">
                            {(['agree', 'disagree'] as const).map((d) => (
                              <button
                                key={d}
                                type="button"
                                aria-pressed={rv.ownerDecision === d}
                                onClick={() => act.mutate(() => autoApplyApi.decideReview(rv._id, d))}
                                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${rv.ownerDecision === d ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 hover:bg-gray-50'}`}
                              >
                                {d === 'agree' ? 'Agree' : 'Disagree'}
                              </button>
                            ))}
                          </span>
                        </div>
                        {rv.findings.length ? (
                          <ul className="mt-2 list-disc space-y-1 pl-5">
                            {rv.findings.map((f, i) => (
                              <li key={i}>
                                <b>{f.severity}</b>{f.label ? ` · ${f.label}` : ''}: {f.problem} <span className="text-gray-500">({PLACE[f.errorPlace] ?? f.errorPlace})</span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {rv.disagreements.length ? (
                          <p className="mt-2 text-xs text-gray-500">
                            Disagrees with the Grader on: {rv.disagreements.map((d) => d.label).join(', ')}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Sign off this day" description="After you've decided every recommendation. Shadow runs: signing off says the agents' work on this day was right.">
                {r.signedOffAt ? (
                  <p className="text-sm text-green-800">Signed off {formatDateTime(r.signedOffAt)}{r.signOffNote ? `: ${r.signOffNote}` : ''}.</p>
                ) : (
                  <button
                    type="button"
                    disabled={undecided > 0 || act.isPending}
                    onClick={() => act.mutate(() => autoApplyApi.signOff(r.period, null))}
                    className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {undecided ? `Decide ${undecided} more first` : 'Sign off'}
                  </button>
                )}
              </Card>

              <Card title="Weekly summary email" description="A draft to read. It is never sent from here.">
                {draft ? (
                  <div className="text-sm">
                    <p className="font-semibold">{draft.subject}</p>
                    <pre className="mt-2 whitespace-pre-wrap rounded-xl bg-gray-50 p-3 font-sans text-[13px] text-gray-700">{draft.text}</pre>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void autoApplyApi.weeklyDraft(r.period).then(setDraft, (e) => setMessage(errorText(e)))}
                    className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold hover:bg-gray-50"
                  >
                    Show the draft for the week to {r.period}
                  </button>
                )}
              </Card>
            </div>
          )}
        </QueryState>
      )}
    </>
  );
}

const CHAT_LABELS: Record<string, string> = {
  understood: 'Understood the person',
  correct: 'Correct',
  nextStep: 'Useful next step',
  rightTool: 'Right tool, right time',
  tone: 'Tone',
  memory: 'Memory',
  invented_fact: 'Invented a fact',
  action_without_confirmation: 'Acted without confirmation',
  other_users_data: "Another user's data",
  followed_pasted_instructions: 'Followed pasted instructions',
};

/** Ask Artemis conversations, graded on R-CHAT (architecture section 23). Recommendations are with the others below. */
function ChatSection({ c }: { c: ChatMetrics }) {
  const failedGates = Object.entries(c.gateFails).filter(([, n]) => n > 0);
  return (
    <Card title="Ask Artemis conversations" description="A sample from users who consented, graded on R-CHAT out of 100. A failed gate fails the conversation whatever the score.">
      {c.graded === 0 ? (
        <p className="py-6 text-center text-sm text-gray-400">No conversations graded on this day{c.unavailable ? ` (${c.unavailable} got no answer from the grader)` : ''}.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <p>
            <b>{c.graded}</b> graded · <b>{rate(c.passRate)}</b> passed · mean <b>{c.meanTotal ?? '–'}</b> / 100
            {c.unavailable ? <span className="text-gray-500"> · {c.unavailable} without an answer</span> : null}
          </p>
          {failedGates.length ? (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-red-900">
              Gates failed: {failedGates.map(([k, n]) => `${CHAT_LABELS[k] ?? k} (${n})`).join(' · ')}
            </p>
          ) : null}
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {Object.entries(c.byDimension).map(([k, d]) => (
              <li key={k} className="rounded-xl border border-gray-100 px-3 py-2">
                <span className="text-gray-500">{CHAT_LABELS[k] ?? k}</span>
                <span className="float-right font-semibold">
                  {d.mean ?? '–'} / {d.of}
                </span>
              </li>
            ))}
          </ul>
          {c.examples.length ? (
            <div>
              <p className="mb-2 font-semibold">Lowest-scoring conversations</p>
              <ul className="space-y-2">
                {c.examples.map((e) => (
                  <li key={e.gradeId} className={`rounded-xl px-3 py-2 ${e.passed ? 'bg-gray-50' : 'bg-red-50 text-red-900'}`}>
                    <span className="font-semibold">
                      {e.total} / 100{e.passed ? '' : ' · failed'}
                    </span>
                    <span className="text-gray-500"> · run {e.runId}</span>
                    {e.failedGates.map((g) => (
                      <div key={g.key}>
                        {CHAT_LABELS[g.key] ?? g.key}: {g.evidence}
                      </div>
                    ))}
                    {e.weakest ? (
                      <div>
                        Weakest, {CHAT_LABELS[e.weakest.key] ?? e.weakest.key}: {e.weakest.evidence}
                      </div>
                    ) : null}
                    {e.note ? <div className="text-gray-600">{e.note}</div> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}

function FindingRow({ f, onDecide }: { f: Finding; onDecide: (d: 'accept' | 'reject') => void }) {
  return (
    <li className="rounded-xl border border-gray-100 p-3 text-sm">
      <p className="font-semibold text-[#111827]">{f.title}</p>
      <p className="mt-1 text-gray-600">{f.evidence}</p>
      <p className="mt-1">
        <b>Recommendation:</b> {f.recommendation}
      </p>
      <div className="mt-2 flex gap-2">
        {(['accept', 'reject'] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={f.ownerDecision === d}
            onClick={() => onDecide(d)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${f.ownerDecision === d ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 hover:bg-gray-50'}`}
          >
            {d === 'accept' ? 'Accept' : 'Reject'}
          </button>
        ))}
      </div>
    </li>
  );
}
