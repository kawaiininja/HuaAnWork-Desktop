import assert from "node:assert/strict";
import { test } from "vitest";

import {
  classifyMarketError,
  marketErrorPresentation,
  presentMarketError,
} from "../../src/client-huaanwork/logic/marketErrors.ts";

test("classifyMarketError maps wrapper codes to the three distinguished states", () => {
  assert.equal(classifyMarketError("market-unreachable"), "unreachable");
  assert.equal(classifyMarketError("market-config"), "unreachable");
  assert.equal(classifyMarketError("market-verification-failed"), "verification");
  assert.equal(classifyMarketError("market-verification-unavailable"), "verification");
  assert.equal(classifyMarketError("market-sha256-mismatch"), "sha256");
  assert.equal(classifyMarketError("market-execute-busy"), "busy");
  assert.equal(classifyMarketError("market-install-gate"), "install-gate");
  assert.equal(classifyMarketError("invalid-package-identity"), "install-gate");
  assert.equal(classifyMarketError("market-artifact-origin"), "install-gate");
  assert.equal(classifyMarketError(undefined), "unknown");
  assert.equal(classifyMarketError("internal"), "unknown");
});

test("pnpm-busy maps to busy (D12: pnpm service mutex surfaced via asPnpmBusy)", () => {
  assert.equal(classifyMarketError("pnpm-busy"), "busy");
});

test("unregistered market routes classify as not-registered (D10)", () => {
  // webserver 对未注册路由的统一应答：404 + code 'not-found'。
  assert.equal(classifyMarketError("not-found"), "not-registered");
  // frontend-static fallback 回 HTML（无 code 可解析）时按 HTTP 状态判定。
  assert.equal(classifyMarketError(undefined, 404), "not-registered");
  assert.equal(classifyMarketError(undefined, 405), "not-registered");
  // 其他无 code 状态仍是 unknown。
  assert.equal(classifyMarketError(undefined, 500), "unknown");
  assert.equal(classifyMarketError(undefined), "unknown");
});

test("unreachable presentation offers toolbar local install copy for both market and settings surfaces", () => {
  const market = marketErrorPresentation("unreachable", "market");
  assert.equal(market.canBypass, true);
  assert.equal(
    market.body,
    "无法连接内网市场服务（宕机或网络不可达），远程安装暂不可用。可稍后重试，或点击工具栏「从本地安装」安装本地目录或 .tgz 插件（不经签名与 sha256 校验，风险披露见确认框）。",
  );
  assert.doesNotMatch(market.body, /页签/);
  assert.doesNotMatch(market.body, /后续版本/);

  const settings = marketErrorPresentation("unreachable", "settings");
  assert.equal(settings.canBypass, true);
  assert.equal(
    settings.body,
    "无法连接内网市场服务（宕机或网络不可达），来源与校验信息暂不可读取。请稍后重试，或前往插件市场使用「从本地安装」。",
  );
  assert.doesNotMatch(settings.body, /页签/);
});

test("verification failure is fail-closed with the mandated copy", () => {
  const presentation = marketErrorPresentation("verification");
  assert.equal(presentation.canBypass, false);
  assert.equal(presentation.body, "目录签名校验失败，已拒绝；请联系市场管理员或检查信任锚。");
});

test("sha256 mismatch is fail-closed with the mandated copy", () => {
  const presentation = marketErrorPresentation("sha256");
  assert.equal(presentation.canBypass, false);
  assert.equal(presentation.body, "插件文件校验失败，已拒绝安装。");
});

test("not-registered presentation differentiates market and settings surfaces without old tab copy", () => {
  const market = marketErrorPresentation("not-registered", "market");
  assert.equal(market.canBypass, false);
  assert.equal(market.title, "市场接口暂不可用");
  assert.equal(market.body, "市场接口暂不可用，请前往「设置 → 插件」检查市场开关，或稍后重试。");
  assert.doesNotMatch(market.body, /页签|尚未接入/);

  const settings = marketErrorPresentation("not-registered", "settings");
  assert.equal(settings.canBypass, false);
  assert.equal(settings.title, "市场接口暂不可用");
  assert.equal(
    settings.body,
    "市场接口暂不可用，请核对当前市场开关状态、点击重试，或联系管理员检查部署配置。",
  );
  assert.doesNotMatch(settings.body, /→|设置 → 插件|页签|尚未接入/);
});

test("no presentation other than unreachable offers a bypass on either surface (R23)", () => {
  for (const surface of ["market", "settings"] as const) {
    for (const kind of ["verification", "sha256", "install-gate", "busy", "not-registered", "unknown"] as const) {
      assert.equal(marketErrorPresentation(kind, surface).canBypass, false, `${surface}:${kind}`);
    }
  }
});

test("presentMarketError reads .code from Error and falls back to unknown", () => {
  const error = new Error("boom") as Error & { code?: string };
  error.code = "market-sha256-mismatch";
  assert.equal(presentMarketError(error).kind, "sha256");
  assert.equal(presentMarketError(new Error("plain")).kind, "unknown");
  assert.equal(presentMarketError("not an error").kind, "unknown");
});

test("unknown presentations keep the server-side message for diagnosis (D12)", () => {
  // plugin-error 500（如 dsh plugin add failed (exit 254)）等最常真实发生的
  // 失败没有专属分类——原文必须出现在正文里，排障线索不得归零。
  const withMessage = presentMarketError(new Error("dsh plugin add failed (exit 254)"));
  assert.equal(withMessage.kind, "unknown");
  assert.match(withMessage.body, /dsh plugin add failed \(exit 254\)/);
  assert.match(withMessage.body, /操作失败/);

  const noMessage = presentMarketError(new Error(""));
  assert.equal(noMessage.body, "操作失败，请稍后重试或联系市场管理员。");

  // marketFetch 的 .status 也被消费：无 code 的 404 → not-registered。
  const unregistered = new Error("HTTP 404") as Error & { status?: number };
  unregistered.status = 404;
  assert.equal(presentMarketError(unregistered).kind, "not-registered");
});

test("unknown presentations cap the server-side detail (N-6)", () => {
  // 纵深：本函数无法约束未来的错误来源，故对透出到 UI 的原文设上限。
  const long = presentMarketError(new Error(`x${"y".repeat(600)}`));
  assert.equal(long.kind, "unknown");
  assert.ok(long.body.length < 300, `body should be capped, got ${String(long.body.length)}`);
  assert.ok(long.body.includes("…"), "truncated detail must be marked as truncated");
  // 截断必须真的发生：原文的尾部不得出现在正文里。
  assert.ok(!long.body.includes("y".repeat(300)), "the untuncated tail must not reach the UI");
  // 上限内的原文必须完整保留（不得把 D12 的诊断价值截没了）。
  const short = presentMarketError(new Error("dsh plugin add failed (exit 254)"));
  assert.ok(!short.body.includes("…"), "a short message must not be marked truncated");
  assert.match(short.body, /dsh plugin add failed \(exit 254\)/);
});
