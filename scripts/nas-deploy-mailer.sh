#!/usr/bin/env bash
# NAS 메일 살림(supabase-mailer) 교체 — nas/mailer/server.mjs 를 올리고 그 컨테이너만 다시 빌드·시작한다.
# 바꾸기 전 server.mjs 는 server.mjs.bak-<날짜시각> 으로 남긴다. 되돌리려면 그 파일로 바꾸고 다시 빌드.
# (2026-10-01 비밀번호 초기화·첫 로그인 길 추가 — 대표님이 직접 실행)
set -euo pipefail
cd "$(dirname "$0")/.."
node --check nas/mailer/server.mjs
STAMP=$(date +%Y%m%d-%H%M)
cat nas/mailer/server.mjs | ssh -o BatchMode=yes -o ConnectTimeout=15 \
  -o UserKnownHostsFile=C:/ProgramData/iopn/known_hosts -i C:/ProgramData/iopn/id_nas \
  iopn2024@192.168.219.45 "sudo -n sh -c 'D=/volume1/docker/supabase/mailer; cp -p \$D/server.mjs \$D/server.mjs.bak-$STAMP && cat > \$D/server.mjs && cd /volume1/docker/supabase && /usr/local/bin/docker-compose build mailer 2>&1 | tail -1 && /usr/local/bin/docker-compose up -d mailer 2>&1 | tail -1'" 2>&1 | grep -v '^\*\*'
echo "끝 — 메일 살림을 새로 올렸습니다 (백업: server.mjs.bak-$STAMP)"
