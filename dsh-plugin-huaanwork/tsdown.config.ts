import { defineConfig } from 'tsdown'

const PACKAGE_NAME = 'dsh-plugin-huaanwork'

export default defineConfig([
  {
    name: PACKAGE_NAME,
    entry: {
      index: 'src/index.ts',
      'module-resolution': 'src/module-resolution.ts',
      webserver: 'src/webserver.ts',
      profile: 'src/profile.ts',
      'profile-manager': 'src/profile-manager.ts',
      'profile-service': 'src/profile-service.ts',
      'profile-context': 'src/profile-context.ts',
      'desktop-plugins': 'src/desktop-plugins.ts',
      pnpm: 'src/pnpm.ts',
      profiles: 'src/profiles.ts',
      diagnostics: 'src/diagnostics.ts',
      notifications: 'src/notifications.ts',
      'diagnostic-export-worker': 'src/diagnostic-export-worker.ts',
      // 内部构建 entry：真实 Electron 探针直接加载同一生产 guard，不新增 package export。
      'artifact-frame-guard': 'src/artifact-frame-guard.ts',
      'packaged-runtime-smoke': 'src/packaged-runtime-smoke.ts',
      runtime: 'src/runtime.ts',
      'electron-runtime': 'src/electron-runtime.ts',
      'desktop-runtime-environment': 'src/desktop-runtime-environment.ts',
      'desktop-terminal': 'src/desktop-terminal.ts',
      'desktop-cli': 'src/desktop-cli.ts',
      terminal: 'src/terminal.ts',
      'update-checker': 'src/update-checker.ts',
      'update-download': 'src/update-download.ts',
      updates: 'src/updates.ts',
      'windows-pwsh-sandbox': 'src/windows-pwsh-sandbox.ts',
      'windows-acl-runner': 'src/windows-acl-runner.ts',
      main: 'src/main.ts',
      'host-process-entry': 'src/host-process-entry.ts',
      'huaanwork-guardrails/policy': 'src/huaanwork-guardrails/policy.ts',
      'huaanwork-guardrails/approval': 'src/huaanwork-guardrails/approval.ts',
      'huaanwork-guardrails/limits': 'src/huaanwork-guardrails/limits.ts',
      'huaanwork-guardrails/sandbox-cwd': 'src/huaanwork-guardrails/sandbox-cwd.ts',
      'huaanwork-guardrails/present-as': 'src/huaanwork-guardrails/present-as.ts',
      'huaanwork-guardrails/route-tool-plugin': 'src/huaanwork-guardrails/route-tool-plugin.ts',
      'huaanwork-guardrails/question-answerer': 'src/huaanwork-guardrails/question-answerer.ts',
      'huaanwork-guardrails/model': 'src/huaanwork-guardrails/huaanwork-model.ts',
      'huaanwork-guardrails/thinking-prompt': 'src/huaanwork-guardrails/thinking-prompt.ts',
      'huaanwork-guardrails/knowledge-prompt': 'src/huaanwork-guardrails/knowledge-prompt.ts',
      'huaanwork-guardrails/git': 'src/huaanwork-guardrails/git.ts',
      'huaanwork-guardrails/web': 'src/huaanwork-guardrails/web.ts',
      'huaanwork-guardrails/skills': 'src/huaanwork-guardrails/skills.ts',
      'huaanwork-guardrails/agent-tool': 'src/huaanwork-guardrails/agent-tool.ts',
      'huaanwork-guardrails/agent-mcp': 'src/huaanwork-guardrails/agent-mcp.ts',
      'huaanwork-guardrails/bridge': 'src/huaanwork-guardrails/bridge.ts',
      'huaanwork-host/index': 'src/huaanwork-host/index.ts',
      'huaanwork-host/gates': 'src/huaanwork-host/gates.ts',
      // M1-1：知识库 Worker 入口只经 URL 拉起，不进 exports map。
      'huaanwork-host/knowledge/storage-worker': 'src/huaanwork-host/knowledge/storage-worker.ts',
      'huaanwork-host/knowledge/extraction-worker': 'src/huaanwork-host/knowledge/extraction-worker.ts',
      // M5 Task 3:占位 entry(Task 4 落 wrapper 消费面本体);
      // exports map 的 ./huaanwork-market 指向本产物,占位保证 build/closure 不空转。
      'huaanwork-host/market/index': 'src/huaanwork-host/market/index.ts',
      // 自动技能发现 OS 级观察独立 utilityProcess 入口：由 Electron Main 经 resolveOsObserverWorkerPath() 返回的路径字符串拉起。
      'os-observer/os-observer-worker': 'src/os-observer/os-observer-worker.ts',
    },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    sourcemap: true,
    external: ['uiohook-napi'],
    deps: {
      // 这些包导出原始 TypeScript,只能随构建内联,不能留作运行期外部依赖。
      // 显式声明后,即使它们日后移入 dependencies 也不会被静默外置;
      // 打包边界由 scripts/huaanwork-verify-bundled-runtime.mjs 与
      // scripts/verify-licenses.mjs 的 bundled 闭包共同钉住。
      alwaysBundle: [
        '@huaanwork/agent-package-format',
        '@huaanwork/catalog-signing',
        '@huaanwork/policy',
        '@huaanwork/skill-format',
      ],
    },
  },
  {
    name: `${PACKAGE_NAME}/bin`,
    entry: { bin: 'src/bin.ts' },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    sourcemap: true,
    outputOptions: {
      banner: '#!/usr/bin/env node',
    },
  },
  {
    name: `${PACKAGE_NAME}/preload`,
    entry: { preload: 'src/preload.ts', 'compatibility-preload': 'src/compatibility-preload.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'node',
    target: 'es2022',
    fixedExtension: false,
    dts: false,
    clean: false,
    sourcemap: true,
    external: ['electron'],
    outputOptions: {
      entryFileNames: '[name].cjs',
    },
  },
  {
    // 知识库视觉离屏渲染页内运行时:注入零出网 about:blank 窗口的独立 IIFE。
    // 不得并入上面的 Node ESM 段:pdfjs 必须整体内联且产物零 import/export。
    name: `${PACKAGE_NAME}/knowledge-offscreen-renderer`,
    entry: { 'knowledge-offscreen-renderer': 'src/knowledge-offscreen-renderer.ts' },
    outDir: 'lib',
    format: 'iife',
    platform: 'browser',
    target: 'es2024',
    dts: false,
    // tsdown 0.22.2 的 clean 默认 true;cleanOutDir 会删掉同 outDir 的其它三段产物。
    clean: false,
    minify: false,
    sourcemap: true,
    // hy4-2-B-1:tsdown 对 iife 产物无条件追加 `.iife`;只有显式 entryFileNames
    // 才能产出 lib/knowledge-offscreen-renderer.js(资产定位、Step 4 断言与打包
    // 登记三处引用同名产物;缺省会全链路 ENOENT 且 ! grep 对缺失文件静默假通过)。
    outputOptions: {
      entryFileNames: '[name].js',
    },
    deps: {
      // hy4-I-1:pdfjs-dist 在 dependencies 中会被默认外置,必须用正则整体内联。
      // 字符串模式 `['pdfjs-dist']` 匹配不到 `pdfjs-dist/legacy/build/pdf.mjs`
      // 子路径,IIFE 会依赖不存在的外部全局并抛 ReferenceError(评审稿 §12.1/§13.1 已实测)。
      alwaysBundle: [/^pdfjs-dist(?:\/|$)/],
    },
  },
])
