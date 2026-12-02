# CarbonLedger 本地演示：一键启动（后端演示库 + 前端预览）
#
#   pwsh -File scripts/demo/start-local-demo.ps1            # 启动并复用已有演示数据
#   pwsh -File scripts/demo/start-local-demo.ps1 -Reset     # 重建演示库并重新灌入演示数据
#   pwsh -File scripts/demo/start-local-demo.ps1 -SkipBuild # 跳过构建（源码未改动时更快）
#
# 关闭：在窗口按 Ctrl+C，或运行 scripts/demo/stop-local-demo.ps1
param(
  [switch]$Reset,
  [switch]$SkipBuild,
  [int]$ApiPort = 3100,
  [int]$WebPort = 4180
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$serverDir = Join-Path $root 'server'
$previewDir = Join-Path $root 'design-preview'
$demoDb = Join-Path $serverDir 'prisma/demo.db'
$dbUrl = "file:$($demoDb -replace '\\', '/')"

function Wait-Http([string]$Url, [int]$Seconds = 60) {
  for ($i = 0; $i -lt $Seconds; $i++) {
    try {
      $code = curl.exe -sS -m 3 -o NUL -w '%{http_code}' $Url 2>$null
      if ($code -eq '200') { return $true }
    } catch { }
    Start-Sleep -Seconds 1
  }
  return $false
}

Write-Host '== CarbonLedger 本地演示 ==' -ForegroundColor Cyan

if (-not $SkipBuild) {
  Write-Host '构建共享计算包与服务端…'
  Push-Location $root
  npm run build:shared | Out-Null
  npm run prisma:generate -w server | Out-Null
  npm run build -w server | Out-Null
  Pop-Location
  Write-Host '构建前端…'
  Push-Location $previewDir
  npm run build | Out-Null
  Pop-Location
}

# 先停掉旧的演示进程，避免数据库文件被占用
& (Join-Path $PSScriptRoot 'stop-local-demo.ps1') -ApiPort $ApiPort -WebPort $WebPort

if ($Reset -and (Test-Path -LiteralPath $demoDb)) {
  Write-Host "重建演示库：$demoDb"
  Remove-Item -LiteralPath $demoDb -Force
}

Write-Host '同步演示库表结构…'
Push-Location $root
$env:DATABASE_URL = $dbUrl
npx prisma db push --schema server/prisma/schema.prisma --skip-generate | Out-Null
Pop-Location

Write-Host "启动后端 http://127.0.0.1:$ApiPort/api …"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'run-backend.ps1'), '-Port', "$ApiPort") -WindowStyle Hidden
if (-not (Wait-Http "http://127.0.0.1:$ApiPort/api/health/ready" 60)) {
  throw "后端未能在 60 秒内就绪，请检查 server 日志或端口 $ApiPort 是否被占用"
}

Write-Host '写入演示数据…'
Push-Location $root
node (Join-Path $PSScriptRoot 'seed-demo.mjs') "http://127.0.0.1:$ApiPort/api"
Pop-Location

Write-Host "启动前端 http://127.0.0.1:$WebPort/ …"
$env:CARBON_API_TARGET = "http://127.0.0.1:$ApiPort"
Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "Set-Location '$previewDir'; `$env:CARBON_API_TARGET='http://127.0.0.1:$ApiPort'; npx vite preview --port $WebPort --strictPort --bypass-lock") -WindowStyle Hidden
if (-not (Wait-Http "http://127.0.0.1:$WebPort/" 60)) {
  throw "前端未能在 60 秒内就绪，请检查端口 $WebPort 是否被占用"
}

Start-Process "http://127.0.0.1:$WebPort/"
Write-Host ''
Write-Host "演示地址：http://127.0.0.1:$WebPort/   管理员：admin / admin" -ForegroundColor Green
Write-Host "接口地址：http://127.0.0.1:$ApiPort/api   演示库：server/prisma/demo.db"
Write-Host '停止演示：scripts/demo/stop-local-demo.ps1'