# Fund audit hourly health check fallback for PowerShell 7 (native commands only).
# Request timeout: 20s (TimeoutSec 20).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$StatusLine = '正在请求基金审核服务…'
$MaxOutputBytes = 24576

function Fail-Health([string]$Message) {
  [Console]::Error.WriteLine("基金规则引擎巡检异常：$Message")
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

Write-Output $StatusLine

$configPath = Resolve-ConfigPath
if ([string]::IsNullOrWhiteSpace($configPath)) { Fail-Health '脚本目录定位文件为空，请重新运行 init-fund-audit-client.mjs 初始化' }
if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) { Fail-Health '未找到基金审核凭证配置，请先在沙箱外运行 init-fund-audit-client.mjs 完成初始化' }
try {
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
} catch {
  Fail-Health '凭证配置不是有效的 JSON，请重新运行 init-fund-audit-client.mjs 初始化'
}
$apiBaseUrl = [string]$config.apiBaseUrl
$apiKey = [string]$config.apiKey
if ([string]::IsNullOrWhiteSpace($apiBaseUrl) -or [string]::IsNullOrWhiteSpace($apiKey)) { Fail-Health '凭证配置缺少有效的 apiBaseUrl 或 apiKey' }
if (-not $apiBaseUrl.StartsWith('https://')) { Fail-Health 'apiBaseUrl 必须使用 HTTPS 协议' }

$uri = $apiBaseUrl.TrimEnd('/') + '/api/v1/integration/health'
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
  Fail-Health "无法连接基金审核服务：$detail"
}
$status = [int]$response.StatusCode
$bodyText = [string]$response.Content
if ([System.Text.Encoding]::UTF8.GetByteCount($bodyText) -gt 24576) { Fail-Health '响应体超过 24576 字节上限，请使用分页或缩小请求范围' }
if ($status -ge 300 -and $status -lt 400) { Fail-Health '服务端返回重定向响应，已拒绝跟随' }
$parsed = $null
try {
  $parsed = $bodyText | ConvertFrom-Json
} catch {
  if ($status -lt 200 -or $status -ge 300) { Fail-Health "服务端返回 HTTP $status" }
  Fail-Health '服务端响应不是有效的 JSON'
}
if ($null -ne $parsed -and $null -ne $parsed.PSObject.Properties['ok'] -and $parsed.ok -eq $false) {
  $errorCode = if ($null -ne $parsed.PSObject.Properties['code'] -and $parsed.code) { [string]$parsed.code } else { "HTTP_$status" }
  $errorText = if ($null -ne $parsed.PSObject.Properties['error'] -and $parsed.error) { [string]$parsed.error } else { "服务端返回错误（HTTP $status）" }
  $errorText = Sanitize-Text $errorText
  Fail-Health "（$errorCode）$errorText"
}
if ($status -lt 200 -or $status -ge 300) { Fail-Health "服务端返回 HTTP $status" }
if ($null -eq $parsed -or $parsed.ok -ne $true -or $null -eq $parsed.PSObject.Properties['result']) { Fail-Health '服务端响应包络格式无效' }

$health = $parsed.result
$failures = New-Object System.Collections.Generic.List[string]
if ($health.llm_mode -ne 'zero_llm') { $failures.Add('服务端未处于零 LLM 模式') }
if ($health.ufa_rules_count -eq 0) { $failures.Add('UFA 规则数为 0') }
if ($health.scanner_configured -eq $true -and $health.scanner_running -ne $true) { $failures.Add('扫描器未运行或状态停滞') }
if ($failures.Count -gt 0) {
  [Console]::Error.WriteLine("基金规则引擎巡检异常：$($failures -join '；')")
  exit 1
}

$statusBytes = [System.Text.Encoding]::UTF8.GetByteCount($StatusLine + "`n")
$resultText = '基金规则引擎巡检正常'
if ([System.Text.Encoding]::UTF8.GetByteCount($resultText + "`n") -gt ($MaxOutputBytes - $statusBytes)) {
  $resultText = '基金规则引擎巡检正常'
}
Write-Output $resultText
