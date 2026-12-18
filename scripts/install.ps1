# figma-mcp を AI ツール（MCP クライアント）に登録する（Windows）。macOS・Linux は scripts/install.sh。
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1                       見つかったクライアントすべてに登録する
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 --client codex,gemini  指定したクライアントだけ
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 --dry-run             何をするかを表示するだけ
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 --uninstall           登録を外す
#
# Node.js 22 以上があるか確かめ（なければ winget で入れる）、あとは scripts\install.mjs に任せる。
# 日本語を含むので UTF-8（BOM 付き）で保存する。BOM がないと Windows PowerShell 5.1 が読み違える。
$ErrorActionPreference = "Stop"

$NodeMin = 22
$Root = Split-Path -Parent $PSScriptRoot

function Update-PathFromRegistry {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "Node.js を入れます"
    winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
    # 入れたばかりの node はこのウィンドウの PATH にまだないので読み直す
    Update-PathFromRegistry
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js（$NodeMin 以上）が見つかりません。https://nodejs.org から入れてから流し直してください。"
    exit 1
  }
}

# Windows PowerShell 5.1 は外部コマンドの引数の中の " を消すので、引用符の要らない形で版を取って PowerShell 側で分ける
$major = [int]((node -p process.versions.node).Split(".")[0])
if ($major -lt $NodeMin) {
  Write-Error "Node.js が古いです（$(node --version)）。$NodeMin 以上にしてから流し直してください（winget upgrade OpenJS.NodeJS.LTS など）。"
  exit 1
}

& node (Join-Path $Root "scripts\install.mjs") @args
exit $LASTEXITCODE
