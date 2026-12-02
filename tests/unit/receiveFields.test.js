import { describe, it, expect } from 'vitest';
import { keepReceiveFields } from '../../src/domain/receiveFields';

describe('자동 저장이 입고를 덮지 않는다', () => {
  it('서버에 입고된 값이 화면의 옛 0 을 이긴다', () => {
    const lines = [{ itemId: 'a', name: 'METER', qty: 10, receivedQty: 0 }];
    const srv = [{ itemId: 'a', name: 'METER', qty: 10, receivedQty: 10, receivedBy: 'IOPN' }];
    expect(keepReceiveFields(lines, srv)[0]).toMatchObject({ receivedQty: 10, receivedBy: 'IOPN', qty: 10 });
  });
  it('수량 등 화면에서 고친 값은 그대로, 다른 품목 자리는 손대지 않음', () => {
    const lines = [
      { itemId: 'a', name: 'A', qty: 7 },
      { itemId: 'x', name: 'X', receivedQty: 3 },
    ];
    const srv = [
      { itemId: 'a', name: 'A', qty: 5, receivedQty: 5 },
      { itemId: 'b', name: 'B', receivedQty: 9 },
    ];
    const out = keepReceiveFields(lines, srv);
    expect(out[0]).toMatchObject({ qty: 7, receivedQty: 5 });
    expect(out[1].receivedQty).toBe(3);
  });
  it('서버에서 입고 취소됐으면 화면의 옛 입고도 지운다', () => {
    const out = keepReceiveFields([{ itemId: 'a', name: 'A', receivedQty: 10 }], [{ itemId: 'a', name: 'A' }]);
    expect(out[0].receivedQty).toBeUndefined();
  });
});
