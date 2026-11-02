// 품목 선택 창 머리 줄 — 아래 줄들과 같은 칸 폭으로 「코드 · 품명 · 분류 · 구매처 · 단가」를 적는다
// 구매처는 2026-11-02 대표님 「구매처도 뜨게해줘」
// (2026-10-20 대표님 「상단에 어떤건지 표시도좀」). 발주서·BOM 품목 선택이 같이 쓴다
export default function PickerHead({ replace = false }) {
  return (
    <div className="bom-picker-row bom-picker-head" aria-hidden="true">
      {!replace && <span className="bom-picker-head-check" />}
      <span className="bom-picker-code">코드</span>
      <span className="bom-picker-name">품명 (규격)</span>
      <span className="bom-picker-cat">분류</span>
      <span className="bom-picker-sup">구매처</span>
      <span className="bom-picker-price">단가</span>
      {replace && <span className="bom-picker-head-pick" />}
    </div>
  );
}
