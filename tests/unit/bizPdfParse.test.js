import { describe, it, expect } from 'vitest';
import { parseBizReg, parseBank, classifyPage } from '../../src/utils/bizPdf';

// 2026-12-10 자료실 사업자등록증·통장사본 대조에서 나온 OCR 원문 꼴 (값은 지어낸 것)
describe('사업자등록증 줄 단위 파싱', () => {
  it('칸 이름이 세로로 쪼개진 줄 — 「: 값」만 있는 줄은 위 두 줄을 칸 이름으로 본다', () => {
    const t = [
      '사업자등록증',
      '(법인사업자)',
      '등록번호 : 123-81-45678',
      '법대',
      '법인명(단체명)',
      '표',
      ': 주식회사 가나다시스템',
      '자 : 홍길동',
      '개업연월 일 : 2015 년 08월 11일',
    ].join('\n');
    expect(parseBizReg(t)).toEqual({
      name: '(주)가나다시스템',
      representative: '홍길동',
      businessNumber: '123-81-45678',
    });
  });
  it('개인사업자 「호 :」「명 :」', () => {
    const t = [
      '사업자등록 증',
      '(일반과세자)',
      '등록번호 : 117-03-12345',
      '상성개',
      '호 : 라마전자',
      '명 : 김철수',
      '생년월일 : 1960년',
    ].join('\n');
    const r = parseBizReg(t);
    expect(r.name).toBe('라마전자');
    expect(r.representative).toBe('김철수');
  });
  it('칸 이름을 값으로 집지 않는다', () => {
    const r = parseBizReg('사 업 자 등 록 증 등 록 번 호 : 113-86-29600 법 인 명 (단 체명 ) 대 표 자 개 업 연 월 일');
    expect(r.name).toBe('');
    expect(r.representative).toBe('');
  });
  it('아래 여백의 「계좌번호 : …」가 있어도 사업자등록증으로 본다', () => {
    const t =
      '사업자등록증\n등록번호 : 708-88-02500\n법인명(단체명): 주식회사 바사\n● 계좌번호 : 기업은행 607-000000-04-019';
    expect(classifyPage(t)).toBe('bizreg');
  });
});

describe('통장사본 파싱', () => {
  it('뒤쪽 은행 코드표가 아니라 앞쪽 은행을 고른다', () => {
    const t = '주식회사 하나은행\n계좌번호\n776-910000-78100\n◆은행별 코드 안내\n국민 004 기업 003 하나 081';
    expect(parseBank(t)).toEqual({ bankName: '하나은행', bankAccount: '776-910000-78100' });
  });
  it('계좌번호 칸 뒤 02- 계좌는 전화번호로 버리지 않는다, 날짜는 계좌가 아니다', () => {
    const t =
      '예금주(Name)\n계좌번호 (Account No.)\nIBK 기업은행\n02-1661-0091 (평생계좌)\n출력일시\n2021-05-27 14:19:49';
    expect(parseBank(t).bankAccount).toBe('02-1661-0091');
  });
  it('개설일이 계좌보다 앞에 와도 계좌를 고른다', () => {
    const t = '계좌번호 예금과목 개설일자 2007-03-30 전화 02)852-0090 아이(주) 님 1005-001-145000 우리은행';
    expect(parseBank(t)).toEqual({ bankName: '우리은행', bankAccount: '1005-001-145000' });
  });
  it('카카오뱅크 4-2-7 자리', () => {
    expect(parseBank('계좌번호\n3333-19-5140000\n(주)카카오뱅크').bankAccount).toBe('3333-19-5140000');
  });
});
