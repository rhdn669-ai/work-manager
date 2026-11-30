// 메일 살림 — 사내 서버판. 구글 함수 두 개(sendPurchaseOrderEmail · fetchMailReplies)를
// 그대로 옮겨 온 것이라, 하는 일과 지키는 것이 예전과 같다.
//
//   ① POST /send   발주서·메일발송·마감내역요청 세 곳이 부른다 (네이버 SMTP)
//   ② 5분마다      네이버 메일함에서 «우리 메일의 답장만» 거두어 mail_replies 에 담는다
//
// 자료는 PostgREST 로 넣고 뺀다 — DB 비밀번호를 여기에 두지 않기 위해서다.
import http from 'node:http';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

// 시크릿에 섞일 수 있는 BOM·zero-width·공백 제거 (구글 함수와 같은 규칙)
const clean = (v) =>
  String(v || '')
    .replace(/[﻿​-‍⁠]/g, '')
    .trim();

// 아이디는 메일 주소에 쓰이는 글자만 남긴다 — 한글 입력기가 켜진 채로 적어
// 「ㅇ」의 남은 바이트가 앞에 붙는 일이 있었다 (2026-09-11).
const NAVER_USER = clean(process.env.NAVER_USER).replace(/[^A-Za-z0-9._%+@-]/g, '');
const NAVER_PASS = clean(process.env.NAVER_PASS);
const JWT_SECRET = clean(process.env.JWT_SECRET);
const REST = clean(process.env.REST_URL) || 'http://rest:3000';
const SERVICE_KEY = clean(process.env.SERVICE_ROLE_KEY);
const PORT = Number(process.env.PORT || 3000);
// 2분 — 5분이면 답장이 수집 직후에 오면 화면에 뜨기까지 5분 가까이 걸렸다(2026-10-06 성지티앤엠·상진미크론).
// 1분은 네이버가 잦은 접속을 막으면 발송까지 같이 막힐 수 있어 2분으로 둔다
const FETCH_EVERY_MS = 2 * 60 * 1000;

const FROM_ADDR = NAVER_USER.includes('@') ? NAVER_USER : `${NAVER_USER}@naver.com`;

// ── 자료 넣고 빼기 ────────────────────────────────────────────
// 표 모양은 앱과 같다: id text + data jsonb.
const REST_HEAD = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

async function dbGet(table, id) {
  const r = await fetch(`${REST}/${table}?id=eq.${encodeURIComponent(id)}&select=id,data`, {
    headers: { ...REST_HEAD, 'Accept-Profile': 'wm' },
  });
  if (!r.ok) throw new Error(`${table} 읽기 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function dbPut(table, id, data) {
  const r = await fetch(`${REST}/${table}`, {
    method: 'POST',
    headers: { ...REST_HEAD, 'Content-Profile': 'wm', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ id, data }]),
  });
  if (!r.ok) throw new Error(`${table} 저장 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ── 누가 부르는지 확인 ────────────────────────────────────────
// 로그인한 직원만 보낼 수 있다. 사내 서버가 내준 표(JWT)를 그 자리에서 검산한다.
// 구글 때는 함수 주소만 알면 누구나 부를 수 있었다(토큰 검사를 2026-07-06 에 뗐다).
function verifyToken(auth) {
  const m = /^Bearer\s+(.+)$/i.exec(String(auth || ''));
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const expect = crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url');
  // 길이가 다르면 timingSafeEqual 이 던진다 — 길이가 다른 것 자체가 위조라는 뜻
  if (s.length !== expect.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expect))) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!claims.exp || claims.exp * 1000 < Date.now()) return null;
  if (claims.role !== 'authenticated' && claims.role !== 'service_role') return null;
  return claims;
}

// ── 보내기 ────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  host: 'smtp.naver.com',
  port: 465,
  secure: true,
  auth: { user: NAVER_USER, pass: NAVER_PASS },
  pool: true,
  maxConnections: 1,
});

async function sendMail({ to, cc, subject, html, attachments, messageId, inReplyTo, references }) {
  if (!to || !subject) {
    const e = new Error('수신자와 제목은 필수입니다.');
    e.status = 400;
    throw e;
  }

  try {
    await transporter.verify();
  } catch (e) {
    const err = new Error(`네이버 SMTP 로그인 실패: ${e.response || e.message}`);
    err.status = 401;
    throw err;
  }

  // 첨부는 앱이 base64 로만 보낸다 — path/href/raw 처럼 서버 파일을 읽게 만드는 칸은 버린다.
  const safeAttachments = (Array.isArray(attachments) ? attachments : [])
    .map((a) => {
      const out = {
        filename: String((a && a.filename) || 'attachment'),
        content: a && a.content,
        encoding: 'base64',
      };
      if (a && a.contentType) out.contentType = String(a.contentType);
      if (a && a.cid) out.cid = String(a.cid); // 명함 같은 본문 삽입 그림
      if (a && a.contentDisposition === 'inline') out.contentDisposition = 'inline';
      return out;
    })
    .filter((a) => typeof a.content === 'string' && a.content.length > 0);

  // 답장 추적 번호 — 형식이 어긋나면 메일 서버가 통째로 거부한다.
  const safeMessageId = /^<[A-Za-z0-9._-]+@[A-Za-z0-9.-]+>$/.test(String(messageId || ''))
    ? String(messageId)
    : undefined;

  // 회신 머리글 — 업체 메일함에서 같은 대화로 잇는다 (2026-10-01 앱에서 회신).
  // 번호 모양이 아닌 것은 버린다 — 머리글에 엉뚱한 글이 끼면 메일 서버가 거부한다.
  const ID = /^<[^<>\s]+@[^<>\s]+>$/;
  const safeInReplyTo = ID.test(String(inReplyTo || '').trim()) ? String(inReplyTo).trim() : undefined;
  const safeRefs = String(references || '')
    .split(/\s+/)
    .filter((x) => ID.test(x))
    .slice(-20)
    .join(' ');

  // 참조 — 주소 모양인 것만 싣는다 (2026-11-12 발주서 메일 「참조」 칸)
  const safeCc = String(cc || '')
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter((x) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x))
    .slice(0, 20)
    .join(', ');

  const info = await transporter.sendMail({
    from: `"(주)아이오피엔" <${FROM_ADDR}>`,
    to,
    ...(safeCc ? { cc: safeCc } : {}),
    subject,
    html,
    attachments: safeAttachments,
    ...(safeMessageId ? { messageId: safeMessageId } : {}),
    ...(safeInReplyTo ? { inReplyTo: safeInReplyTo } : {}),
    ...(safeRefs ? { references: safeRefs } : {}),
  });

  // 우리가 준 번호를 네이버가 덮어쓸 수 있다. 실제로 나간 값을 돌려줘야 답장을 찾는다.
  return { success: true, messageId: info?.messageId || safeMessageId || '' };
}

// ── 답장 거두기 ───────────────────────────────────────────────
// 지키는 것 셋: ① 남의 메일은 헤더만 보고 지나간다 ② 읽음 표시를 건드리지 않는다
// ③ 처리한 UID 를 적어 두어 같은 답장을 두 번 담지 않는다.
function threadKeyOf(headerValue) {
  const m = String(headerValue || '').match(/<(wm-[A-Za-z0-9-]+)@/);
  return m ? m[1] : '';
}

function findThreadKey(headers) {
  const pick = (name) => {
    const v = headers.get(name);
    return Array.isArray(v) ? v.join(' ') : v || '';
  };
  return threadKeyOf(pick('in-reply-to')) || threadKeyOf(pick('references'));
}

// 번호 없이 오는 답장 — 짝 찾기 보조 (2026-10-01).
// 성준전기처럼 답장에 In-Reply-To 를 «<>» 로 비워 보내는 메일 시스템이 있다. 그러면 번호로는
// 못 찾으니, «보낸 사람 = 우리가 보낸 메일의 받는 사람» 이고 «우리 제목이 답장 제목 안에 그대로»
// 있을 때만 짝으로 본다. 둘 다 맞아야 한다 — 제목만 보면 같은 발주를 받은 다른 업체와 섞인다.
const normSubject = (s) =>
  String(s || '')
    .replace(/\[External Mail\]/gi, '')
    .replace(/^\s*((re|fw|fwd|답장|회신|전달)\s*[:：]\s*)+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
const FALLBACK_DAYS = 60;

// HTML 로만 오는 답장 — 이카운트(ECount) 메일처럼 글자 본문 없이 HTML 만 보내는 곳이 있다.
// 그대로 두면 앱에 본문이 빈칸으로 뜬다 (2026-10-01 성준전기). 태그를 걷어 글자로 담는다.
function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function findThreadBySubject(fromAddr, subject) {
  const addr = String(fromAddr || '').trim().toLowerCase();
  const subj = normSubject(subject);
  if (!addr || !subj.includes('아이오피엔')) return null;
  const since = new Date(Date.now() - FALLBACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const q =
    `${REST}/mail_threads?select=id,data` +
    `&data->>to=ilike.${encodeURIComponent(`*${addr}*`)}` +
    `&data->>sentAt=gte.${encodeURIComponent(since)}`;
  const r = await fetch(q, { headers: { ...REST_HEAD, 'Accept-Profile': 'wm' } });
  if (!r.ok) throw new Error(`mail_threads 찾기 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const hits = (await r.json())
    .map((t) => ({ ...t, ns: normSubject(t.data?.subject) }))
    .filter((t) => t.ns && subj.includes(t.ns));
  if (!hits.length) return null;
  // 가장 긴 제목(가장 구체적인 것) → 가장 최근에 보낸 것
  hits.sort((a, b) => b.ns.length - a.ns.length || String(b.data?.sentAt).localeCompare(String(a.data?.sentAt)));
  return hits[0].id;
}

async function replyByMessageId(messageId) {
  const r = await fetch(`${REST}/mail_replies?select=id&data->>messageId=eq.${encodeURIComponent(messageId)}&limit=1`, {
    headers: { ...REST_HEAD, 'Accept-Profile': 'wm' },
  });
  if (!r.ok) return false;
  return (await r.json()).length > 0;
}

// imapflow 가 주는 헤더는 Buffer 라 직접 푼다
function parseHeaders(buf) {
  const out = new Map();
  const text = buf.toString('utf8');
  let lastKey = '';
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s/.test(raw) && lastKey) {
      out.set(lastKey, `${out.get(lastKey)} ${raw.trim()}`); // 접힌 줄 잇기
      continue;
    }
    const i = raw.indexOf(':');
    if (i < 0) continue;
    lastKey = raw.slice(0, i).trim().toLowerCase();
    out.set(lastKey, raw.slice(i + 1).trim());
  }
  return out;
}

function describeError(err) {
  const bits = [err?.message || String(err)];
  if (err?.code) bits.push(`code=${err.code}`);
  if (err?.authenticationFailed) bits.push('인증실패');
  if (err?.responseText) bits.push(`응답="${err.responseText}"`);
  if (err?.serverResponseCode) bits.push(`서버코드=${err.serverResponseCode}`);
  return bits.join(' · ');
}

const makeImap = () =>
  new ImapFlow({
    host: 'imap.naver.com',
    port: 993,
    secure: true,
    auth: { user: NAVER_USER.split('@')[0], pass: NAVER_PASS },
    logger: false,
    // 네이버가 굼뜰 때 기본값보다 일찍 포기하지 않게 넉넉히 준다
    greetingTimeout: 30000,
    socketTimeout: 120000,
    connectionTimeout: 30000,
  });

let busy = false;

async function fetchReplies() {
  if (busy) return { skipped: true };
  busy = true;
  try {
    const rows = await dbGet('mail_sync_state', 'naver');
    const state = rows[0]?.data || {};
    const lastUid = Number(state.lastUid) || 0;

    let found = 0;
    let saved = 0;
    let maxUid = lastUid;

    // 한 번 실패하면 잠깐 쉬고 다시. 동시 접속이 몰렸을 때 그냥 넘어가면
    // 그 사이 온 답장을 다음 차례까지 못 본다.
    let client = makeImap();
    try {
      await client.connect();
    } catch (first) {
      console.warn(`IMAP 첫 접속 실패 — 다시 시도합니다: ${describeError(first)}`);
      await new Promise((r) => setTimeout(r, 5000));
      client = makeImap();
      await client.connect();
    }

    // 훑을 폴더 — 받은편지함만 보면 안 된다. 네이버 «자동 분류»가 업체 답장을 「구매」·「고객사/…」
    // 같은 폴더로 옮겨, 그쪽 답장이 한 건도 안 들어왔다 (2026-10-01 에이티에스피·성지티앤엠·메티스).
    // 우리가 보낸 것·쓰다 만 것·지운 것만 뺀다. 스팸함은 본다 — 답장이 스팸으로 빠지기도 한다.
    const SKIP_USE = new Set(['\\Sent', '\\Drafts', '\\Trash']);
    const SKIP_PATH = new Set(['Sent Messages', 'Drafts', 'Deleted Messages', '내게쓴메일함']);
    const lastByBox = { ...(state.lastUidByBox || {}) };
    try {
      const boxes = (await client.list()).filter(
        (b) => !b.flags?.has('\\Noselect') && !SKIP_USE.has(b.specialUse) && !SKIP_PATH.has(b.path),
      );
      for (const box of boxes) {
        // 폴더마다 어디까지 봤는지 따로 적는다. 처음 보는 폴더는 받은편지함이 멈춘 자리부터
        // (네이버는 UID 를 폴더를 가리지 않고 이어 매긴다)
        const boxLast = Number(lastByBox[box.path] ?? lastUid) || 0;
        let boxMax = boxLast;
        // readOnly — 대표님 메일함의 읽음 표시를 건드리지 않는다
        const lock = await client.getMailboxLock(box.path, { readonly: true });
        try {
          const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
          const searchOpts = boxLast > 0 ? { uid: `${boxLast + 1}:*` } : { since };

          // 먼저 훑기만 한다. IMAP 은 한 번에 한 명령만 받으므로, 이 루프 안에서
          // 본문 받기를 부르면 두 명령이 겹쳐 연결이 끊긴다.
          const mine = [];
          const orphans = [];
          for await (const msg of client.fetch(searchOpts, {
            uid: true,
            envelope: true,
            headers: ['in-reply-to', 'references'],
          })) {
            // «마지막 UID:*» 는 새 메일이 없어도 마지막 한 통을 돌려준다 — 이미 본 것은 넘긴다
            if (boxLast > 0 && msg.uid <= boxLast) continue;
            if (msg.uid > boxMax) boxMax = msg.uid;
            found += 1;
            const key = findThreadKey(msg.headers ? parseHeaders(msg.headers) : new Map());
            if (key) mine.push({ uid: msg.uid, key });
            else if (/아이오피엔/.test(msg.envelope?.subject || '')) {
              // 번호가 없는 우리 제목 메일 — 훑기가 끝난 뒤 보낸 사람·제목으로 짝을 찾는다
              const from = msg.envelope?.from?.[0]?.address || '';
              orphans.push({ uid: msg.uid, from, subject: msg.envelope?.subject || '' });
            }
          }

          for (const o of orphans) {
            const key = await findThreadBySubject(o.from, o.subject).catch((e) => {
              console.warn(`제목으로 짝 찾기 실패 (${box.path} uid ${o.uid}) — ${describeError(e)}`);
              return null;
            });
            if (key) mine.push({ uid: o.uid, key, bySubject: true });
          }

          // 훑기가 끝난 뒤에야 본문을 가져온다
          for (const { uid, key, bySubject } of mine) {
            const t = await dbGet('mail_threads', key);
            if (!t.length) continue; // 번호는 우리 것인데 기록이 없다(옛 메일 등)
            const thread = t[0].data || {};

            const replyId = `${key}_${uid}`;
            const already = await dbGet('mail_replies', replyId);
            // 이미 담았어도 본문이 비어 있으면(HTML 전용 메일을 예전 방식으로 담은 것) 다시 채운다
            if (already.length && (already[0].data?.text || '').trim()) continue;

            const full = await client.download(uid, undefined, { uid: true });
            const parsed = await simpleParser(full.content);
            // 폴더를 옮긴 같은 메일은 UID 가 달라진다 — 메일 고유번호로 한 번 더 거른다
            if (!already.length && parsed.messageId && (await replyByMessageId(parsed.messageId))) continue;

            await dbPut('mail_replies', replyId, {
              threadKey: key,
              uid,
              box: box.path,
              messageId: parsed.messageId || '',
              kind: thread.kind || '',
              purchaseId: thread.purchaseId || '',
              vendor: thread.vendor || '',
              monthKey: thread.monthKey || '',
              from: parsed.from?.text || '',
              subject: parsed.subject || '',
              // 아주 긴 글은 잘라 담는다. 글자 본문이 없으면 HTML 을 글자로
              text: ((parsed.text || '').trim() || htmlToText(typeof parsed.html === 'string' ? parsed.html : '')).slice(
                0,
                20000,
              ),
              // 첨부는 「무엇이 몇 개 왔는지」만. 파일 자체는 네이버에 있다.
              // 본문에 박힌 그림(명함·서명 — 이름 없이 contentId 만 있는 것)은 첨부가 아니다
              attachments: (parsed.attachments || [])
                .filter((a) => a.filename || !a.contentId)
                .map((a) => ({
                  filename: a.filename || '(이름 없음)',
                  size: a.size || 0,
                  contentType: a.contentType || '',
                })),
              receivedAt: (parsed.date || new Date()).toISOString(),
              matchedBy: bySubject ? 'subject' : 'header', // 번호 없이 제목·보낸 사람으로 찾은 답장인지
              createdAt: new Date().toISOString(),
            });
            saved += 1;
          }
        } catch (e) {
          // 한 폴더가 막혀도 나머지는 본다 — 그 폴더는 자리를 안 옮기니 다음 차례에 다시 본다
          console.warn(`${box.path} 읽기 실패 — ${describeError(e)}`);
          boxMax = boxLast;
        } finally {
          lock.release();
        }
        lastByBox[box.path] = boxMax;
        if (box.path === 'INBOX' && boxMax > maxUid) maxUid = boxMax;
      }
    } finally {
      await client.logout().catch(() => {});
    }

    await dbPut('mail_sync_state', 'naver', {
      lastUid: maxUid,
      lastUidByBox: lastByBox,
      lastRunAt: new Date().toISOString(),
      lastFound: found,
      lastSaved: saved,
    });
    console.log(`메일 확인 ${found}통 · 답장 ${saved}건 저장 (uid ~${maxUid})`);
    return { found, saved, lastUid: maxUid };
  } finally {
    busy = false;
  }
}

// ── 비밀번호 — 앱 직원 기록과 서버 로그인 계정을 함께 바꾼다 (2026-10-01) ────────────
// 사내 서버로 옮긴 뒤 로그인이 «서버 로그인 계정(GoTrue)» 과 «앱 직원 기록(wm.users)» 두 곳을
// 확인하는데, 관리자 「초기화」·직원 「비밀번호 설정」은 직원 기록만 바꿔 둘이 어긋났다
// (초기화 뒤 아이디만으로 못 들어감 · 바꾼 비밀번호로 못 들어감 · 새 직원은 서버 계정이 없음).
// 서버 계정을 바꾸려면 관리 열쇠가 필요해 여기서 한다.
const GOTRUE = clean(process.env.GOTRUE_URL) || 'http://auth:9999';
const LOGIN_DOMAIN = 'iopn.local';

async function userByCode(code) {
  const r = await fetch(
    `${REST}/users?select=id,data&data->>code=eq.${encodeURIComponent(code)}&limit=1`,
    { headers: { ...REST_HEAD, 'Accept-Profile': 'wm' } },
  );
  if (!r.ok) throw new Error(`직원 찾기 실패 ${r.status}`);
  return (await r.json())[0] || null;
}

async function patchUser(id, patch) {
  const r = await fetch(`${REST}/rpc/doc_merge`, {
    method: 'POST',
    headers: REST_HEAD,
    body: JSON.stringify({ p_schema: 'wm', p_table: 'users', p_id: id, p_patch: patch }),
  });
  if (!r.ok) throw new Error(`직원 기록 저장 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const GT_HEAD = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };

// 서버 로그인 계정의 비밀번호를 정한다 — 계정이 없으면 만든다(관리자 화면에서 새로 넣은 직원)
// 로그인 서버는 6자 미만을 받지 않는다 — 짧은 비밀번호에만 꼬리를 붙인다. 앱 serverAuth.toServerPw 와 같은 규칙
const toServerPw = (pw) => (String(pw).length < 6 ? `${pw}·IOPN` : String(pw));

async function setLoginPassword(code, rawPassword) {
  const password = toServerPw(rawPassword);
  const email = `${String(code).toLowerCase()}@${LOGIN_DOMAIN}`;
  const list = await fetch(`${GOTRUE}/admin/users?per_page=1000`, { headers: GT_HEAD });
  if (!list.ok) throw new Error(`로그인 계정 목록 실패 ${list.status}`);
  const found = ((await list.json()).users || []).find((u) => String(u.email || '').toLowerCase() === email);
  const r = found
    ? await fetch(`${GOTRUE}/admin/users/${found.id}`, {
        method: 'PUT',
        headers: GT_HEAD,
        body: JSON.stringify({ password }),
      })
    : await fetch(`${GOTRUE}/admin/users`, {
        method: 'POST',
        headers: GT_HEAD,
        body: JSON.stringify({ email, password, email_confirm: true }),
      });
  if (!r.ok) throw new Error(`로그인 계정 비밀번호 설정 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const randomPassword = () => crypto.randomBytes(24).toString('base64url');
const okPassword = (pw) => typeof pw === 'string' && pw.length >= 4 && pw.length <= 72;

// 관리자 — 직원 비밀번호를 정하거나(password) 초기화한다(password 가 빈 값).
// 초기화하면 서버 계정은 아무도 모르는 값으로 바꿔 옛 비밀번호를 막고, 그 직원이
// 아이디만 넣고 들어와 새 비밀번호를 정하게 한다(기한 없음 — 2026-10-20).
async function adminSetPassword(claims, { code, password }) {
  const callerCode = String(claims.email || '').split('@')[0];
  const caller = callerCode ? await userByCode(callerCode) : null;
  if (caller?.data?.role !== 'admin') throw Object.assign(new Error('관리자만 할 수 있습니다.'), { status: 403 });
  const target = code ? await userByCode(String(code)) : null;
  if (!target) throw Object.assign(new Error('그 코드의 직원이 없습니다.'), { status: 404 });
  if (password) {
    if (!okPassword(password)) throw Object.assign(new Error('비밀번호는 4~72자로 정해 주세요.'), { status: 400 });
    await setLoginPassword(code, password);
    await patchUser(target.id, { password, pwResetAt: null });
    return { ok: true, mode: 'set' };
  }
  await setLoginPassword(code, randomPassword());
  await patchUser(target.id, { password: '', pwResetAt: new Date().toISOString() });
  return { ok: true, mode: 'reset' };
}

// 초기화된 직원 — 아이디만으로 들어와 새 비밀번호를 정한다. 로그인 전이라 표(JWT)가 없다.
// 관리자가 만들거나 초기화한(pwResetAt) 직원이 아직 비밀번호를 안 정했으면 언제든 받는다.
// 24시간 제한·10분 10번 제한은 대표님 결정으로 뺐다 — 새 직원이 며칠 뒤 들어와 자꾸 막혔다
// (2026-10-20 대표님 「시간제한 풀고 로그인 등록하는 인원 제한 풀어줘」, 위험 설명 뒤 A안 승인).
// 한 번 정하면 pwResetAt 이 지워져 다시는 이 길로 못 들어온다.
async function firstLoginSetPassword({ code, password }) {
  const k = String(code || '').toLowerCase();
  const target = k ? await userByCode(String(code)) : null;
  // 퇴사자는 이 길로도 못 들어온다 (2026-11-30 대표님 「권한이 없는 코드라고 해주고 로그인 차단」)
  const resetOpen = target && target.data?.isActive !== false && !target.data?.password && !!target.data?.pwResetAt;
  // 없는 코드·초기화 안 된 직원은 같은 말로 거절한다 — 코드가 있는지 알려 주지 않는다
  if (!resetOpen)
    throw Object.assign(new Error('비밀번호를 입력해 주세요. (관리자가 초기화한 직원만 아이디로 들어올 수 있습니다)'), {
      status: 403,
    });
  if (!okPassword(password)) throw Object.assign(new Error('비밀번호는 4자 이상으로 정해 주세요.'), { status: 400 });
  await setLoginPassword(code, password);
  await patchUser(target.id, { password, pwResetAt: null });
  return { ok: true };
}

// 퇴사 — 서버 로그인 계정을 막는다(풀면 다시 연다). 앱만 막으면 서버 자료로 바로 가는 길이 남는다
// (2026-11-30 대표님 「권한이 없는 코드라고 해주고 로그인 차단」 · 「나머지 2 3 이어서 실행」).
// 계정이 없던 직원(서버 계정을 만든 적 없음)은 막을 것이 없으니 그대로 둔다.
async function adminSetResigned(claims, { code, resigned }) {
  const callerCode = String(claims.email || '').split('@')[0];
  const caller = callerCode ? await userByCode(callerCode) : null;
  if (caller?.data?.role !== 'admin') throw Object.assign(new Error('관리자만 할 수 있습니다.'), { status: 403 });
  if (!code) throw Object.assign(new Error('코드가 없습니다.'), { status: 400 });
  const email = `${String(code).toLowerCase()}@${LOGIN_DOMAIN}`;
  const list = await fetch(`${GOTRUE}/admin/users?per_page=1000`, { headers: GT_HEAD });
  if (!list.ok) throw new Error(`로그인 계정 목록 실패 ${list.status}`);
  const found = ((await list.json()).users || []).find((u) => String(u.email || '').toLowerCase() === email);
  if (!found) return { ok: true, account: false };
  const r = await fetch(`${GOTRUE}/admin/users/${found.id}`, {
    method: 'PUT',
    headers: GT_HEAD,
    // 100년 — 사실상 영구. 풀 때는 'none'
    body: JSON.stringify({ ban_duration: resigned ? '876000h' : 'none' }),
  });
  if (!r.ok) throw new Error(`로그인 계정 ${resigned ? '막기' : '풀기'} 실패 ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return { ok: true, account: true, banned: !!resigned };
}

// ── 문 열기 ───────────────────────────────────────────────────
const MAX_BODY = 30 * 1024 * 1024; // 발주서 PDF 첨부가 붙는다

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('보낼 것이 너무 큽니다'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// 첫 로그인 두드리기 막기 (2026-10-20 대표님 「진행」 — 시간·코드별 제한을 푼 대신)
//  · 같은 기기(IP) 1분 30번 — 직원 한 명은 절대 닿지 않는 수
//  · 전체 1분 120번 — 주소를 속여 기기를 바꿔 가며 두드려도 여기서 걸린다
// 기기 주소는 요청이 고칠 수 있는 맨 앞 값이 아니라, 우리 쪽 관문(터널·Kong)이 붙인 맨 뒤 값을 쓴다.
// 기록이 많아지면 통째로 지우지 않고 1분 지난 것만 지운다 — 일부러 채워 초기화하지 못하게
const ipTries = new Map();
let allTries = { n: 0, at: 0 };
function tooManyTries(req) {
  const now = Date.now();
  if (now - allTries.at > 60 * 1000) allTries = { n: 0, at: now };
  allTries.n += 1;
  if (allTries.n > 120) return true;
  const fwd = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const ip = fwd[fwd.length - 1] || req.socket?.remoteAddress || '';
  if (ipTries.size > 5000) for (const [k, v] of ipTries) if (now - v.at > 60 * 1000) ipTries.delete(k);
  const t = ipTries.get(ip);
  if (!t || now - t.at > 60 * 1000) {
    ipTries.set(ip, { n: 1, at: now });
    return false;
  }
  t.n += 1;
  return t.n > 30;
}

const server = http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
  };
  const url = (req.url || '').split('?')[0].replace(/\/+$/, '') || '/';

  try {
    if (url === '/health') return send(200, { ok: true, user: FROM_ADDR, cc: true });

    if (url === '/send' && req.method === 'POST') {
      if (!verifyToken(req.headers.authorization)) return send(401, { error: '로그인이 필요합니다.' });
      const data = JSON.parse((await readBody(req)) || '{}');
      const out = await sendMail(data);
      return send(200, out);
    }

    if (url === '/auth/admin-set' && req.method === 'POST') {
      const claims = verifyToken(req.headers.authorization);
      if (!claims) return send(401, { error: '로그인이 필요합니다.' });
      return send(200, await adminSetPassword(claims, JSON.parse((await readBody(req)) || '{}')));
    }

    if (url === '/auth/resign' && req.method === 'POST') {
      const claims = verifyToken(req.headers.authorization);
      if (!claims) return send(401, { error: '로그인이 필요합니다.' });
      return send(200, await adminSetResigned(claims, JSON.parse((await readBody(req)) || '{}')));
    }

    if (url === '/auth/first-login' && req.method === 'POST') {
      if (tooManyTries(req)) return send(429, { error: '시도가 너무 많아요. 1분 뒤에 다시 해 주세요.' });
      return send(200, await firstLoginSetPassword(JSON.parse((await readBody(req)) || '{}')));
    }

    // 손으로 한 번 돌려 보기 — 5분을 기다리지 않고 확인할 때
    if (url === '/fetch' && req.method === 'POST') {
      if (!verifyToken(req.headers.authorization)) return send(401, { error: '로그인이 필요합니다.' });
      return send(200, await fetchReplies());
    }

    return send(404, { error: '없는 길입니다.' });
  } catch (e) {
    console.error(`${url} 실패 — ${describeError(e)}`);
    return send(e.status || 500, { error: e.message || String(e) });
  }
});

server.listen(PORT, () => console.log(`메일 살림 시작 — ${PORT} 번, 보내는 이 ${FROM_ADDR}`));

// 답장 거두기: 시작 1분 뒤 한 번, 그 뒤로 5분마다.
// 실패해도 lastUid 를 그대로 두므로 다음 차례에 놓친 메일부터 다시 본다.
const tick = () => fetchReplies().catch((e) => console.error(`답장 거두기 실패 — ${describeError(e)}`));
setTimeout(() => {
  tick();
  setInterval(tick, FETCH_EVERY_MS);
}, 60 * 1000);
