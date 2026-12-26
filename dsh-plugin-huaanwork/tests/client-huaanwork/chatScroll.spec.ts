import assert from "node:assert/strict";
import { test } from "vitest";
import {
  INNER_PIN_THRESHOLD_PX,
  isPinnedToBottom,
  OUTER_PIN_THRESHOLD_PX,
  shouldFollowContent,
} from "../../src/client-huaanwork/logic/chatScroll.ts";

test("pin thresholds: inner 24px, outer 48px", () => {
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 100, clientHeight: 100 }, INNER_PIN_THRESHOLD_PX), true);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 70, clientHeight: 100 }, INNER_PIN_THRESHOLD_PX), false);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 52, clientHeight: 100 }, OUTER_PIN_THRESHOLD_PX), true);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 51, clientHeight: 100 }, OUTER_PIN_THRESHOLD_PX), false);
});

test("follow only on revision growth while pinned (R4-I8 oracle)", () => {
  assert.equal(shouldFollowContent(3, 4, true), true);
  assert.equal(shouldFollowContent(4, 4, true), false, "toggles/collapse never bump the revision");
  assert.equal(shouldFollowContent(3, 4, false), false, "scrolled-up readers are never yanked");
  assert.equal(shouldFollowContent(5, 4, true), false, "revision is monotonic");
});
