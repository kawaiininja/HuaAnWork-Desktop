/**
 * Wiki 文档视图（M1-3 Task 6/7）：frontmatter 只进顶栏，正文经上游安全
 * `MarkdownText` 渲染。
 *
 * 安全口径：
 * - 不传 `fileImages` / `pathImages` / `fileMentions`，图片与本地文件词汇都不会被解析；
 * - 不提供 `openExternalLink`，且 `sanitizeWikiMarkdown` 已把外链与行内代码 URL
 *   改成不可导航文本；
 * - `openFile` 只把 `resolveWikiInternalPath` 校验通过的 wiki 内路径交给调用方，
 *   盘符、绝对路径、反斜杠与越出 `wiki/` 的相对路径静默忽略。
 *
 * 样式复用 `styles.css` 的 `.artifact-markdown` 变量块，不新增选择器。
 */

import {
  MarkdownDelegateProvider,
  MarkdownText,
  type MarkdownLabels,
} from "@deepseek-ai/dsh-client-ui-primitives";
import { memo, useCallback, useMemo } from "react";

import {
  resolveWikiInternalPath,
  sanitizeWikiMarkdown,
  stripWikiFrontmatter,
} from "./logic/knowledgeLogic.ts";

/** 与结果预览一致的中文渲染标签；知识视图不提供文件提及/本地图片词汇。 */
const labels: MarkdownLabels = {
  code: {
    copyLabel: "复制",
    copiedLabel: "已复制",
    toolbarLabels: { codeLabel: "代码", wrapLabel: "换行", unwrapLabel: "不换行" },
  },
  footnotes: "脚注",
};

export type WikiMarkdownViewProps = {
  /** `knowledge.wikiFile` 返回的原始正文（含 frontmatter）。 */
  content: string;
  /** 当前文件的 `wiki/` 根相对路径（POSIX）。 */
  wikiPath: string;
  /** 点击通过校验的库内相对链接；路径已规范化为 `wiki/` 根相对路径。 */
  onOpenWikiFile?: (path: string) => void;
};

/**
 * 渲染一篇 Wiki Markdown。
 * @param props - 原始正文、当前文件路径与库内跳转回调
 * @returns 顶栏元信息与安全渲染后的正文
 */
function WikiMarkdownView({ content, wikiPath, onOpenWikiFile }: WikiMarkdownViewProps) {
  const frontmatter = useMemo(() => stripWikiFrontmatter(content), [content]);
  const sanitized = useMemo(() => sanitizeWikiMarkdown(frontmatter.body), [frontmatter.body]);
  const openFile = useCallback(
    (path: string) => {
      const resolved = resolveWikiInternalPath(wikiPath, path);
      if (resolved === undefined) return;
      onOpenWikiFile?.(resolved.path);
    },
    [onOpenWikiFile, wikiPath],
  );

  return (
    <div>
      <div className="file-meta">
        <span className="detail-meta">
          <span>{frontmatter.relPath ?? wikiPath}</span>
          {frontmatter.docId !== undefined ? <span>文档 {frontmatter.docId}</span> : null}
          {frontmatter.updatedAt !== undefined ? <span>更新于 {frontmatter.updatedAt}</span> : null}
        </span>
        {frontmatter.tags !== undefined && frontmatter.tags.length > 0 ? (
          <span className="agent-card-badges">
            {frontmatter.tags.map((tag) => (
              <span className="badge" key={tag}>
                {tag}
              </span>
            ))}
          </span>
        ) : null}
      </div>
      <div className="artifact-markdown">
        <MarkdownDelegateProvider {...(onOpenWikiFile === undefined ? {} : { openFile })}>
          <MarkdownText text={sanitized} streaming={false} labels={labels} />
        </MarkdownDelegateProvider>
      </div>
    </div>
  );
}

export default memo(WikiMarkdownView);
