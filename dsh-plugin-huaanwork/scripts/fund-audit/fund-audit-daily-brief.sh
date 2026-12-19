#!/usr/bin/env bash
# Fund audit daily brief fallback for hosts without a JS runtime.
# Uses bash builtins, dirname, ls, curl, awk and sed only.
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

check_config_permissions() {
  local mode_str
  mode_str=$(LC_ALL=C ls -Lld -- "$1" 2>/dev/null | LC_ALL=C awk 'NR == 1 { print $1 }')
  if [ "${#mode_str}" -lt 10 ] || [ "${mode_str:0:1}" != "-" ]; then
    fail_brief '凭证配置不是普通文件或无法读取权限'
  fi
  if [ "${mode_str:4:6}" != "------" ]; then
    fail_brief '凭证配置权限过宽（须为 0600）'
  fi
}

# DNS 级 IP 钉死需 JS 运行时；无运行时脚本仅放行字面内网 IP、.local 与显式开启的 allowLanHostname。
validate_api_base_url() {
  API_BASE_URL_INPUT="$1" ALLOW_LAN_INPUT="$2" LC_ALL=C awk '
    function hexval(s,   i, ch, idx, v) {
      s = tolower(s)
      v = 0
      for (i = 1; i <= length(s); i++) {
        ch = substr(s, i, 1)
        idx = index("0123456789abcdef", ch)
        if (idx == 0) return -1
        v = v * 16 + (idx - 1)
      }
      return v
    }
    function is_lan_ipv4(a, b, c, d) {
      if (a == 127 || a == 10) return 1
      if (a == 172 && b >= 16 && b <= 31) return 1
      if (a == 192 && b == 168) return 1
      if (a == 169 && b == 254) return 1
      return 0
    }
    function parse_ipv4(s, arr,   n, i) {
      n = split(s, arr, ".")
      if (n != 4) return 0
      for (i = 1; i <= 4; i++) {
        if (arr[i] !~ /^(0|[1-9][0-9]*)$/) return 0
        if (length(arr[i]) > 3 || arr[i] + 0 > 255) return 0
      }
      return 1
    }
    function is_numeric_host(h,   trimmed, n, parts, last) {
      trimmed = h
      if (length(trimmed) > 1 && substr(trimmed, length(trimmed), 1) == ".") {
        trimmed = substr(trimmed, 1, length(trimmed) - 1)
      }
      n = split(trimmed, parts, ".")
      if (n < 1) return 1
      last = parts[n]
      if (last ~ /^[0-9]+$/ || last ~ /^0x[0-9a-f]*$/) return 1
      return 0
    }
    function is_lan_ipv6(s,   z, ip, v4, mapped, p1, p2, colon, hi, lo, first, parts, np, dpos) {
      ip = tolower(s)
      z = index(ip, "%")
      if (z > 0) ip = substr(ip, 1, z - 1)
      if (ip == "" || ip !~ /^[0-9a-f:.]+$/) return 0
      dpos = index(ip, "::")
      if (dpos > 0 && index(substr(ip, dpos + 2), "::") > 0) return 0
      if (ip == "::1" || ip == "0:0:0:0:0:0:0:1") return 1
      if (ip ~ /^::ffff:[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/) {
        mapped = substr(ip, 8)
        if (parse_ipv4(mapped, v4)) return is_lan_ipv4(v4[1]+0, v4[2]+0, v4[3]+0, v4[4]+0)
        return 0
      }
      if (ip ~ /^::ffff:[0-9a-f]+:[0-9a-f]+$/) {
        mapped = substr(ip, 8)
        colon = index(mapped, ":")
        p1 = substr(mapped, 1, colon - 1)
        p2 = substr(mapped, colon + 1)
        if (length(p1) <= 4 && length(p2) <= 4) {
          hi = hexval(p1)
          lo = hexval(p2)
          if (hi >= 0 && lo >= 0) return is_lan_ipv4(int(hi / 256), hi % 256, int(lo / 256), lo % 256)
        }
        return 0
      }
      np = split(ip, parts, ":")
      if (np < 2) return 0
      first = parts[1]
      if (length(first) == 4 && first ~ /^f[cd][0-9a-f][0-9a-f]$/) return 1
      if (length(first) == 4 && first ~ /^fe[89ab][0-9a-f]$/) return 1
      return 0
    }
    BEGIN {
      url = ENVIRON["API_BASE_URL_INPUT"]
      allow_lan = ENVIRON["ALLOW_LAN_INPUT"]
      if (substr(url, 1, 8) != "https://") { print "ERR:apiBaseUrl 必须使用 HTTPS 协议"; exit }
      rest = substr(url, 9)
      if (index(rest, "?") > 0 || index(rest, "#") > 0) { print "ERR:apiBaseUrl 必须为纯 origin"; exit }
      slash = index(rest, "/")
      if (slash > 0) {
        authority = substr(rest, 1, slash - 1)
        req_path = substr(rest, slash)
        if (req_path != "/") { print "ERR:apiBaseUrl 必须为纯 origin"; exit }
      } else {
        authority = rest
      }
      if (authority == "" || authority ~ /[[:space:]]/) { print "ERR:apiBaseUrl 不是有效的 URL"; exit }
      if (index(authority, "@") > 0) { print "ERR:apiBaseUrl 不得包含凭据"; exit }
      lower_auth = tolower(authority)
      if (substr(lower_auth, 1, 1) == "[") {
        rb = index(lower_auth, "]")
        if (rb == 0) { print "ERR:apiBaseUrl 不是有效的 URL"; exit }
        host = substr(lower_auth, 2, rb - 2)
        tail = substr(lower_auth, rb + 1)
        if (tail != "" && tail !~ /^:[0-9]+$/) { print "ERR:apiBaseUrl 不是有效的 URL"; exit }
        if (host == "") { print "ERR:apiBaseUrl 不是有效的 URL"; exit }
        if (!is_lan_ipv6(host)) { print "ERR:目标域名未解析到受信内网地址"; exit }
        print "OK:https://" authority
        exit
      }
      colon = index(lower_auth, ":")
      if (colon > 0) {
        host = substr(lower_auth, 1, colon - 1)
        tail = substr(lower_auth, colon)
        if (tail !~ /^:[0-9]+$/) { print "ERR:apiBaseUrl 不是有效的 URL"; exit }
      } else {
        host = lower_auth
      }
      if (host == "" || host ~ /^\./ || host ~ /\.\./ || host !~ /^[a-z0-9._-]+$/) {
        print "ERR:apiBaseUrl 不是有效的 URL"
        exit
      }
      if (parse_ipv4(host, v4)) {
        if (!is_lan_ipv4(v4[1]+0, v4[2]+0, v4[3]+0, v4[4]+0)) { print "ERR:目标域名未解析到受信内网地址"; exit }
        print "OK:https://" authority
        exit
      }
      if (is_numeric_host(host)) {
        print "ERR:目标域名未解析到受信内网地址"
        exit
      }
      if (length(host) > 6 && substr(host, length(host) - 5) == ".local") {
        print "OK:https://" authority
        exit
      }
      if (allow_lan == "true") {
        print "OK:https://" authority
        exit
      }
      print "ERR:目标域名未解析到受信内网地址"
    }
  '
}

json_top_field() {
  printf '%s' "$1" | JSON_KEY="$2" LC_ALL=C awk '
    { body = body (NR == 1 ? "" : "\n") $0 }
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
      return n + 1
    }
    function scan_value(s, i, n,   c, depth) {
      c = substr(s, i, 1)
      if (c == "\"") return scan_string(s, i, n)
      if (c == "{" || c == "[") {
        depth = 0
        while (i <= n) {
          c = substr(s, i, 1)
          if (c == "\"") { i = scan_string(s, i, n); continue }
          if (c == "{" || c == "[") depth++
          else if (c == "}" || c == "]") {
            depth--
            if (depth == 0) return i + 1
          }
          i++
        }
        return n + 1
      }
      while (i <= n) {
        c = substr(s, i, 1)
        if (c == "," || c == "}" || c == "]" || c == " " || c == "\t" || c == "\n" || c == "\r") break
        i++
      }
      return i
    }
    END {
      key = ENVIRON["JSON_KEY"]
      n = length(body)
      i = skip_ws(body, 1, n)
      if (substr(body, i, 1) != "{") exit
      i = skip_ws(body, i + 1, n)
      if (substr(body, i, 1) == "}") exit
      while (i <= n) {
        if (substr(body, i, 1) != "\"") exit
        kstart = i
        kend = scan_string(body, i, n)
        k = substr(body, kstart + 1, kend - kstart - 2)
        i = skip_ws(body, kend, n)
        if (substr(body, i, 1) != ":") exit
        vstart = skip_ws(body, i + 1, n)
        vend = scan_value(body, vstart, n)
        if (k == key) { print substr(body, vstart, vend - vstart); exit }
        i = skip_ws(body, vend, n)
        if (substr(body, i, 1) != ",") break
        i = skip_ws(body, i + 1, n)
      }
    }
  '
}

json_string_field() {
  local raw
  raw=$(json_top_field "$1" "$2")
  if [ "${#raw}" -ge 2 ] && [ "${raw:0:1}" = '"' ] && [ "${raw: -1}" = '"' ]; then
    printf '%s' "${raw:1:${#raw}-2}"
  fi
}

envelope_error_message() {
  local code err prefix
  code=$(json_string_field "$1" code)
  err=$(json_string_field "$1" error)
  if [ -z "$err" ] && [ -z "$code" ]; then
    return
  fi
  prefix=''
  if [ -n "$code" ]; then
    prefix="（$code）"
  fi
  if [ -z "$err" ]; then
    err='服务端返回错误'
  fi
  printf '%s%s' "$prefix" "$err"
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
    function scan_value(s, i, n,   c, depth) {
      c = substr(s, i, 1)
      if (c == "\"") return scan_string(s, i, n)
      if (c == "{" || c == "[") {
        depth = 0
        while (i <= n) {
          c = substr(s, i, 1)
          if (c == "\"") { i = scan_string(s, i, n); continue }
          if (c == "{" || c == "[") depth++
          else if (c == "}" || c == "]") {
            depth--
            if (depth == 0) return i + 1
          }
          i++
        }
        return n + 1
      }
      while (i <= n) {
        c = substr(s, i, 1)
        if (c == "," || c == "}" || c == "]" || c == " " || c == "\t" || c == "\n" || c == "\r") break
        i++
      }
      return i
    }
    function field_raw(s, key,   n, i, kstart, kend, k, vstart, vend) {
      n = length(s)
      i = skip_ws(s, 1, n)
      if (substr(s, i, 1) != "{") return ""
      i = skip_ws(s, i + 1, n)
      if (substr(s, i, 1) == "}") return ""
      while (i <= n) {
        if (substr(s, i, 1) != "\"") return ""
        kstart = i
        kend = scan_string(s, i, n)
        k = substr(s, kstart + 1, kend - kstart - 2)
        i = skip_ws(s, kend, n)
        if (substr(s, i, 1) != ":") return ""
        vstart = skip_ws(s, i + 1, n)
        vend = scan_value(s, vstart, n)
        if (k == key) return substr(s, vstart, vend - vstart)
        i = skip_ws(s, vend, n)
        if (substr(s, i, 1) != ",") break
        i = skip_ws(s, i + 1, n)
      }
      return ""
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
check_config_permissions "$CONFIG_PATH"

API_BASE_URL=$(config_string apiBaseUrl)
API_KEY=$(config_string apiKey)
ALLOW_SELF_SIGNED=$(config_bool allowSelfSignedTls)
ALLOW_LAN_HOSTNAME=$(config_bool allowLanHostname)
if [ -z "$API_BASE_URL" ] || [ -z "$API_KEY" ]; then
  fail_brief '凭证配置缺少有效的 apiBaseUrl 或 apiKey'
fi
case "$API_KEY" in
  *[[:space:]]*) fail_brief '凭证配置缺少有效的 apiKey' ;;
esac
validated_url=$(validate_api_base_url "$API_BASE_URL" "$ALLOW_LAN_HOSTNAME")
case "$validated_url" in
  OK:*) API_BASE_URL=${validated_url#OK:} ;;
  ERR:*) fail_brief "${validated_url#ERR:}" ;;
  *) fail_brief 'apiBaseUrl 不是有效的 URL' ;;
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
ENVELOPE_OK=$(json_top_field "$body" ok)
if [ "$ENVELOPE_OK" = "false" ]; then
  message=$(sanitize_text "$(envelope_error_message "$body")")
  if [ -z "$message" ]; then
    message="服务端返回错误（HTTP $http_status）"
  fi
  fail_brief "$message"
fi
if [ "$http_status" -lt 200 ] || [ "$http_status" -ge 300 ]; then
  fail_brief "服务端返回 HTTP $http_status"
fi
RESULT_JSON=$(json_top_field "$body" result)
if [ "$ENVELOPE_OK" != "true" ] || [ "${#RESULT_JSON}" -lt 2 ] || [ "${RESULT_JSON:0:1}" != "{" ] || [ "${RESULT_JSON: -1}" != "}" ]; then
  fail_brief '服务端响应包络格式无效'
fi

render_brief "$RESULT_JSON" | emit_trimmed
