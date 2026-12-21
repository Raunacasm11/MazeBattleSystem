<#
.SYNOPSIS
    仅使用 Visual Studio（MSVC）构建本系统并生成 dist/ 绿色演示包。

.DESCRIPTION
    适用于两种常见环境问题：
      1) 机器上没有 CMake / Ninja（build.ps1 无法运行）；
      2) Windows「智能应用控制（Smart App Control）」会拦截未签名的
         MinGW 产物，而本机 MSVC 编译的程序可正常运行。
    本脚本直接调用 cl.exe（静态链接 /MT），不依赖 CMake，也不修改系统配置。

.EXAMPLE
    .\scripts\build-msvc.ps1
    .\scripts\build-msvc.ps1 -Clean
#>
param(
    [switch]$Clean,
    [ValidateSet("Debug", "Release")]
    [string]$Config = "Release"
)

$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $projRoot "dist"
$objDir = Join-Path $projRoot "build-msvc"

# ---------------------------------------------------------------- 定位 VS 工具链
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path -LiteralPath $vswhere)) {
    throw "未找到 vswhere.exe，请先安装 Visual Studio 2022（含「使用 C++ 的桌面开发」工作负载）。"
}
$vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) { throw "未找到带 C++ 工具集的 Visual Studio 安装。" }
$vsDevCmd = Join-Path $vsPath "Common7\Tools\VsDevCmd.bat"
if (-not (Test-Path -LiteralPath $vsDevCmd)) { throw "未找到 VsDevCmd.bat：$vsDevCmd" }

Write-Host "[1/3] 使用 $vsPath 的 MSVC 工具链编译..." -ForegroundColor Cyan

if ($Clean -and (Test-Path -LiteralPath $objDir)) { Remove-Item -LiteralPath $objDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $objDir "obj"), (Join-Path $objDir "bin") | Out-Null

$includeDirs = @(
    (Join-Path $projRoot "modules\member_a_algo\include"),
    (Join-Path $projRoot "modules\member_c_net_store\include"),
    (Join-Path $projRoot "integration\include")
) | ForEach-Object { "/I`"$_`"" }

$algoSrc = @("MazeMap", "BFSFinder", "DFSFinder", "MazeGenerator", "LevelTree") |
    ForEach-Object { "`"$projRoot\modules\member_a_algo\src\$_.cpp`"" }
$netSrc = @("Message", "RecordStore", "GameServer", "NetClient") |
    ForEach-Object { "`"$projRoot\modules\member_c_net_store\src\$_.cpp`"" }

$commonFlags = @(
    "/nologo", "/std:c++17", "/EHsc", "/utf-8", "/W4", "/WX-",
    "/D_CRT_SECURE_NO_WARNINGS", "/DNOMINMAX", "/DWIN32_LEAN_AND_MEAN",
    "/MT",  # 静态链接 C/C++ 运行库，产物可跨机运行
    "/Fo`"$objDir\obj\\`"", "/Fd`"$objDir\obj\vc.pdb`""
) + $includeDirs
if ($Config -eq "Release") { $commonFlags += @("/O2", "/GL") ; $linkOpt = "/LTCG" } else { $commonFlags += @("/Od", "/Zi"); $linkOpt = "/DEBUG" }

function Build-Target {
    param([string]$Name, [string[]]$Sources, [string[]]$Libs)

    Write-Host "      -> $Name" -ForegroundColor DarkGray
    $clArgs = @("call `"$vsDevCmd`" -arch=x64 -host_arch=x64 >nul", "&&", "cl")
    $clArgs += $commonFlags
    $clArgs += $Sources
    $clArgs += "/Fe:`"$objDir\bin\$Name.exe`""
    $clArgs += "/link"
    $clArgs += $linkOpt
    $clArgs += $Libs
    $cmd = $clArgs -join " "

    $out = cmd /c $cmd 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        Write-Host $out
        throw "$Name 编译失败（exit=$LASTEXITCODE）"
    }
    # W4 下允许告警，但把关键告警打印出来便于排查
    ($out -split "`r?`n") | Where-Object { $_ -match "error|warning C4" } | Select-Object -First 12 |
        ForEach-Object { Write-Host "         $_" -ForegroundColor DarkYellow }
}

Build-Target -Name "maze_client" -Sources (@($algoSrc) + @($netSrc) + @(
    "`"$projRoot\integration\src\GameController.cpp`"",
    "`"$projRoot\integration\src\LocalBridgeServer.cpp`"",
    "`"$projRoot\integration\src\client_main.cpp`""
)) -Libs @("ws2_32.lib", "shell32.lib")

Build-Target -Name "maze_server" -Sources (@($algoSrc) + @($netSrc) + @(
    "`"$projRoot\modules\member_c_net_store\src\server_main.cpp`""
)) -Libs @("ws2_32.lib")

Build-Target -Name "demo_algo_cli" -Sources (@($algoSrc) + @(
    "`"$projRoot\modules\member_a_algo\tests\demo_algo_cli.cpp`""
)) -Libs @()

Build-Target -Name "demo_net_cli" -Sources (@($algoSrc) + @($netSrc) + @(
    "`"$projRoot\modules\member_c_net_store\tests\demo_net_cli.cpp`""
)) -Libs @("ws2_32.lib")

Write-Host "[2/3] 同步资源到 dist/ ..." -ForegroundColor Cyan
foreach ($name in @("maze_server.exe", "maze_client.exe")) {
    $dstExe = Join-Path $distDir $name
    if (Test-Path -LiteralPath $dstExe) {
        try {
            $fs = [System.IO.File]::Open($dstExe, 'Open', 'ReadWrite', 'None'); $fs.Close()
        } catch {
            throw "$dstExe 正被运行中的进程占用，请先关闭 maze_client.exe / maze_server.exe。"
        }
    }
}
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
Copy-Item -LiteralPath (Join-Path $objDir "bin\maze_server.exe"), (Join-Path $objDir "bin\maze_client.exe") -Destination $distDir -Force
foreach ($sub in @("frontend", "maps", "data")) {
    $targetSub = Join-Path $distDir $sub
    if (Test-Path -LiteralPath $targetSub) { Remove-Item -LiteralPath $targetSub -Recurse -Force }
    New-Item -ItemType Directory -Path $targetSub -Force | Out-Null
}
Copy-Item -Path (Join-Path $projRoot "modules\member_b_frontend\*") -Destination (Join-Path $distDir "frontend") -Recurse -Force
Copy-Item -Path (Join-Path $projRoot "maps\*.txt") -Destination (Join-Path $distDir "maps") -Force
Copy-Item -Path (Join-Path $projRoot "data\*") -Destination (Join-Path $distDir "data") -Force

Write-Host "[3/3] 完成：$distDir" -ForegroundColor Green
Write-Host "      启动客户端: .\dist\maze_client.exe" -ForegroundColor Gray
Write-Host "      启动服务端: .\dist\maze_server.exe" -ForegroundColor Gray
