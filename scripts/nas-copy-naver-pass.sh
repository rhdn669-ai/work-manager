#!/usr/bin/env bash
# 네이버 메일 비밀번호를 Firebase(지금 발송이 되는 쪽)에서 NAS 메일 살림으로 옮긴다 (2026-09-30).
# NAS 쪽 값이 틀려 9/14부터 보내기·답장 받기가 모두 로그인 실패였다.
# 비밀번호는 화면·파일에 남기지 않는다 — 파이프로만 흘려 NAS .env 의 NAVER_PASS 한 줄을 바꾼다.
# 바꾸기 전 .env 는 .env.bak-20260930 으로 남긴다.
set -euo pipefail
cd "$(dirname "$0")/.."

P="$(npx firebase functions:secrets:access NAVER_PASS 2>/dev/null | tr -d '\r\n' | sed 's/^\xEF\xBB\xBF//')"
if [ -z "$P" ]; then
  echo "Firebase 에서 비밀번호를 못 읽었습니다 — firebase login 상태를 확인해 주세요." >&2
  exit 1
fi
echo "Firebase 비밀번호 ${#P}글자를 읽었습니다. NAS 로 옮깁니다…"

printf '%s\n' "$P" | ssh -o BatchMode=yes -o ConnectTimeout=15 \
  -o UserKnownHostsFile=C:/ProgramData/iopn/known_hosts -i C:/ProgramData/iopn/id_nas \
  iopn2024@192.168.219.45 'sudo -n sh -c '"'"'
    IFS= read -r V
    E=/volume1/docker/supabase/.env
    cp -p "$E" "$E.bak-20260930"
    V="$V" awk "BEGIN{v=ENVIRON[\"V\"]} /^NAVER_PASS=/{print \"NAVER_PASS=\" v; next} {print}" "$E.bak-20260930" > "$E"
    echo "NAS .env 바꿈 — NAVER_PASS $(grep ^NAVER_PASS= "$E" | cut -d= -f2- | tr -d "\r\n" | wc -c)글자"
    cd /volume1/docker/supabase && /usr/local/bin/docker-compose up -d mailer 2>&1 | tail -2
  '"'"'' 2>&1 | grep -v '^\*\*'
echo "끝 — 5분 안에 답장 수집이 다시 돕니다."
