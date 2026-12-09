# work-manager 전용 규칙

> 2026-12-09 총괄 수칙(`~/.claude/CLAUDE.md`)에서 옮겨 왔다. 이 프로젝트에서만 쓰는 규칙이다.
> UI 작업 전에는 `DESIGN-SYSTEM.md` 를 먼저 읽는다.

## 기기
- 대표님 상시 기기는 갤럭시 탭 A9+ (11", 가로 1340×800dp 안팎). 이 폭에서 글자 잘림 없음, 가로 스크롤 없음, 버튼 한 줄이 기본값.
- 열이 6개를 넘는 표를 만들거나 열을 더할 때는 1340px 기준으로 폭 합을 먼저 따진다. 안 맞으면 열을 늘리지 말고 합치거나 뺀다.

## 표
- 같은 도메인의 표는 같은 컬럼 폭. read-only 셀도 input 과 같은 분배(readonly input)로 정렬.
- 작업 칸은 오른쪽 정렬, 헤더 액션은 오른쪽 배치.

## 휴지통
- 영구 `deleteDoc` 금지. `trashGeneric`(또는 전용 trash 함수)로 소프트 삭제.
- UI 는 `TrashModal` + 공용 `TrashList`(구분 배지·이름·내용·삭제일시·삭제자·작업), `size="lg"`, `purchase-badge` 배지.
- 영구 삭제는 `isAdmin` 만. 일반 사용자는 복원만(`TrashList` 의 `canPurge`).
- 전역 휴지통은 사이드바 `/admin/trash`(관리자 전용). 새 trash 타입을 더하면 `TrashList.jsx` 의 `TRASH_TYPE_LABEL` 과 `TrashPage.jsx` 의 `TRASH_TABS` 에도 넣는다.

## 드래그앤드롭
- 같은 도메인은 같은 HTML5 DnD 패턴: `dataTransfer.setData('text/XXX', id)` + `e.dataTransfer.types.includes('text/xxx')` 로 타입 구분.
- 한 요소에 역할이 겹치면 types 로 분기한다(spread 오버라이드 금지).
- `onDragLeave`: `if (e.currentTarget.contains(e.relatedTarget)) return;`
- `onDragOver` 에서는 state 대신 `e.dataTransfer.types` 를 본다.

## 저장·업로드
- 화면 밖 렌더가 필요한 작업의 렌더 하네스는 모달이 아니라 늘 마운트되는 상위에 둔다(모달이 닫혀도 끊기지 않게).
- 결과 토스트는 `toast(msg, 'success'|'error', 0)`.
- 일괄 작업도 시작하면 모달을 닫고 백그라운드 큐로.
