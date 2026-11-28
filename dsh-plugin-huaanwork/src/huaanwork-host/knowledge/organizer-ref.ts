/**
 * 知识库整理门面的进程内引用（M1-3 Task 5，对齐 `host-ref.ts` 的按身份注销）。
 *
 * 整理器在顶层 knowledge effect 中创建；`knowledge.organize` / `knowledge.organizeCancel`
 * 路由与列表进度读取都在后面的路由表里。路由执行时经本模块取当前门面，不捕获
 * effect 局部变量，也不另建第二个整理器。
 *
 * setter 返回按门面身份注销的 disposer：旧 Host 的晚到退场不得摘除新门面。
 */

import type { KnowledgeOrganizer } from './organizer.ts'

let currentOrganizer: KnowledgeOrganizer | undefined

/**
 * 注入当前整理门面。
 *
 * @param organizer 本次进程内唯一的 KnowledgeOrganizer
 * @returns 所有权校验的 disposer；仅当当前门面仍是 `organizer` 时才清空引用
 */
export function setKnowledgeOrganizer(organizer: KnowledgeOrganizer): () => void {
  currentOrganizer = organizer
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (currentOrganizer === organizer) currentOrganizer = undefined
  }
}

/** 当前整理门面；尚未接线或已退场时为 `undefined`，调用方 fail closed。 */
export function getKnowledgeOrganizer(): KnowledgeOrganizer | undefined {
  return currentOrganizer
}
