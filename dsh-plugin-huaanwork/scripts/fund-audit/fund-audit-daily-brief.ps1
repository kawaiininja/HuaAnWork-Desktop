# Fund audit daily brief fallback for PowerShell 7 (native commands only).
# Request timeout: 20s (TimeoutSec 20).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$StatusLine = '正在请求基金审核服务…'
$MaxOutputBytes = 24576

function Fail-Brief([string]$Message) {
  [Console]::Error.WriteLine("披露期每日审核简报异常：$Message")
  exit 1
}

function Resolve-ConfigPath {
  if (-not [string]::IsNullOrWhiteSpace($env:FUND_AUDIT_CLIENT_CONFIG)) {
    return $env:FUND_AUDIT_CLIENT_CONFIG
  }
  $rootFile = Join-Path $PSScriptRoot '.profile-root'
  if (Test-Path -LiteralPath $rootFile) {
    $rootText = Get-Content -LiteralPath $rootFile -Raw
    if ($null -eq $rootText) { return '' }
    $root = $rootText.Trim()
    if ([string]::IsNullOrWhiteSpace($root)) { return '' }
    return (Join-Path $root 'fund-audit-client.json')
  }
  $homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
  $defaultDir = Join-Path $homeDir '.huaanwork/profiles/desktop'
  return (Join-Path $defaultDir 'fund-audit-client.json')
}

function Sanitize-Text([string]$Text) {
  $out = $Text -replace 'haw_ak_[A-Za-z0-9_-]+', '***'
  $out = $out -replace '(?i)authorization\s*[:=]\s*"?([Bb]earer\s+)?[^\s",;}]+"?', 'Authorization: ***'
  $out = $out -replace '(?i)bearer\s+[^\s",;}]+', 'Bearer ***'
  return $out
}

function Write-ClippedOutput([string]$Text, [int]$MaxBytes) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
  if ($bytes.Length -le $MaxBytes) {
    Write-Output $Text
    return
  }
  $suffix = "`n…（输出已截断）"
  $suffixBytes = [System.Text.Encoding]::UTF8.GetByteCount($suffix)
  $budget = $MaxBytes - $suffixBytes
  if ($budget -lt 0) { $budget = 0 }
  $builder = New-Object System.Text.StringBuilder
  $used = 0
  for ($i = 0; $i -lt $Text.Length; ) {
    $chunkLength = 1
    if ([char]::IsHighSurrogate($Text[$i]) -and ($i + 1) -lt $Text.Length -and [char]::IsLowSurrogate($Text[$i + 1])) { $chunkLength = 2 }
    $chunk = $Text.Substring($i, $chunkLength)
    $chunkBytes = [System.Text.Encoding]::UTF8.GetByteCount($chunk)
    if (($used + $chunkBytes) -gt $budget) { break }
    [void]$builder.Append($chunk)
    $used += $chunkBytes
    $i += $chunkLength
  }
  Write-Output ($builder.ToString() + $suffix)
}

Write-Output $StatusLine

$configPath = Resolve-ConfigPath
if ([string]::IsNullOrWhiteSpace($configPath)) { Fail-Brief '脚本目录定位文件为空，请重新运行 init-fund-audit-client.mjs 初始化' }
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) { Fail-Brief '未找到基金审核凭证配置，请先在沙箱外运行 init-fund-audit-client.mjs 完成初始化' }
try {
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
} catch {
  Fail-Brief '凭证配置不是有效的 JSON，请重新运行 init-fund-audit-client.mjs 初始化'
}
$apiBaseUrl = [string]$config.apiBaseUrl
$apiKey = [string]$config.apiKey
if ([string]::IsNullOrWhiteSpace($apiBaseUrl) -or [string]::IsNullOrWhiteSpace($apiKey)) { Fail-Brief '凭证配置缺少有效的 apiBaseUrl 或 apiKey' }
if (-not $apiBaseUrl.StartsWith('https://')) { Fail-Brief 'apiBaseUrl 必须使用 HTTPS 协议' }

$uri = $apiBaseUrl.TrimEnd('/') + '/api/v1/integration/brief/daily'
$requestParams = @{
  Uri = $uri
  Method = 'Get'
  Headers = @{ Accept = 'application/json'; Authorization = "Bearer $apiKey" }
  TimeoutSec = 20
  SkipHttpErrorCheck = $true
}
if ($config.allowSelfSignedTls -eq $true) { $requestParams['SkipCertificateCheck'] = $true }
try {
  $response = Invoke-WebRequest @requestParams
} catch {
  $detail = Sanitize-Text ([string]$_.Exception.Message)
  Fail-Brief "无法连接基金审核服务：$detail"
}
$status = [int]$response.StatusCode
$bodyText = [string]$response.Content
if ([System.Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 24576) { Fail-Brief '响应体超过 24576 字节上限，请使用分页或缩小请求范围' }
if ($status -ge 300 -and $status -lt 400) { Fail-Brief '服务端返回重定向响应，已拒绝跟随' }
$parsed = $null
try {
  $parsed = $bodyText | ConvertFrom-Json
} catch {
  if ($status -lt 200 -or $status -ge 300) { Fail-Brief "服务端返回 HTTP $status" }
  Fail-Brief '服务端响应不是有效的 JSON'
}
if ($null -ne $parsed -and $null -ne $parsed.PSObject.Properties['ok'] -and $parsed.ok -eq $false) {
  $errorCode = if ($null -ne $parsed.PSObject.Properties['code'] -and $parsed.code) { [string]$parsed.code } else { "HTTP_$status" }
  $errorText = if ($null -ne $parsed.PSObject.Properties['error'] -and $parsed.error) { [string]$parsed.error } else { "服务端返回错误（HTTP $status）" }
  $errorText = Sanitize-Text $errorText
  Fail-Brief "（$errorCode）$errorText"
}
if ($status -lt 200 -or $status -ge 300) { Fail-Brief "服务端返回 HTTP $status" }
if ($null -eq $parsed -or $parsed.ok -ne $true -or $null -eq $parsed.PSObject.Properties['result']) { Fail-Brief '服务端响应包络格式无效' }

$brief = $parsed.result
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('披露期每日审核简报')
if ($null -ne $brief.PSObject.Properties['generated_at']) {
  $lines.Add("生成时间：$($brief.generated_at)")
}
$window = $brief.disclosure_window
if ($null -ne $window) {
  if ($window.in_window -eq $true) {
    $lines.Add('披露窗口：当前处于披露窗口内')
    if ($null -ne $window.PSObject.Properties['progress_pct']) {
      $lines.Add("披露进度：$($window.progress_pct)%")
    }
    if ($null -ne $window.PSObject.Properties['workdays_elapsed'] -or $null -ne $window.PSObject.Properties['workdays_total']) {
      $lines.Add("工作日进度：$($window.workdays_elapsed)/$($window.workdays_total)")
    }
  } elseif ($window.in_window -eq $false) {
    $lines.Add('披露窗口：当前不在披露窗口')
  } else {
    $lines.Add("披露窗口：$(ConvertTo-Json -InputObject $window -Compress -Depth 10)")
  }
  if ($null -ne $window.PSObject.Properties['window_start'] -or $null -ne $window.PSObject.Properties['window_end']) {
    $lines.Add("披露窗口起止：$($window.window_start) ~ $($window.window_end)")
  }
}
$sections = @(
  @('recent_audit_quality', '近 3 工作日审核质量'),
  @('high_risk_pending', '高危待处理 Top 10'),
  @('scanner', '扫描器状态')
)
foreach ($section in $sections) {
  $key = [string]$section[0]
  $label = [string]$section[1]
  if ($null -eq $brief.PSObject.Properties[$key]) { continue }
  $value = $brief.$key
  if ($key -eq 'high_risk_pending' -and $null -ne $value -and @($value).Count -eq 0) {
    $lines.Add("${label}：无")
    continue
  }
  $lines.Add("${label}：")
  $lines.Add([string](ConvertTo-Json -InputObject $value -Compress -Depth 10))
}
if ($null -ne $brief.PSObject.Properties['truncated'] -and $brief.truncated -eq $true) {
  $lines.Add('提示：高危待处理 Top 列表已被服务端按 24 KiB 守卫缩减（仅保留部分条目）')
}
$text = $lines -join "`n"
$statusBytes = [System.Text.Encoding]::UTF8.GetByteCount($StatusLine + "`n")
Write-ClippedOutput $text ($MaxOutputBytes - $statusBytes)
