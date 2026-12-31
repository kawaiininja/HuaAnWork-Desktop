# libUIOHook Static Native Library Notice

HuaAnWork Desktop distributes `uiohook-napi@1.5.5` (MIT-licensed N-API wrapper). Its prebuilt native addon (`node_modules/uiohook-napi/prebuilds/<platform>-<arch>/uiohook-napi.node`) statically links a modified copy of **libUIOHook**:

- Upstream project: libUIOHook (https://github.com/kwhat/libuiohook/)
- Copyright: Copyright (C) 2006-2023 Alexander Barker. All Rights Reserved.
- License: **GNU Lesser General Public License v3.0 or later (`LGPL-3.0-or-later`)**
- Version identifier: `vendored-in-uiohook-napi-1.5.5+huaanwork.20261229`

## Local Modifications (2026-12-29)

Modified by HuaAnWork on `2026-12-29` under the same `LGPL-3.0-or-later` terms as upstream libUIOHook for Electron `utilityProcess` compatibility and passive observation:

1. Removed the unconsumed `EVENT_KEY_TYPED` Unicode translation block after `EVENT_KEY_PRESSED` in `libuiohook/src/darwin/input_hook.c` (`process_key_pressed()`). The N-API wrapper never reads or forwards `keychar` / `EVENT_KEY_TYPED`, and that block synchronously called `dispatch_sync_f` on `_dispatch_main_q` (or waited on `main_runloop_cond`), deadlocking the hook thread inside a Node `utilityProcess` message pump.
2. Changed `CGEventTapCreate` in `libuiohook/src/darwin/input_hook.c` from `kCGEventTapOptionDefault` to passive `kCGEventTapOptionListenOnly` so OS observation never filters or modifies user input.
3. Removed `USE_OBJC` from the macOS `defines` list in `binding.gyp` so system keys use the synchronous-free `CGEventCreateData` path instead of `dispatch_sync_f`.

The complete repository patch matching these modifications is shipped verbatim at `licenses/uiohook-napi@1.5.5.patch`.

## Full License Texts

Because `LGPL-3.0-or-later` is a set of additional permissions on top of GNU GPL v3.0, the full verbatim texts of both licenses are shipped in this package:

- `licenses/LGPL-3.0.txt` — GNU Lesser General Public License, Version 3, 29 June 2007
- `licenses/GPL-3.0.txt` — GNU General Public License, Version 3, 29 June 2007

## Corresponding Source & Build Files

This application is packaged with `asar: false`. Under the installed application resources directory (`Contents/Resources/app/` on macOS, `resources/app/` on Windows and Linux), the corresponding source and build files are shipped directly:

- Modified `libuiohook` source: `node_modules/uiohook-napi/libuiohook/`
- `uiohook-napi` MIT wrapper C source: `node_modules/uiohook-napi/src/lib/`
- Native build manifest: `licenses/uiohook-napi-binding.gyp` (verified byte-identical to `node_modules/uiohook-napi/binding.gyp`; shipped under `licenses/` because Electron Builder strips `binding.gyp` inside `node_modules/`)
- Repository patch file: `licenses/uiohook-napi@1.5.5.patch`

## Rebuilding and Relinking Modified libUIOHook

To replace the statically linked `libuiohook` inside `uiohook-napi.node` with a modified version (requires C/C++ build tools matching your OS and the Electron version used by HuaAnWork Desktop):

    cd node_modules/uiohook-napi
    cp ../../licenses/uiohook-napi-binding.gyp binding.gyp
    # Edit files under libuiohook/ as desired, then rebuild for the installed Electron ABI:
    npm_config_runtime=electron \
    npm_config_target=<electron-version> \
    npm_config_arch=<arm64|x64> \
    npm_config_disturl=https://electronjs.org/headers \
    npx node-gyp rebuild

    # Replace the loaded prebuild binary for your platform and architecture:
    cp build/Release/uiohook_napi.node prebuilds/<darwin-arm64|darwin-x64|win32-x64>/uiohook-napi.node

On Windows PowerShell, copy `..\..\licenses\uiohook-napi-binding.gyp` to `binding.gyp` and set the same `npm_config_*` environment variables before invoking `node-gyp rebuild`, then copy `build\Release\uiohook_napi.node` to `prebuilds\win32-x64\uiohook-napi.node`. In the source repository, the same build pipeline is automated by `dsh-plugin-huaanwork/scripts/prepare-uiohook-native.ts`.
