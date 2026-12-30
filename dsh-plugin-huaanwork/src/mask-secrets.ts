/** Mask secret-shaped substrings in a rendered log line. */

const MASK = '****'
const COOKIE_HEADER = /\b(Set-Cookie|Cookie)\s*:[^\r\n]*/giu
const AUTHORIZATION_HEADER = /\bAuthorization\s*:\s*([^\r\n]*)/giu
// URL/DSN 尾部字符类:排除反引号、方括号与 CJK/全角标点、弯引号、破折号/省略号/间隔号。
// 否则中文标点或反引号会被吞进端口使 new URL 抛错,旧 catch 直接返回全明文。
const URL_TAIL = '[^\\s<>"\'`\\[\\]\\u3000-\\u303f\\uff00-\\uffef\\u2014\\u2026\\u00b7\\u2018\\u2019\\u201c\\u201d]+'
const WEB_URL = new RegExp(`https?:\\/\\/${URL_TAIL}`, 'giu')
const PEM_PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gu
// 截断 PEM 私钥块（无 END 尾行，如 512/1024 截断在 Base64 正文中途）：
// 要求至少一行 Base64 正文，避免误伤仅提及 PEM 头名的普通文本；无嵌套量词，线性时间防 ReDoS。
const TRUNCATED_PEM_PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:[ \t]*\r?\n(?:Proc-Type|DEK-Info):[^\r\n]*)*(?:[ \t]*\r?\n)?(?:[ \t]*\r?\n[A-Za-z0-9+/=]+[ \t]*)+/gu
const NON_HTTP_DSN = new RegExp(
  `\\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|redis|rediss|amqp|amqps|mssql|ftp|sftp):\\/\\/${URL_TAIL}`,
  'giu',
)
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/gu
const AWS_ACCESS_KEY = /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}\b/gu
const AWS_PAIRED_SECRET_PROXIMITY = 200
// 仅在同段文本邻近存在 AWS_ACCESS_KEY（AKIA/ASIA/...）时触发：匹配 40 位 Base64 形态（不以 / 起止），
// 具体字符类与距离在替换回调中线性校验。不做无上下文的裸 40 位匹配，避免与 40 字符相对路径/分支名冲突。
const AWS_PAIRED_SECRET_CANDIDATE =
  /(?<![A-Za-z0-9/+=_-])[A-Za-z0-9+][A-Za-z0-9+/]{38}[A-Za-z0-9+](?![A-Za-z0-9/+=_-])/gu
// 简/繁中文密钥标签（口令/令牌繁简同形）：供无引号与引号键 JSON 规则共用。
const CN_SECRET_FIELD_NAME = '密码|密碼|口令|密钥|密鑰|令牌|私钥|私鑰'
// 成对对称/非对称引号值字面量：弯引号与角引号开闭字符不同，必须按对列举（不能共用反向引用 \1）；
// CJK 弯/角引号排除换行以防未闭合引号跨段误吞。
const QUOTED_VALUE_LITERAL = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|“[^”\r\n]*”|‘[^’\r\n]*’|「[^」\r\n]*」|『[^』\r\n]*』)`
const CN_NAMED_SECRET = new RegExp(
  String.raw`(${CN_SECRET_FIELD_NAME})(\s*[：:=]\s*)(?:${QUOTED_VALUE_LITERAL}|[^\s，。；,;&]+)`,
  'gu',
)
const SENSITIVE_QUERY_KEY = /(?:auth|code|credential|key|password|secret|signature|token)/iu
const SECRET_FIELD_NAME = String.raw`access[_-]?token|(?:x[_-])?api[_-]?key|authorization|auth|(?:aws[_-]?)?secret[_-]?(?:access[_-]?)?key|(?:aws[_-]?)?session[_-]?token|client[_-]?secret|code|credential|id[_-]?token|password|passwd|private[_-]?key|refresh[_-]?token|secret|session(?:id)?|signature|token|(?:set[_-])?cookie`
const QUOTED_NAMED_SECRET = new RegExp(
  String.raw`(["'])(${SECRET_FIELD_NAME}|${CN_SECRET_FIELD_NAME})\1(\s*:\s*)(["'])(?:\\.|(?!\4)[^\\])*\4`,
  'giu',
)
// 合并为单次匹配，覆盖含空格引号值与无引号值，避免二次替换吞掉紧邻引号结束符的正文（如 密码：「single」后续）。
const NAMED_SECRET = new RegExp(
  String.raw`\b(${SECRET_FIELD_NAME})\b(\s*[:=]\s*)(?!(?:Bearer|Basic)\b)(?:${QUOTED_VALUE_LITERAL}|[^\s,;&]+)`,
  'giu',
)

// 长 base64url token:允许 _ 但**不允许 -**。旧 \b 在 token 含 _ 时无尾边界故失效,需 lookaround 定界;
// 但把 - 纳入字符类会整段吞掉带 UUID 的会话 id(ws-1-session-<uuid>)等可 grep 的日志标识符,
// 经 slice(0,3) 变成 ws-**** 而破坏故障定位。带连字符的真实密钥几乎都有可识别前缀(sk- 已由前序规则覆盖)。
// 含 _ 时进一步要求同时具备大小写字母与数字（见 maskLongToken），避免误打码 snake_case / SCREAMING_SNAKE_CASE 标识符。
const LONG_TOKEN_PATTERN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_]{32,}(?![A-Za-z0-9_-])/gu

/** Secret-shaped patterns applied before {@link LONG_TOKEN_PATTERN}. */
const PRE_LONG_TOKEN_PATTERNS: readonly RegExp[] = [
  JWT_TOKEN, // JWT tokens (eyJ header.payload.signature) -> eyJ****
  AWS_ACCESS_KEY, // AWS access key IDs (AKIA/ASIA/...) -> 3-char prefix + ****
  /\bsk-[A-Za-z0-9_-]{12,}/gu, // OpenAI/DeepSeek/Anthropic-style sk- keys(含 -/_ 的现代前缀)
]

/** Secret-shaped patterns applied after {@link LONG_TOKEN_PATTERN}. */
const POST_LONG_TOKEN_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._-]+/giu, // Authorization bearer tokens
  /Basic\s+[A-Za-z0-9+/]+={0,2}/giu, // Authorization basic credentials
]

function maskLongToken(match: string): string {
  if (
    match.includes('_') &&
    (!/[A-Z]/u.test(match) || !/[a-z]/u.test(match) || !/[0-9]/u.test(match))
  ) {
    return match
  }
  return `${match.slice(0, 3)}${MASK}`
}

function maskUrl(raw: string): string {
  const trailing = /[),.;]+$/u.exec(raw)?.[0] ?? ''
  const value = trailing === '' ? raw : raw.slice(0, -trailing.length)
  try {
    const url = new URL(value)
    if (url.username !== '') url.username = MASK
    if (url.password !== '') url.password = MASK
    for (const name of url.searchParams.keys()) {
      if (SENSITIVE_QUERY_KEY.test(name)) url.searchParams.set(name, MASK)
    }
    return `${url.href}${trailing}`
  } catch {
    // 解析失败也绝不返回全明文:兜底遮蔽 userinfo 与敏感 query 值(纵深防御,正常路径仍走 WHATWG URL)。
    // 用 [^/?#\s]+@ 而非 [^/\s]+@ 覆盖含 @ 的密码同时避免误吞 query/fragment 中的 @（如 ?email=foo@bar.com）。
    return raw
      .replace(/:\/\/[^/?#\s]+@/u, '://****@')
      .replace(/([?&])([^=&#\s]+)=([^&#\s]*)/gu, (match, sep: string, key: string) =>
        SENSITIVE_QUERY_KEY.test(key) ? `${sep}${key}=${MASK}` : match)
  }
}

function maskPairedAwsSecrets(text: string): string {
  const accessKeySpans: Array<[number, number]> = []
  for (const match of text.matchAll(AWS_ACCESS_KEY)) {
    if (match.index !== undefined) {
      accessKeySpans.push([match.index, match.index + match[0].length])
    }
  }
  if (accessKeySpans.length === 0) return text
  return text.replace(AWS_PAIRED_SECRET_CANDIDATE, (candidate, offset: number) => {
    if (
      !/[A-Z]/u.test(candidate) ||
      !/[a-z]/u.test(candidate) ||
      !/[0-9]/u.test(candidate) ||
      !/[+/]/u.test(candidate)
    ) {
      return candidate
    }
    const candidateEnd = offset + candidate.length
    const nearAccessKey = accessKeySpans.some(
      ([keyStart, keyEnd]) =>
        candidateEnd >= keyStart - AWS_PAIRED_SECRET_PROXIMITY &&
        offset <= keyEnd + AWS_PAIRED_SECRET_PROXIMITY,
    )
    return nearAccessKey ? `${candidate.slice(0, 3)}${MASK}` : candidate
  })
}

/** Replace secret-shaped substrings, preserving a short leading prefix. */
export function maskSecrets(text: string): string {
  let out = text
    .replace(PEM_PRIVATE_KEY_BLOCK, '[REDACTED_PRIVATE_KEY]')
    .replace(TRUNCATED_PEM_PRIVATE_KEY, '[REDACTED_PRIVATE_KEY]')
    .replace(NON_HTTP_DSN, maskUrl)
    .replace(COOKIE_HEADER, (_match, name: string) => `${name}: ${MASK}`)
    .replace(WEB_URL, maskUrl)
    .replace(QUOTED_NAMED_SECRET, (_match, keyQuote: string, name: string, separator: string, valueQuote: string) =>
      `${keyQuote}${name}${keyQuote}${separator}${valueQuote}${MASK}${valueQuote}`)
    .replace(AUTHORIZATION_HEADER, (_match, value: string) => {
      const scheme = /^(Bearer|Basic)\b/iu.exec(value)?.[1]
      return `Authorization: ${scheme === undefined ? '' : `${scheme} `}${MASK}`
    })
    .replace(NAMED_SECRET, (_match, name: string, separator: string) => `${name}${separator}${MASK}`)
    .replace(CN_NAMED_SECRET, (_match, label: string, separator: string) => `${label}${separator}${MASK}`)
  out = maskPairedAwsSecrets(out)
  for (const pattern of PRE_LONG_TOKEN_PATTERNS) {
    out = out.replace(pattern, (match) => `${match.slice(0, 3)}${MASK}`)
  }
  out = out.replace(LONG_TOKEN_PATTERN, maskLongToken)
  for (const pattern of POST_LONG_TOKEN_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const authorizationScheme = /^(Bearer|Basic)/iu.exec(match)?.[1]
      if (authorizationScheme !== undefined) return `${authorizationScheme} ****`
      return `${match.slice(0, 3)}${MASK}`
    })
  }
  return out
}
