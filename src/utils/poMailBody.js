import { senderLine } from './mailTemplate';

// 발주 요청 메일 본문의 공통 문구. 발주현황 「메일 공통 문구」에서 고친 것이 있으면 그것을 쓴다
// (2026-10-14 대표님). {보내는 사람} 자리는 보낼 때 「주식회사 아이오피엔 OOO입니다.」로 바뀐다 —
// 담당자 이름이 발주 건마다 달라서 고정 글로 적을 수 없다.
export const SENDER_TOKEN = '{보내는 사람}';

export const DEFAULT_PO_MAIL_TEMPLATE = [
  '안녕하세요.',
  SENDER_TOKEN,
  '해당 건 관련하여 발주서 첨부드립니다.',
  '',
  '바쁘시겠지만 납기 및 특이사항 확인하신 후 회신 부탁드리겠습니다.',
  '감사합니다.',
].join('\n');

/** 공통 문구(template, 비면 기본) → 이 담당자 이름으로 채운 본문 */
export function renderPoMailBody(template, name) {
  const t = String(template || '').trim() ? String(template) : DEFAULT_PO_MAIL_TEMPLATE;
  return t.split(SENDER_TOKEN).join(senderLine(name));
}

/** 발주서에 저장된 본문이 «예전에 자동으로 채워진 기본 문구» 그대로인가 — 그렇다면 사람이 고친 글이
 *  아니므로 공통 문구를 따르게 비운다. 전에는 발주서를 열면 기본 문구를 채워 저장해, 공통 문구를
 *  고쳐도 이미 연 발주서에는 옛 글이 남았다 (2026-10-14) */
export function isAutoFilledBody(body, names = []) {
  const b = String(body || '').trim();
  if (!b) return true;
  return [...names, ''].some((n) => renderPoMailBody('', n).trim() === b);
}
