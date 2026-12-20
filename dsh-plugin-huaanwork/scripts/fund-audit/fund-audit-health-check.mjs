#!/usr/bin/env node
// Hourly health check for the fund audit integration. Standalone ESM: resolves
// credentials via FUND_AUDIT_CLIENT_CONFIG, .profile-root, or the default path.
import { describeError, getJson, printStatus } from './fund-audit-script-common.mjs'

printStatus()
try {
  const health = await getJson('/api/v1/integration/health')
  if (!health || typeof health !== 'object' || Array.isArray(health)) throw new Error('健康检查响应格式无效')
  const failures = []
  if (health.llm_mode !== 'zero_llm') failures.push('服务端未处于零 LLM 模式')
  if (health.ufa_rules_count === 0) failures.push('UFA 规则数为 0')
  if (health.scanner_configured === true && health.scanner_running !== true) failures.push('扫描器未运行或状态停滞')
  if (failures.length) {
    console.error(`基金规则引擎巡检异常：${failures.join('；')}`)
    process.exitCode = 1
  } else {
    console.log('基金规则引擎巡检正常')
  }
} catch (error) {
  process.stderr.write(`基金规则引擎巡检异常：${describeError(error)}\n`)
  process.exitCode = 1
}
