#!/usr/bin/env bash
# Fund audit hourly health check fallback for hosts without a JS runtime.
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

fail_health() {
  printf '%s\n' "基金规则引擎巡检异常：$1" >&2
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

json_string_field() {
  printf '%s' "$1" | LC_ALL=C awk -v key="$2" '
    { body = body $0 "\n" }
    END {
      pattern = "\"" key "\"[[:space:]]*:[[:space:]]*\"[^\"]*\""
      if (!match(body, pattern)) { print ""; exit }
      segment = substr(body, RSTART, RLENGTH)
      sub("^.*:[[:space:]]*\"", "", segment)
      sub(/"$/, "", segment)
      print segment
    }
  '
}

json_scalar_field() {
  printf '%s' "$1" | LC_ALL=C awk -v key="$2" '
    { body = body $0 "\n" }
    END {
      pattern = "\"" key "\"[[:space:]]*:[[:space:]]*(true|false|-?[0-9]+(\\.[0-9]+)?)"
      if (!match(body, pattern)) { print ""; exit }
      segment = substr(body, RSTART, RLENGTH)
      sub("^.*:[[:space:]]*", "", segment)
      print segment
    }
  '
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

print_status

CONFIG_PATH=$(resolve_config_path)
if [ -z "$CONFIG_PATH" ]; then
  fail_health '脚本目录定位文件为空，请重新运行 init-fund-audit-client.mjs 初始化'
fi
if [ ! -f "$CONFIG_PATH" ]; then
  fail_health '未找到基金审核凭证配置，请先在沙箱外运行 init-fund-audit-client.mjs 完成初始化'
fi

API_BASE_URL=$(config_string apiBaseUrl)
API_KEY=$(config_string apiKey)
ALLOW_SELF_SIGNED=$(config_bool allowSelfSignedTls)
if [ -z "$API_BASE_URL" ] || [ -z "$API_KEY" ]; then
  fail_health '凭证配置缺少有效的 apiBaseUrl 或 apiKey'
fi
case "$API_BASE_URL" in
  https://*) ;;
  *) fail_health 'apiBaseUrl 必须使用 HTTPS 协议' ;;
esac

curl_args=(-sS --max-time 20 -H 'Accept: application/json' -H "Authorization: Bearer $API_KEY" -w $'\n%{http_code}')
if [ "$ALLOW_SELF_SIGNED" = "true" ]; then
  curl_args+=(-k)
fi
response=$(curl "${curl_args[@]}" "$API_BASE_URL/api/v1/integration/health" 2>/dev/null)
curl_status=$?
if [ "$curl_status" -ne 0 ]; then
  fail_health '无法连接基金审核服务'
fi
http_status=${response##*$'\n'}
body=${response%$'\n'*}
case "$http_status" in
  ''|*[!0-9]*) fail_health '服务端返回无效的 HTTP 状态' ;;
esac
if [ "$http_status" -ge 300 ] && [ "$http_status" -lt 400 ]; then
  fail_health '服务端返回重定向响应，已拒绝跟随'
fi
if [ "$(body_size "$body")" -gt 24576 ]; then
  fail_health '响应体超过 24576 字节上限，请使用分页或缩小请求范围'
fi
if [ "$(body_matches "$body" '"ok"[[:space:]]*:[[:space:]]*false')" = "1" ]; then
  message=$(sanitize_text "$(envelope_error_message "$body")")
  if [ -z "$message" ]; then
    message="服务端返回错误（HTTP $http_status）"
  fi
  fail_health "$message"
fi
if [ "$http_status" -lt 200 ] || [ "$http_status" -ge 300 ]; then
  fail_health "服务端返回 HTTP $http_status"
fi
if [ "$(body_matches "$body" '"ok"[[:space:]]*:[[:space:]]*true')" != "1" ]; then
  fail_health '服务端响应包络格式无效'
fi

LLM_MODE=$(json_string_field "$body" llm_mode)
UFA_COUNT=$(json_scalar_field "$body" ufa_rules_count)
SCANNER_CONFIGURED=$(json_scalar_field "$body" scanner_configured)
SCANNER_RUNNING=$(json_scalar_field "$body" scanner_running)

failures=''
add_failure() {
  if [ -z "$failures" ]; then
    failures="$1"
  else
    failures="$failures；$1"
  fi
}
if [ "$LLM_MODE" != "zero_llm" ]; then add_failure '服务端未处于零 LLM 模式'; fi
if [ "$UFA_COUNT" = "0" ]; then add_failure 'UFA 规则数为 0'; fi
if [ "$SCANNER_CONFIGURED" = "true" ] && [ "$SCANNER_RUNNING" != "true" ]; then add_failure '扫描器未运行或状态停滞'; fi
if [ -n "$failures" ]; then
  fail_health "$failures"
fi

printf '%s\n' '基金规则引擎巡检正常' | emit_trimmed
