/**
 * OS 权限被动检测与系统设置跳转。
 * 边界约束：本文件静态导入 `'electron'`，只允许在 Electron Main 进程引用；
 * Host 进程与无头测试绝不直接 import 本模块，统一走 `OsObserverRuntime` 桥接。
 */
import { createRequire } from 'node:module'
import { shell, systemPreferences } from 'electron'

export const WINDOWS_UIPI_NOTE =
  '受 Windows UIPI 保护，管理员提权窗口的操作将自动跳过，不会弹窗或报错。'

export type OsPermissionProbeDeps = {
  preflightListenEventAccess?: () => boolean
}

function preflightDarwinInputMonitoring(): boolean {
  try {
    const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi').default
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    // 仅调用被动 Preflight（绝不调用 CGRequestListenEventAccess 触发弹窗）。
    const preflight = cg.func('bool CGPreflightListenEventAccess()')
    return Boolean(preflight())
  } catch {
    // 探测失败一律 fail-closed 视为未授权，避免静默误启动全局钩子。
    return false
  }
}

function isDarwinAxTrusted(): boolean {
  try {
    // 第二个参数必须恒为 false：被动查询，绝不弹辅助功能授权框。
    return Boolean(systemPreferences.isTrustedAccessibilityClient(false))
  } catch {
    return false
  }
}

export function probeOsPermissions(
  platform: NodeJS.Platform = process.platform,
  deps?: OsPermissionProbeDeps,
): {
  supported: boolean
  tccGranted: boolean
  detail?: string
} {
  if (platform === 'darwin') {
    const axTrusted = isDarwinAxTrusted()
    let listenTrusted = false
    try {
      listenTrusted = (deps?.preflightListenEventAccess ?? preflightDarwinInputMonitoring)()
    } catch {
      listenTrusted = false
    }
    return {
      supported: true,
      tccGranted: axTrusted && listenTrusted,
      ...(!axTrusted || !listenTrusted
        ? { detail: '需要授予“辅助功能”与“输入监控”权限以启用系统级操作模式监测。' }
        : {}),
    }
  }
  if (platform === 'win32') {
    return { supported: true, tccGranted: true, detail: WINDOWS_UIPI_NOTE }
  }
  return { supported: false, tccGranted: false }
}

export async function openOsPermissionSettings(
  platform: NodeJS.Platform = process.platform,
): Promise<{ opened: boolean; detail?: string }> {
  if (platform === 'darwin') {
    const axTrusted = isDarwinAxTrusted()
    const url = axTrusted
      ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent'
      : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
    try {
      await shell.openExternal(url)
      return { opened: true }
    } catch {
      return { opened: false, detail: '无法打开系统权限设置页面。' }
    }
  }
  if (platform === 'win32') {
    return { opened: false, detail: WINDOWS_UIPI_NOTE }
  }
  return { opened: false, detail: '当前平台暂不支持系统级操作监测。' }
}
