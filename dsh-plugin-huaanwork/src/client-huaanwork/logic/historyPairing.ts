/**
 * 历史配对共用核心（规格 §7.3，I-4/R4-I5）：对话流与只读详情页共同消费，
 * 只在输出投影上分叉。孤儿结果必须保留在 orphanResults，核心不丢弃。
 */
import type { SessionDetailRecord } from "../rpc-types.ts";
import { goalRoundLabel } from "./goalRound.ts";

/** 与 huaanwork-guardrails/result-artifact-tools.ts 同名常量保持同步。 */
export const RESULT_PRESENT_TOOL = "result_present";
/** `result_present` 失败的紧凑提示；不含参数正文。 */
export const RESULT_PRESENT_FAILURE_NOTE = "结果页提交失败";

export type PairedRow =
  | { kind: "thinking"; index: number; record: SessionDetailRecord }
  | { kind: "assistant"; index: number; record: SessionDetailRecord }
  | { kind: "user"; index: number; record: SessionDetailRecord }
  | { kind: "note"; index: number; text: string }
  | { kind: "todo"; index: number; record: SessionDetailRecord }
  | { kind: "tool"; index: number; call: SessionDetailRecord;
      status: "done" | "failed" | "interrupted" | "resultMissing";
      result?: SessionDetailRecord; truncated: boolean }
  | { kind: "result-present-failure"; index: number; record: SessionDetailRecord };

export type PairingResult = {
  rows: PairedRow[];
  orphanResults: SessionDetailRecord[];
};

type OpenCall = {
  row: Extract<PairedRow, { kind: "tool" }>;
  callId?: string;
  /** 创建时的真实用户回合边界（rows.length）；无 callId 结果只配边界之后的 call。 */
  turnBoundary: number;
};

export function pairSessionDetailRecordsIndexed(
  records: readonly SessionDetailRecord[],
): { rows: PairedRow[]; orphans: Array<{ index: number; record: SessionDetailRecord }> } {
  const rows: PairedRow[] = [];
  const orphans: Array<{ index: number; record: SessionDetailRecord }> = [];
  const openCalls: OpenCall[] = [];
  const todoCallIds = new Set<string>();
  const resultPresentCallIds = new Set<string>();
  let resultPresentWithoutCallId = 0;
  let turnBoundary = 0;

  records.forEach((record, index) => {
    if (record.kind === "user") {
      if (record.goalRound !== undefined) {
        rows.push({ kind: "note", index, text: goalRoundLabel(record.goalRound) });
      } else {
        rows.push({ kind: "user", index, record });
        turnBoundary = rows.length;
      }
      return;
    }
    if (record.kind === "thinking" || record.kind === "assistant") {
      rows.push({ kind: record.kind, index, record });
      return;
    }
    if (record.kind === "tool-call") {
      if (record.name === RESULT_PRESENT_TOOL) {
        if (record.callId !== undefined) resultPresentCallIds.add(record.callId);
        else resultPresentWithoutCallId += 1;
        return;
      }
      if (record.name === "todo_write") {
        rows.push({ kind: "todo", index, record });
        if (record.callId !== undefined) todoCallIds.add(record.callId);
        return;
      }
      const row: Extract<PairedRow, { kind: "tool" }> = { kind: "tool", index, call: record, status: "resultMissing", truncated: false };
      rows.push(row);
      const callId = record.callId ? record.callId : undefined;
      openCalls.push({ row, ...(callId === undefined ? {} : { callId }), turnBoundary });
      return;
    }
    // tool-result
    if (record.callId !== undefined && todoCallIds.has(record.callId)) return;
    const resultPresent = record.callId !== undefined
      ? resultPresentCallIds.has(record.callId)
      : resultPresentWithoutCallId > 0;
    if (resultPresent) {
      if (record.callId === undefined) resultPresentWithoutCallId -= 1;
      if (record.isError && record.synthetic === undefined) {
        rows.push({ kind: "result-present-failure", index, record });
      }
      return;
    }
    // 普通配对按空串 callId 视同缺省处理；todo_write / result_present 保持 `!== undefined` 判定以对齐既有行为。
    const callId = record.callId ? record.callId : undefined;
    const match = callId !== undefined
      ? openCalls.find((open) => open.callId === callId)
      : openCalls.find((open) => open.turnBoundary >= turnBoundary);
    if (!match) {
      if (record.synthetic === undefined) orphans.push({ index, record });
      return;
    }
    if (record.synthetic === "hidden") return;
    if (record.synthetic === "interrupted") {
      // 今日 hasResult:false——卡保持开放，后续真实结果可再配对并覆盖（B-2）。
      match.row.status = "interrupted";
      return;
    }
    if (record.synthetic === "resultMissing") {
      match.row.status = "resultMissing";
      return;
    }
    openCalls.splice(openCalls.indexOf(match), 1);
    match.row.status = record.isError ? "failed" : "done";
    match.row.result = record;
    match.row.truncated = record.truncated === true;
  });

  return { rows, orphans };
}

export function pairSessionDetailRecords(records: readonly SessionDetailRecord[]): PairingResult {
  const { rows, orphans } = pairSessionDetailRecordsIndexed(records);
  return { rows, orphanResults: orphans.map((entry) => entry.record) };
}

export type HistoryDetailRow =
  | PairedRow
  | { kind: "orphan-result"; index: number; record: SessionDetailRecord };

/** 详情页投影：保留全部真实孤儿结果，按源记录下标稳定排序（key 用 `${index}:${recordKey}`）。 */
export function pairHistoryDetailRecords(records: readonly SessionDetailRecord[]): HistoryDetailRow[] {
  const { rows, orphans } = pairSessionDetailRecordsIndexed(records);
  return [
    ...rows,
    ...orphans.map(({ index, record }): HistoryDetailRow => ({ kind: "orphan-result", index, record })),
  ].sort((a, b) => a.index - b.index);
}
