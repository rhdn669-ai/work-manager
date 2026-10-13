import { useEffect, useRef, useState } from 'react';
import Modal from '../common/Modal';
import Icon from '../common/Icon';

// 불량 사진에 표시하기 — 올리기 전에 동그라미·화살표·펜으로 불량 자리를 짚는다
// (2026-09-28 대표님 「불량사진 등록 할때 표시가능하게」).
// 그린 것은 사진에 합쳐서(한 장) 올린다 — 어느 화면·출력물에서 열어도 표시가 같이 보인다.
// 「그대로 올리기」는 원본을 그대로. 태블릿에서 손가락으로 그릴 수 있게 포인터 사건으로 받는다.
const TOOLS = [
  ['circle', '동그라미'],
  ['arrow', '화살표'],
  ['pen', '펜'],
];
const COLORS = [
  ['#ef4444', '빨강'],
  ['#facc15', '노랑'],
  ['#ffffff', '흰색'],
];
const MAX_SIDE = 2400; // 올릴 때 줄이는 크기와 같게(productionService.shrinkImage)

function drawArrow(ctx, x1, y1, x2, y2, w) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(18, w * 4.5);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(a) * head * 0.6, y2 - Math.sin(a) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(a - Math.PI / 7), y2 - head * Math.sin(a - Math.PI / 7));
  ctx.lineTo(x2 - head * Math.cos(a + Math.PI / 7), y2 - head * Math.sin(a + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

function paint(ctx, img, shapes, w, h) {
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  for (const s of shapes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 밝은 사진 위에서도 보이게 얇은 그림자
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = s.width * 0.8;
    if (s.tool === 'circle') {
      const cx = (s.x1 + s.x2) / 2;
      const cy = (s.y1 + s.y2) / 2;
      const rx = Math.max(4, Math.abs(s.x2 - s.x1) / 2);
      const ry = Math.max(4, Math.abs(s.y2 - s.y1) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (s.tool === 'arrow') {
      drawArrow(ctx, s.x1, s.y1, s.x2, s.y2, s.width);
    } else if (s.tool === 'pen' && s.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(s.points[0][0], s.points[0][1]);
      for (const [x, y] of s.points.slice(1)) ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }
}

export default function PhotoMarker({ file, onDone, onCancel, title = '불량 자리 표시' }) {
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const drawingRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [tool, setTool] = useState('circle');
  const [color, setColor] = useState(COLORS[0][0]);
  const [shapes, setShapes] = useState([]);
  const [saving, setSaving] = useState(false);

  // 사진을 읽어 캔버스 크기를 정한다 — 긴 변 2400px 이하
  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k);
      const h = Math.round(img.naturalHeight * k);
      sizeRef.current = { w, h };
      imgRef.current = img;
      const c = canvasRef.current;
      if (c) {
        c.width = w;
        c.height = h;
        paint(c.getContext('2d'), img, [], w, h);
      }
      setReady(true);
    };
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!ready || !c || !imgRef.current) return;
    const { w, h } = sizeRef.current;
    const live = drawingRef.current ? [...shapes, drawingRef.current] : shapes;
    paint(c.getContext('2d'), imgRef.current, live, w, h);
  }, [shapes, ready]);

  const pointAt = (e) => {
    const c = canvasRef.current;
    const r = c.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
  };
  const redrawLive = () => {
    const c = canvasRef.current;
    const { w, h } = sizeRef.current;
    paint(c.getContext('2d'), imgRef.current, [...shapes, drawingRef.current], w, h);
  };

  function onDown(e) {
    if (!ready) return;
    e.preventDefault();
    canvasRef.current.setPointerCapture?.(e.pointerId);
    const [x, y] = pointAt(e);
    const width = Math.max(4, Math.round(Math.max(sizeRef.current.w, sizeRef.current.h) / 220));
    drawingRef.current =
      tool === 'pen' ? { tool, color, width, points: [[x, y]] } : { tool, color, width, x1: x, y1: y, x2: x, y2: y };
    redrawLive();
  }
  function onMove(e) {
    const d = drawingRef.current;
    if (!d) return;
    const [x, y] = pointAt(e);
    if (d.tool === 'pen') d.points.push([x, y]);
    else {
      d.x2 = x;
      d.y2 = y;
    }
    redrawLive();
  }
  function onUp() {
    const d = drawingRef.current;
    drawingRef.current = null;
    if (!d) return;
    // 너무 작은 것(손가락이 스친 것)은 버린다
    const tiny = d.tool === 'pen' ? d.points.length < 3 : Math.hypot(d.x2 - d.x1, d.y2 - d.y1) < d.width * 3;
    if (tiny) {
      setShapes((s) => [...s]);
      return;
    }
    setShapes((s) => [...s, d]);
  }

  function finish(withMarks) {
    if (!withMarks || shapes.length === 0) {
      onDone(file);
      return;
    }
    setSaving(true);
    canvasRef.current.toBlob(
      (blob) => {
        setSaving(false);
        if (!blob) {
          onDone(file); // 합치기에 실패하면 원본이라도 올린다 — 사진을 잃지 않게
          return;
        }
        const base = String(file.name || '불량').replace(/\.[^.]+$/, '');
        onDone(new File([blob], `${base}-표시.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.9,
    );
  }

  return (
    <Modal isOpen onClose={onCancel} title={title} size="xl">
      <div className="pm-marker">
        <div className="pm-marker-tools">
          <div className="pm-seg" role="radiogroup" aria-label="그리기 도구">
            {TOOLS.map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={tool === v}
                className={`pm-seg-btn${tool === v ? ' on' : ''}`}
                onClick={() => setTool(v)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="pm-colors" role="radiogroup" aria-label="색">
            {COLORS.map(([c, label]) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={label}
                title={label}
                className={`pm-color${color === c ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
          <div className="pm-marker-edit">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={shapes.length === 0}
              onClick={() => setShapes((s) => s.slice(0, -1))}
            >
              되돌리기
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={shapes.length === 0}
              onClick={() => setShapes([])}
            >
              전부 지우기
            </button>
          </div>
        </div>
        <div className="pm-marker-stage">
          {!ready && <div className="pm-marker-loading">사진을 여는 중…</div>}
          <canvas
            ref={canvasRef}
            className="pm-marker-canvas"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            aria-label="불량 사진 — 끌어서 표시"
          />
        </div>
        <p className="pm-marker-hint">사진 위를 끌어서 불량 자리를 표시하세요. 표시는 사진에 합쳐져 올라갑니다.</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel} style={{ marginRight: 'auto' }}>
            취소
          </button>
          <button type="button" className="btn btn-outline" disabled={saving} onClick={() => finish(false)}>
            그대로 올리기
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || shapes.length === 0}
            onClick={() => finish(true)}
            data-no-enter
          >
            <Icon name="check" className="btn-ic" />
            표시하고 올리기
          </button>
        </div>
      </div>
    </Modal>
  );
}
