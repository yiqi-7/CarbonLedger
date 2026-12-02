# CarbonLedger 本地演示：停止后端与前端预览进程（按监听端口定位，能准确命中 node 子进程）
param([int]$ApiPort = 3100, [int]$WebPort = 4180)

$stopped = 0
foreach ($port in @($ApiPort, $WebPort)) {
  $connections = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($connection in $connections) {
    if ($connection.OwningProcess -and $connection.OwningProcess -ne $PID) {
      Stop-Process -Id $connection.OwningProcess -Force -ErrorAction SilentlyContinue
      $stopped++
    }
  }
}
# 兜底：命令行里带本次端口的残留进程
Get-CimInstance Win32_Process -Filter "name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*--port $WebPort*" -or $_.CommandLine -like "*-Port $ApiPort*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $stopped++ }

Start-Sleep -Milliseconds 800
Write-Host "已停止 $stopped 个本地演示进程（端口 $ApiPort / $WebPort）"