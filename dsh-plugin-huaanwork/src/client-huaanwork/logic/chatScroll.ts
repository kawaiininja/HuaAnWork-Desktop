import { useEffect, useRef } from "react";
import type { RefObject, UIEvent } from "react";

/** 内外层跟随滚动的唯一判定（规格 §4.4）：粘底由 onScroll 维护，跟随只由内容修订递增触发。 */
export const INNER_PIN_THRESHOLD_PX = 24;
export const OUTER_PIN_THRESHOLD_PX = 48;

export function isPinnedToBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx: number,
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx;
}

export function shouldFollowContent(previousRevision: number, revision: number, pinned: boolean): boolean {
  return revision > previousRevision && pinned;
}

export type ChatScrollFollow = {
  chatEndRef: RefObject<HTMLDivElement>;
  onChatLogScroll: (event: UIEvent<HTMLDivElement>) => void;
  scrollToBottomNow: () => void;
};

/**
 * 主对话跟随滚动控制器（规格 §4.4）：粘底由 onScroll 维护（不在渲染后重算距底），
 * 跟随只由 contentRevision 递增触发；切标签无条件滚到底；发送用 scrollToBottomNow。
 */
export function useChatScrollFollow(input: {
  contentRevision: number;
  activeTab: string;
  hasContent: boolean;
  chatVisible: boolean;
}): ChatScrollFollow {
  const chatEndRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastFollowedRevision = useRef(input.contentRevision);
  const scrollToEnd = (): void => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  };
  useEffect(() => {
    if (shouldFollowContent(lastFollowedRevision.current, input.contentRevision, pinnedRef.current)) {
      scrollToEnd();
    }
    lastFollowedRevision.current = input.contentRevision;
  }, [input.contentRevision]);
  useEffect(() => {
    if (!input.chatVisible) return;
    pinnedRef.current = true;
    if (input.hasContent) scrollToEnd();
    // 切标签或回到对话视图无条件滚动；hasContent 只在切换时读当前值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.activeTab, input.chatVisible]);
  return {
    chatEndRef,
    onChatLogScroll: (event) => {
      const el = event.currentTarget;
      pinnedRef.current = isPinnedToBottom(el, OUTER_PIN_THRESHOLD_PX);
    },
    scrollToBottomNow: () => {
      pinnedRef.current = true;
      scrollToEnd();
    },
  };
}
