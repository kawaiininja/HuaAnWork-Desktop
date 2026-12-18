#!/usr/bin/env bash
# Fund audit daily brief fallback for hosts without a JS runtime.
# Uses bash builtins, dirname, curl, awk and sed only.
set -u

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
STATUS_LINE='正在请求基金审核服务…'
MAX_OUTPUT_BYTES=24576
status_bytes=$(LC_ALL=C awk -v s="$STATUS_LINE" 'BEGIN { print length(s) }')

print_status() {
  printf '%s\n' "$STATUS_LINE"
}

sanitize_text() {
  printf '%s' "$1" | sed -E 's/haw_ak_[A-Za-z0-9_-]+/***/g; s/[Aa]uthorization[[:space:]]*[:=][[:space:]]*"?([Bb]earer[[:space:]]+)?[^[:space:]",;}]+"?/Authorization: ***/g; s/[Bb]earer[[:space:]]+[^[:space:]",;}]+/Bearer ***/g'
}

emit_trimmed() {
  LC_ALL=C awk -v max="$MAX_OUTPUT_BYTES" -v status_bytes="$status_bytes" '
    BEGIN { RS = "\n"; ORS = "\n"; total = 0; n = 0 }
    { lines[++n] = $0; total += length($0) + 1 }
    END {
      budget = max - status_bytes - 1
      suffix = "…（输出已截断）"
      if (total <= budget) {
        for (i = 1; i <= n; i++) print lines[i]
        exit
      }
      room = budget - length(suffix) - 1
      used = 0
      for (i = 1; i <= n; i++) {
        add = length(lines[i]) + 1
        if (used + add > room) break
        print lines[i]
        used += add
      }
      print suffix
    }
  '
}

fail_brief() {
  printf '%s\n' "披露期每日审核简报异常：$1" >&2
  exit 1
}

resolve_config_path() {
  if [ -n "${FUND_AUDIT_CLIENT_CONFIG:-}" ]; then
    printf '%s' "$FUND_AUDIT_CLIENT_CONFIG"
    return
  fi
  if [ -f "$SCRIPT_DIR/.profile-root" ]; then
    local profile_root
    profile_root=$(<"$SCRIPT_DIR/.profile-root")
    profile_root=${profile_root%$'\r'}
    if [ -z "$profile_root" ]; then
      printf '%s' ''
      return
    fi
    printf '%s/fund-audit-client.json' "$profile_root"
    return
  fi
  printf '%s/.huaanwork/profiles/desktop/fund-audit-client.json' "${HOME:-}"
}

config_string() {
  LC_ALL=C awk -v key="$1" '
    {
      pattern = "\"" key "\"[[:space:]]*:[[:space:]]*\"[^\"]*\""
      if (match($0, pattern)) {
        segment = substr($0, RSTART, RLENGTH)
        sub("^\"" key "\"[[:space:]]*:[[:space:]]*\"", "", segment)
        sub(/"$/, "", segment)
        print segment
        exit
      }
    }
  ' "$CONFIG_PATH"
}

config_bool() {
  LC_ALL=C awk -v key="$1" '
    {
      pattern = "\"" key "\"[[:space:]]*:[[:space:]]*(true|false)"
      if (match($0, pattern)) {
        segment = substr($0, RSTART, RLENGTH)
        sub("^.*:[[:space:]]*", "", segment)
        print segment
        exit
      }
    }
  ' "$CONFIG_PATH"
}

envelope_error_message() {
  printf '%s' "$1" | LC_ALL=C awk '
    { body = body $0 "\n" }
    END {
      code = ""; err = ""
      if (match(body, /"code"[[:space:]]*:[[:space:]]*"[^"]*"/)) {
        s = substr(body, RSTART, RLENGTH)
        sub(/^.*:[[:space:]]*"/, "", s)
        sub(/"$/, "", s)
        code = s
      }
      if (match(body, /"error"[[:space:]]*:[[:space:]]*"[^"]*"/)) {
        s = substr(body, RSTART, RLENGTH)
        sub(/^.*:[[:space:]]*"/, "", s)
        sub(/"$/, "", s)
        err = s
      }
      if (err == "" && code == "") { print ""; exit }
      prefix = (code != "" ? "（" code "）" : "")
      if (err == "") err = "服务端返回错误"
      print prefix err
    }
  '
}

body_size() {
  printf '%s' "$1" | LC_ALL=C awk '{ n += length($0) + 1 } END { print n + 0 }'
}

body_matches() {
  printf '%s' "$1" | LC_ALL=C awk -v pattern="$2" '{ body = body $0 "\n" } END { print (body ~ pattern) ? "1" : "0" }'
}

render_brief() {
  printf '%s' "$1" | LC_ALL=C awk '
    { body = body $0 "\n" }
    function skip_ws(s, i, n,   c) {
      while (i <= n) {
        c = substr(s, i, 1)
        if (c != " " && c != "\t" && c != "\n" && c != "\r") break
        i++
      }
      return i
    }
    function scan_string(s, i, n,   c) {
      i++
      while (i <= n) {
        c = substr(s, i, 1)
        if (c == "\\") { i += 2; continue }
        if (c == "\"") return i + 1
        i++
      }
      return i
    }
    function raw_value(s, i,   start, c, depth, n) {
      n = length(s)
      start = i
      c = substr(s, i, 1)
      if (c == "\"") return substr(s, start, scan_string(s, i, n) - start)
      if (c == "{" || c == "[") {
        depth = 0
        while (i <= n) {
          c = substr(s, i, 1)
          if (c == "\"") { i = scan_string(s, i, n); continue }
          if (c == "{" || c == "[") depth++
          else if (c == "}" || c == "]") {
            depth--
            if (depth == 0) return substr(s, start, i - start + 1)
          }
          i++
        }
        return substr(s, start)
      }
      while (i <= n) {
        c = substr(s, i, 1)
        if (c == "," || c == "}" || c == "]" || c == " " || c == "\t" || c == "\n" || c == "\r") break
        i++
      }
      return substr(s, start, i - start)
    }
    function field_raw(s, key,   pat, idx, n) {
      pat = "\"" key "\""
      idx = index(s, pat)
      if (idx == 0) return ""
      idx += length(pat)
      n = length(s)
      while (idx <= n && substr(s, idx, 1) != ":") {
        c = substr(s, idx, 1)
        if (c != " " && c != "\t" && c != "\n" && c != "\r") return ""
        idx++
      }
      if (idx > n) return ""
      idx = skip_ws(s, idx + 1, n)
      return raw_value(s, idx)
    }
    function strip(raw,   v) {
      v = raw
      if (substr(v, 1, 1) == "\"") v = substr(v, 2)
      if (length(v) > 0 && substr(v, length(v), 1) == "\"") v = substr(v, 1, length(v) - 1)
      return v
    }
    END {
      print "披露期每日审核简报"
      gen = field_raw(body, "generated_at")
      if (gen != "") print "生成时间：" strip(gen)
      win = field_raw(body, "disclosure_window")
      if (win != "") {
        inwin = strip(field_raw(win, "in_window"))
        if (inwin == "true") {
          print "披露窗口：当前处于披露窗口内"
          pp = strip(field_raw(win, "progress_pct"))
          if (pp != "") print "披露进度：" pp "%"
          we = strip(field_raw(win, "workdays_elapsed"))
          wt = strip(field_raw(win, "workdays_total"))
          if (we != "" || wt != "") print "工作日进度：" we "/" wt
        } else if (inwin == "false") {
          print "披露窗口：当前不在披露窗口"
        } else {
          print "披露窗口：" win
        }
        ws = strip(field_raw(win, "window_start"))
        we2 = strip(field_raw(win, "window_end"))
        if (ws != "" || we2 != "") print "披露窗口起止：" ws " ~ " we2
      }
      rq = field_raw(body, "recent_audit_quality")
      if (rq != "") {
        print "近 3 工作日审核质量："
        print rq
      }
      hp = field_raw(body, "high_risk_pending")
      if (hp != "") {
        if (hp == "[]") {
          print "高危待处理 Top 10：无"
        } else {
          print "高危待处理 Top 10："
          print hp
        }
      }
      sc = field_raw(body, "scanner")
      if (sc != "") {
        print "扫描器状态："
        print sc
      }
      tr = strip(field_raw(body, "truncated"))
      if (tr == "true") print "提示：高危待处理 Top 列表已被服务端按 24 KiB 守卫缩减（仅保留部分条目）"
    }
  '
}

print_status

CONFIG_PATH=$(resolve_config_path)
if [ -z "$CONFIG_PATH" ]; then
  fail_brief '脚本目录定位文件为空，请重新运行 init-fund-audit-client.mjs 初始化'
fi
if [ ! -f "$CONFIG_PATH" ]; then
  fail_brief '未找到基金审核凭证配置，请先在沙箱外运行 init-fund-audit-client.mjs 完成初始化'
fi

API_BASE_URL=$(config_string apiBaseUrl)
API_KEY=$(config_string apiKey)
ALLOW_SELF_SIGNED=$(config_bool allowSelfSignedTls)
if [ -z "$API_BASE_URL" ] || [ -z "$API_KEY" ]; then
  fail_brief '凭证配置缺少有效的 apiBaseUrl 或 apiKey'
fi
case "$API_BASE_URL" in
  https://*) ;;
  *) fail_brief 'apiBaseUrl 必须使用 HTTPS 协议' ;;
esac

curl_args=(-sS --max-time 20 -H 'Accept: application/json' -H "Authorization: Bearer $API_KEY" -w $'\n%{http_code}')
if [ "$ALLOW_SELF_SIGNED" = "true" ]; then
  curl_args+=(-k)
fi
response=$(curl "${curl_args[@]}" "$API_BASE_URL/api/v1/integration/brief/daily" 2>/dev/null)
curl_status=$?
if [ "$curl_status" -ne 0 ]; then
  fail_brief '无法连接基金审核服务'
fi
http_status=${response##*$'\n'}
body=${response%$'\n'*}
case "$http_status" in
  ''|*[!0-9]*) fail_brief '服务端返回无效的 HTTP 状态' ;;
esac
if [ "$http_status" -ge 300 ] && [ "$http_status" -lt 400 ]; then
  fail_brief '服务端返回重定向响应，已拒绝跟随'
fi
if [ "$(body_size "$body")" -gt 24576 ]; then
  fail_brief '响应体超过 24576 字节上限，请使用分页或缩小请求范围'
fi
if [ "$(body_matches "$body" '"ok"[[:space:]]*:[[:space:]]*false')" = "1" ]; then
  message=$(sanitize_text "$(envelope_error_message "$body")")
  if [ -z "$message" ]; then
    message="服务端返回错误（HTTP $http_status）"
  fi
  fail_brief "$message"
fi
if [ "$http_status" -lt 200 ] || [ "$http_status" -ge 300 ]; then
  fail_brief "服务端返回 HTTP $http_status"
fi
if [ "$(body_matches "$body" '"ok"[[:space:]]*:[[:space:]]*true')" != "1" ]; then
  fail_brief '服务端响应包络格式无效'
fi

render_brief "$body" | emit_trimmed
