/**
 * 知识库只读检索工具名（M1-3 Task 1 叶子模块）。
 *
 * Task 1 先落地本模块，Task 2（附件/准入）、Task 3（工具注册/policy）与 Task 4
 * （五类子代理血缘）都只从这里导入同一份名单；工具名一旦分裂，policy 的
 * `SESSION_ATTACHED_TOOLS`、附件表与模型可见性会出现三处不一致。
 */
export const KB_QUERY_TOOLS = ['kb_list_docs', 'kb_search', 'kb_read_chunk', 'kb_read_wiki'] as const

export type KbQueryToolName = (typeof KB_QUERY_TOOLS)[number]
