/**
 * 知识库视觉转写设置解析（M2-2 Task 1，规格 §6.2–§6.3）。
 *
 * `knowledge_vision_model_id` 为空时自动跟随「当前激活且 `supports_vision ===
 * true` 的模型」；显式 id 只认同时满足「条目存在」与「`supports_vision ===
 * true`」的模型，任一不满足一律关闭视觉转写，绝不静默回落到普通文本模型。
 * 启用时 `visionModelId` 取解析出的条目 id（自动跟随亦同），保证
 * `extract_config_hash` 的「视觉模型标识」输入随实际转写模型变化。
 *
 * 配置指纹**直接委托** `./extractors/extract-config.ts` 的
 * `computeExtractConfigHash`（唯一指纹函数，绝不另起平行哈希）；
 * `MAX_VISION_PDF_PAGES` 直接取自 `./types.ts`，不重复定义。
 *
 * 本文件会被 Worker / 测试以 `.ts` 源码直接加载（Node type-stripping），
 * 因此不得使用 `enum`、构造器参数属性或 `namespace`；纯类型导入必须写
 * `import type`，相对导入保留 `.ts` 后缀。
 */

import type { AppSettings } from '../settings.ts'
import { computeExtractConfigHash } from './extractors/extract-config.ts'
import { MAX_VISION_PDF_PAGES } from './types.ts'

export interface ResolvedVisionConfig {
  readonly enabled: boolean
  readonly visionModelId: string
  readonly endpoint?: {
    readonly id: string
    readonly base_url: string
    readonly model: string
    readonly api_key: string
  }
}

/** 按设置解析生效的视觉模型；失效 id / 不支持视觉 / 无条目均关闭（fail-closed）。 */
export function resolveVisionModel(settings: AppSettings): ResolvedVisionConfig {
  const configuredId = settings.knowledge_vision_model_id
  const candidate =
    configuredId === ''
      ? settings.models.find((entry) => entry.id === settings.active_model_id)
      : settings.models.find((entry) => entry.id === configuredId)
  if (candidate === undefined || candidate.supports_vision !== true) {
    return { enabled: false, visionModelId: '' }
  }
  return {
    enabled: true,
    visionModelId: candidate.id,
    endpoint: {
      id: candidate.id,
      base_url: candidate.base_url,
      model: candidate.model,
      api_key: candidate.api_key,
    },
  }
}

/** 由设置推导当前 `extract_config_hash`：复用唯一指纹函数，仅做 settings → 选项映射。 */
export function computeSettingsExtractConfigHash(
  settings: AppSettings,
  maxVisionPdfPages: number = MAX_VISION_PDF_PAGES,
): string {
  const resolved = resolveVisionModel(settings)
  return computeExtractConfigHash({
    visionEnabled: resolved.enabled,
    visionModelId: resolved.visionModelId,
    maxVisionPdfPages,
  })
}
