import { afterAll, beforeAll, expect, it } from 'vitest'

import {
  activeCompositionContext,
  bootCompositionHost,
  createComplianceTeamScenario,
  disposeCompositionEnvironment,
  runComplianceTeamSmoke,
} from '../fixtures/expert-team/driver.ts'

// activeCompositionContext() 在未 boot 时直接抛 'expert-team composition host is not booted'，
// 故必须照既有 expert-team-composition.spec.ts 补齐生命周期，不能只写 it。
beforeAll(async () => {
  await bootCompositionHost()
}, 300_000)
afterAll(async () => {
  await disposeCompositionEnvironment()
})

it('supports dynamic MCP team execution and a markdown primary artifact', async () => {
  const scenario = await createComplianceTeamScenario(activeCompositionContext())
  const result = await runComplianceTeamSmoke(scenario, {
    executionOrder: 'dynamic',
    maxParallel: 2,
    reviewVerdicts: ['pass'],
    dualMcp: true,
    delivery: 'artifact',
  })
  expect(result.run.status).toBe('completed')
  expect(result.parentMcpToolNames).toEqual([])
  expect(result.primaryArtifactIds).toHaveLength(1)
  expect(result.artifact?.format).toBe('markdown')
}, 180_000)
