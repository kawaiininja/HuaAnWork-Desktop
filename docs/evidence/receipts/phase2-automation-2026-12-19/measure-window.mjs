// Committed evidence probe (phase2 Task 7 wave b): re-measure the 50-line run window.
// Usage: DSH_HOME=... node measure-window.mjs [label]
// Reads only the host-written files; never writes. Prints one JSON object.
import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
const P = join(process.env.DSH_HOME, 'profiles', 'desktop')
const INSP = 'c13a757b-7d5b-4186-b821-776c8fe9a3d0'
const DAILY = '4ce2f925-679f-45bc-bacc-8ea8b4812601'
const SHORT_START = 1797680594696 // wave a: cron '* * * * *' switch, 19:43:14 +0800
const FIRST_RUN_ID = '66cf7ac2-9855-4282-8261-b8e951399c62' // wave a first real schedule run
const FIRST_SCHEDULE_STARTED_AT = 1797680692182 // same run, startedAt (wave a pin)
const at = Date.now()
const local = (ms) => new Date(ms).toString()
const tally = (rows, key) => rows.reduce((m, r) => ((m[r[key]] = (m[r[key]] || 0) + 1), m), {})
const readRuns = (id) => {
  const f = join(P, 'automations', `${id}.runs.jsonl`)
  const raw = readFileSync(f, 'utf8')
  const lines = raw.split('\n').filter((l) => l.length > 0)
  return { file: f, bytes: Buffer.byteLength(raw), mtimeMs: statSync(f).mtimeMs, lines, rows: lines.map((l) => JSON.parse(l)) }
}
const ins = readRuns(INSP)
const r = ins.rows
const deltas = r.slice(1).map((x, i) => x.startedAt - r[i].startedAt)
const daily = readRuns(DAILY)
const store = JSON.parse(readFileSync(join(P, 'automations.json'), 'utf8'))
const pick = (a) => ({ id: a.id, name: a.name, kind: a.kind, schedule: a.schedule, enabled: a.enabled, createdAt: a.createdAt, nextRunAt: a.nextRunAt, nextRunAtLocal: a.nextRunAt == null ? null : local(a.nextRunAt), lastStatus: a.lastStatus, lastRunAt: a.lastRunAt, command: a.command })
const errRow = daily.rows.find((x) => x.status === 'error')
console.log(JSON.stringify({
  label: process.argv[2] || null,
  acquiredAt: at, acquiredAtLocal: local(at), acquiredAtIso: new Date(at).toISOString(),
  shortPeriodStart: SHORT_START, shortPeriodStartLocal: local(SHORT_START),
  inspection: {
    file: ins.file, bytes: ins.bytes, fileMtimeMs: ins.mtimeMs, fileMtimeLocal: local(ins.mtimeMs),
    raw_line_count: ins.lines.length, total_rows: r.length,
    explicit_trigger_schedule_lines: ins.lines.filter((l) => l.includes('"trigger":"schedule"')).length,
    trigger_counts: tally(r, 'trigger'), status_counts: tally(r, 'status'),
    schedule_and_ok: r.filter((x) => x.trigger === 'schedule' && x.status === 'ok').length,
    manual_rows: r.filter((x) => x.trigger === 'manual').length,
    catchup_rows: r.filter((x) => x.trigger === 'catchup').length,
    missed_rows: r.filter((x) => /missed|未运行|错过/.test(String(x.output || ''))).length,
    first_startedAt: r[0].startedAt, first_startedAtLocal: local(r[0].startedAt), first_runId: r[0].runId,
    last_startedAt: r.at(-1).startedAt, last_startedAtLocal: local(r.at(-1).startedAt), last_runId: r.at(-1).runId,
    retained_span_ms: r.at(-1).startedAt - r[0].startedAt,
    retained_span_min: +((r.at(-1).startedAt - r[0].startedAt) / 60000).toFixed(3),
    elapsed_since_short_start_ms: at - SHORT_START,
    elapsed_since_short_start_min: +((at - SHORT_START) / 60000).toFixed(3),
    elapsed_since_first_retained_ms: at - r[0].startedAt,
    // Upper bound only: valid while the 1-minute cron was actually running. After the
    // restore to hourly it overcounts, so use cron_run_count_estimate_inclusive instead.
    implied_runs_at_1min_cadence: Math.floor((at - SHORT_START) / 60000),
    first_ever_schedule_startedAt: FIRST_SCHEDULE_STARTED_AT,
    cron_span_first_to_last_ms: r.at(-1).startedAt - FIRST_SCHEDULE_STARTED_AT,
    cron_run_count_estimate_inclusive: Math.round((r.at(-1).startedAt - FIRST_SCHEDULE_STARTED_AT) / 60000) + 1,
    startedAt_delta_ms: { min: Math.min(...deltas), max: Math.max(...deltas), distinct: [...new Set(deltas)].sort((a, b) => a - b) },
    wave_a_first_run_still_retained: r.some((x) => x.runId === FIRST_RUN_ID),
    all_ok_true: r.every((x) => x.ok === true),
    // Key-order census: appendRun rewrites the whole file through the read-side normalizer
    // (stores.ts:633 strips status/trigger then re-appends them), so only the newest row
    // still carries the writer's literal order (automations-host.ts:632-640).
    key_order_census: Object.entries(r.reduce((m, x, i) => {
      const k = Object.keys(x).join(',')
      ;(m[k] = m[k] || []).push(i + 1)
      return m
    }, {})).map(([order, at]) => ({ order, count: at.length, firstLine: at[0], lastLine: at.at(-1) })),
    newest_row_verbatim: ins.lines.at(-1),
  },
  daily: {
    file: daily.file, raw_line_count: daily.lines.length, trigger_counts: tally(daily.rows, 'trigger'), status_counts: tally(daily.rows, 'status'),
    rows: daily.rows.map((x) => ({ runId: x.runId, startedAt: x.startedAt, startedAtLocal: local(x.startedAt), status: x.status, trigger: x.trigger, ok: x.ok, durationMs: x.durationMs, outputChars: String(x.output || '').length })),
    error_row_output_verbatim: errRow ? errRow.output : null,
  },
  automations_dir_entries: readdirSync(join(P, 'automations')).sort(),
  disk_automations: (store.automations || []).map(pick),
}, null, 1))