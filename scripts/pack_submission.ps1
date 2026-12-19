<#
.SYNOPSIS
    生成符合课程提交规范的干净源码压缩包（严格排除 build/、dist/、.git/、编译产物与个人配置）
#>
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$projRoot = Split-Path -Parent $PSScriptRoot
$outDir   = Join-Path $projRoot "submission"
$stageDir = Join-Path $outDir "MazeBattleSystem"
$zipPath  = Join-Path $outDir "MazeBattleSystem_Submission.zip"

if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
if (Test-Path -LiteralPath $zipPath)  { Remove-Item -LiteralPath $zipPath -Force }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

# 仅复制干净源码、资源、脚本与全套交付文档
$includeFiles = @(
    "CMakeLists.txt",
    "README.md",
    ".gitignore",
    "数据结构课程设计任务书.docx"
)
$includeDirs = @(
    "modules",
    "integration",
    "maps",
    "data",
    "scripts",
    "docs"
)

foreach ($f in $includeFiles) {
    $src = Join-Path $projRoot $f
    if (Test-Path -LiteralPath $src) {
        Copy-Item -LiteralPath $src -Destination $stageDir -Force
    }
}

foreach ($d in $includeDirs) {
    $src = Join-Path $projRoot $d
    if (Test-Path -LiteralPath $src) {
        Copy-Item -LiteralPath $src -Destination $stageDir -Recurse -Force
    }
}

# 清理任何潜在临时文件或编译残留
$badPatterns = @("*.exe", "*.dll", "*.obj", "*.o", "*.a", "*.lib", "*.pdb", "*.log", "*.tmp", "~$*")
Get-ChildItem -LiteralPath $stageDir -Recurse -File | Where-Object {
    $name = $_.Name
    $matched = $false
    foreach ($pat in $badPatterns) {
        if ($name -like $pat) { $matched = $true; break }
    }
    $matched
} | Remove-Item -Force

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
Remove-Item -LiteralPath $stageDir -Recurse -Force

$zipInfo = Get-Item -LiteralPath $zipPath
Write-Host "[OK] 干净课程提交包已生成: $zipPath ($([Math]::Round($zipInfo.Length / 1KB, 1)) KB)" -ForegroundColor Green
Write-Host "     已排除: .git/, build/, dist/, submission/, 编译产物与个人 IDE 配置" -ForegroundColor Gray
