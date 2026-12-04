#!/usr/bin/env bash
# 네이버 앱 전용 비밀번호를 사내 메일 서버(NAS .env NAVER_PASS)에 넣는다 (2026-12-03).
# 비밀번호는 화면·파일·명령 기록에 남기지 않는다 — 입력받아 파이프로만 넘긴다.
# 바탕화면의 「메일 비밀번호 넣기.bat」이 이 파일을 부른다.
set -uo pipefail

echo "네이버 › 내정보 › 보안설정 › 애플리케이션 비밀번호 › 생성하기 로 만든 12자리를 붙여 넣으세요."
echo "(붙여 넣어도 화면에는 안 보입니다. 붙여 넣고 Enter)"
read -rsp "새 비밀번호: " P; echo
P="$(printf '%s' "$P" | tr -d ' \r\n')"
if [ ${#P} -ne 12 ]; then
  echo "12자리가 아닙니다 (${#P}자리). 다시 실행해 주세요."
  unset P; read -rp "Enter 를 누르면 닫힙니다" _; exit 1
fi

printf '%s\n' "$P" | ssh -o ConnectTimeout=15 -i ~/.ssh/id_nas iopn2024@192.168.219.45 'sudo -n sh -c '"'"'
  IFS= read -r V
  E=/volume1/docker/supabase/.env
  cp -p "$E" "$E.bak-$(date +%Y%m%d%H%M)"
  T="$E.tmp"; V="$V" awk "BEGIN{v=ENVIRON[\"V\"]} /^NAVER_PASS=/{print \"NAVER_PASS=\" v; next} {print}" "$E" > "$T" && cat "$T" > "$E" && rm -f "$T"
  cd /volume1/docker/supabase && /usr/local/bin/docker-compose up -d --force-recreate mailer 2>&1 | tail -1
'"'"'' 2>&1 | grep -v '^\*\*'
unset P

echo "메일 서버 다시 켜는 중… 40초 뒤 결과를 봅니다."
sleep 40
ssh -o ConnectTimeout=15 -i ~/.ssh/id_nas iopn2024@192.168.219.45 \
  "sudo -n /usr/local/bin/docker logs --since 1m supabase-mailer 2>&1 | tail -4" 2>/dev/null | grep -v '^\*\*' | sed -E 's/(pass)[^ ]*/\1=***/g'
echo
echo "위에 「인증실패」가 없으면 끝입니다. 창을 닫고 Claude 에게 「했어」라고 알려 주세요."
read -rp "Enter 를 누르면 닫힙니다" _
