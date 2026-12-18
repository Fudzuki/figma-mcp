#!/usr/bin/env bash
# figma-mcp を AI ツール（MCP クライアント）に登録する（macOS・Linux）。Windows は scripts/install.ps1。
#   bash scripts/install.sh                       見つかったクライアントすべてに登録する
#   bash scripts/install.sh --client codex,gemini  指定したクライアントだけ
#   bash scripts/install.sh --dry-run             何をするかを表示するだけ
#   bash scripts/install.sh --uninstall           登録を外す
#
# Node.js 22 以上があるか確かめ（なければ Homebrew で入れる）、あとは scripts/install.mjs に任せる。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_MIN=22

if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Node.js を入れます"
    brew install node
  else
    echo "Node.js（${NODE_MIN} 以上）が見つかりません。https://nodejs.org から入れてから流し直してください。" >&2
    exit 1
  fi
fi

major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$major" -lt "$NODE_MIN" ]; then
  echo "Node.js が古いです（$(node --version)）。${NODE_MIN} 以上にしてから流し直してください（brew upgrade node / nvm install ${NODE_MIN} など）。" >&2
  exit 1
fi

exec node "$ROOT/scripts/install.mjs" "$@"
