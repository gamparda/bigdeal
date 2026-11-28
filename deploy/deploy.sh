#!/usr/bin/env bash
# 빅딜 설치·업데이트: 서버에서 저장소 폴더 안에서 실행
#   ./deploy/deploy.sh          → 최신 코드 받기, 의존성 설치, 서비스 설치·재시작
#   PORT=3100 ./deploy/deploy.sh (기본 포트 3100)
# 주의: 서버가 재시작되면 진행 중인 방은 사라진다.
set -euo pipefail

cd "$(dirname "$0")/.."
DIR="$(pwd)"
PORT="${PORT:-3100}"
SERVICE=/etc/systemd/system/bigdeal.service

echo "▶ 최신 코드 받기"
git pull --ff-only

echo "▶ 의존성 설치(운영용)"
npm ci --omit=dev --no-audit --no-fund

echo "▶ 서비스 설치·갱신"
tmp="$(mktemp)"
sed -e "s|__USER__|$(id -un)|" -e "s|__DIR__|$DIR|" -e "s|__PORT__|$PORT|" deploy/bigdeal.service > "$tmp"
if ! sudo cmp -s "$tmp" "$SERVICE" 2>/dev/null; then
  sudo install -m 644 "$tmp" "$SERVICE"
  sudo systemctl daemon-reload
fi
rm -f "$tmp"
sudo systemctl enable bigdeal >/dev/null
sudo systemctl restart bigdeal

echo "▶ 상태 확인"
for i in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    curl -fsS "http://127.0.0.1:$PORT/healthz"; echo
    echo "✔ 빅딜이 127.0.0.1:$PORT 에서 실행 중"
    exit 0
  fi
  sleep 0.5
done
echo "✘ 서버가 응답하지 않아요. 로그: journalctl -u bigdeal -n 50" >&2
exit 1
