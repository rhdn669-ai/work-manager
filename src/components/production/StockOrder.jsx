// 재고 통 목록의 줄 순서 — 사람이 끌어서 정한 차례 (2026-10-15 대표님 「사급,도급재고 통 리스트 전체에서
// 리스트 순서 수정 가능하게」). 기본은 도번 차례이고, 한 번이라도 옮긴 BOX 는 그 차례를 모두가 같이 본다.
//
// 저장: settings/stockOrder { [회사]: { [갈래 free|paid|made]: { [BOX]: [품목 id…] } } }
// 차례에 없는 품목(새로 BOM 에 붙은 것)은 기본 차례대로 맨 뒤에 붙는다.
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  sortableKeyboardCoordinates,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// 생산현황 표와 같은 손 감각 — 마우스는 6px 움직이면, 손가락은 0.25초 누르고 있으면 끌린다
const POINTER_OPTS = { activationConstraint: { distance: 6 } };
const TOUCH_OPTS = { activationConstraint: { delay: 250, tolerance: 6 } };
const KEY_OPTS = { coordinateGetter: sortableKeyboardCoordinates };

/** BOX 한 묶음의 줄들을 끌어서 옮길 수 있게 감싼다. ids = 지금 보이는 차례 */
export function StockSortGroup({ ids, enabled, onReorder, children }) {
  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_OPTS),
    useSensor(TouchSensor, TOUCH_OPTS),
    useSensor(KeyboardSensor, KEY_OPTS),
  );
  if (!enabled) return children;
  const onDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(active.id);
    const to = ids.indexOf(over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(ids, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

/** 끌 수 있는 표 줄 — 손잡이는 children 이 받아 No 칸에 단다 */
export function StockSortRow({ id, enabled, className, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !enabled,
  });
  const style = enabled
    ? {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : undefined,
        position: isDragging ? 'relative' : undefined,
        zIndex: isDragging ? 5 : undefined,
      }
    : undefined;
  const handle = enabled ? (
    <button
      type="button"
      className="drag-handle-btn"
      title="끌어서 순서 이동"
      aria-label="끌어서 순서 이동"
      {...attributes}
      {...listeners}
      ref={setActivatorNodeRef}
    />
  ) : null;
  return (
    <tr ref={setNodeRef} style={style} className={className}>
      {children(handle)}
    </tr>
  );
}
