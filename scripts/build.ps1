<#
.SYNOPSIS
    一键构建迷宫闯关对战系统并生成跨机零依赖绿色演示包 dist/
    （包含文件占用预检查，避免覆盖失败导致 dist/ 处于半残状态）
#>
$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $projRoot "build"
$distDir  = Join-Path $projRoot "dist"

Write-Host "[1/3] 配置并编译 C++17 工程..." -ForegroundColor Cyan
cmake -S $projRoot -B $buildDir -G Ninja
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
cmake --build $buildDir
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[2/3] 打包跨机零依赖演示包至 dist/ ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

# 预检查目标 exe 是否被运行中的进程占用，防止删完资源后才发现无法替换 exe
$exeNames = @("maze_server.exe", "maze_client.exe")
foreach ($name in $exeNames) {
    $dstExe = Join-Path $distDir $name
    if (Test-Path -LiteralPath $dstExe) {
        try {
            $fs = [System.IO.File]::Open($dstExe, 'Open', 'ReadWrite', 'None')
            $fs.Close()
        } catch {
            Write-Host "[错误] $dstExe 正被运行中的进程占用！" -ForegroundColor Red
            Write-Host "       请先关闭所有正在运行的 maze_client.exe / maze_server.exe 后重试。" -ForegroundColor Yellow
            exit 2
        }
    }
}

# 先同步最新资源到 dist/，避免半残混跑
foreach ($sub in @("frontend", "maps", "data")) {
    $targetSub = Join-Path $distDir $sub
    if (Test-Path -LiteralPath $targetSub) {
        Remove-Item -LiteralPath $targetSub -Recurse -Force
    }
    New-Item -ItemType Directory -Path $targetSub -Force | Out-Null
}

Copy-Item -LiteralPath (Join-Path $buildDir "bin\maze_server.exe") -Destination $distDir -Force
Copy-Item -LiteralPath (Join-Path $buildDir "bin\maze_client.exe") -Destination $distDir -Force
Copy-Item -Path (Join-Path $projRoot "modules\member_b_frontend\*") -Destination (Join-Path $distDir "frontend") -Recurse -Force
Copy-Item -Path (Join-Path $projRoot "maps\*.txt") -Destination (Join-Path $distDir "maps") -Force
Copy-Item -Path (Join-Path $projRoot "data\*") -Destination (Join-Path $distDir "data") -Force

Write-Host "[3/3] 完成！绿色演示包已同步更新至: $distDir" -ForegroundColor Green
Write-Host "      启动服务端: .\dist\maze_server.exe" -ForegroundColor Gray
Write-Host "      启动客户端: .\dist\maze_client.exe" -ForegroundColor Gray
