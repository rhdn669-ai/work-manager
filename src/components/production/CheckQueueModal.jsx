import { useMemo } from 'react';
import Modal from '../common/Modal';
import DefectBoard from './DefectBoard';
import { waitingChecks } from '../../domain/workers';

// 검수자 「확인 대기」 — 작업자가 조치 사진을 올린 불량을 사진으로 보고 끝낸다
// (2026-09-28 대표님 인터뷰 「검수자 확인까지」). 카드·규칙은 「불량 목록」 탭과 같은 한 벌(DefectBoard).
//   확인  → 완료(박스 상태·부적합 실적도 이때 완료로)
//   다시  → 사유 한 줄과 함께 작업자에게 되돌림(조치 사진은 비워 새로 찍게)
export default function CheckQueueModal({ isOpen, onClose, panels, checker, onOpen }) {
  const n = useMemo(() => waitingChecks(panels).length, [panels]);
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`확인 대기 ${n}건`} size="lg">
      <DefectBoard
        panels={panels}
        checker={checker}
        only="wait"
        onOpen={onOpen}
        emptyNote="작업자가 조치 사진을 올리면 여기에 모입니다."
      />
    </Modal>
  );
}
