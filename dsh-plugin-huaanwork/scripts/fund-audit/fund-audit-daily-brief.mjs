#!/usr/bin/env node
// Daily disclosure-period audit brief. Renders the real #12 payload fields
// without inventing metrics; output is clipped tail-safely to 24 KiB.
import { describeError, getJson, printStatus, renderDailyBrief, writeOutput } from './fund-audit-script-common.mjs'

printStatus()
try {
  const brief = await getJson('/api/v1/integration/brief/daily')
  writeOutput(renderDailyBrief(brief))
} catch (error) {
  process.stderr.write(`披露期每日审核简报异常：${describeError(error)}\n`)
  process.exitCode = 1
}
