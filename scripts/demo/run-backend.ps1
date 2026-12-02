# CarbonLedger 本地演示：启动后端（独立演示库，不影响生产与测试库）
param([int]$Port = 3100)

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location (Join-Path $root 'server')

$dbPath = (Join-Path $root 'server/prisma/demo.db') -replace '\\', '/'
$env:DATABASE_URL = "file:$dbPath"
$env:JWT_SECRET = 'local-demo-carbonledger-2026-7e1af98c9e'
$env:ADMIN_USERNAME = 'admin'
$env:ADMIN_PASSWORD = 'admin'
$env:HOST = '127.0.0.1'
$env:PORT = "$Port"

node dist/main.js