import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { onSidecarEvent, onSidecarExit } from "./api.ts"
import { createPluginMarketApi } from "./logic/marketApi.ts"
import { createPluginMarketController } from "./logic/pluginMarketController.ts"

export function usePluginMarket(input: {
  marketVisible: boolean
  settingsVisible: boolean
}) {
  const [controller] = useState(() => createPluginMarketController(createPluginMarketApi()))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const ownerEpoch = useRef(0)

  useEffect(() => {
    controller.setVisible(input.marketVisible, input.settingsVisible)
  }, [controller, input.marketVisible, input.settingsVisible])

  useEffect(() => {
    const epoch = ++ownerEpoch.current
    let active = true
    const disposers: Array<() => void> = []
    const register = (subscription: Promise<() => void>): void => {
      void subscription.then(dispose => {
        if (!active) {
          dispose()
          return
        }
        disposers.push(dispose)
      })
    }

    register(onSidecarExit(() => controller.connectionLost()))
    register(onSidecarEvent(event => {
      if (event.event === "sidecar/status" && event.ready) void controller.connectionReady()
    }))

    return () => {
      active = false
      for (const dispose of disposers.splice(0)) dispose()
      // StrictMode 会同步执行 setup → cleanup → setup；仅当前 owner 的最后一
      // 次 cleanup 可以在 microtask 中真正释放控制器，旧 Promise 不因此中止。
      queueMicrotask(() => {
        if (ownerEpoch.current === epoch) controller.dispose()
      })
    }
  }, [controller])

  return { snapshot, controller }
}
