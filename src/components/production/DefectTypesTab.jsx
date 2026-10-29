import { useMemo, useState } from 'react';
import Icon from '../common/Icon';
import Modal from '../common/Modal';
import Select from '../common/Select';
import { useDialog } from '../common/useDialog';
import { useDefectTaxonomy } from '../../hooks/useDefectTypes';
import { addDefectType, saveDefectGroups, saveDefectSubs, setDefectTypeHidden } from '../../services/defectTypeService';
import { countDefectTypeUse, moveDefectType } from '../../services/productionService';
import { UNGROUPED, typeKeyOf } from '../../domain/defectTypes';
import { BUPMOK } from '../../domain/production';
import { normalizeBoxKeys } from '../../domain/boxes';
import { isDefect } from '../../domain/defectRule';

// 불량 유형 — 대분류 › 유형(중분류) › 세부(소분류) 를 한 곳에서 더하고 지운다.
// 예전에는 불량 칸의 고르기 목록 맨 끝 「새 유형 추가 · 유형 삭제」로 했다 — 여기로 옮겼다
// (2026-10-29 대표님 「우측 상단에 불량유형 탭 하나 신설해서 거기서 추가 및 삭제」).
// 유형 이름·키는 품질보증 집계 키라 바꾸지 않는다. 지우면 고르는 목록에서만 빠지고 지난 집계는 남는다.
const newGroupId = () => `g-${Date.now().toString(36)}`;

export default function DefectTypesTab({ panels = [], canEdit, checkerName }) {
  const { toast, confirm } = useDialog();
  const { types, taxonomy, groups, subs } = useDefectTaxonomy();
  const [form, setForm] = useState(null); // { mode, groupId?, typeKey?, name }
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(null); // { t, uses, moveTo }

  // 유형마다 지금까지 쓰인 건수 — 지울 때 무게를 가늠하게
  const uses = useMemo(() => {
    const m = {};
    panels.forEach((raw) => {
      const p = normalizeBoxKeys(raw);
      [1, 2].forEach((n) =>
        BUPMOK.forEach((box) =>
          (p.검수?.[`차${n}`]?.공정비고?.[box]?.항목 || []).forEach((it) => {
            if (!isDefect(it)) return;
            const k = typeKeyOf(it.유형);
            if (k) m[k] = (m[k] || 0) + 1;
          }),
        ),
      );
    });
    return m;
  }, [panels]);

  const shown = taxonomy.map((g) => ({ ...g, types: g.types.filter((t) => !t.hidden) }));
  const hidden = types.filter((t) => t.hidden);
  const groupOptions = groups.map((g) => ({ value: g.id, label: g.label }));

  const save = async (next, msg) => {
    try {
      await saveDefectGroups(next, checkerName);
      if (msg) toast(msg, 'success');
    } catch (err) {
      console.error(err);
      toast('저장하지 못했습니다', 'error', 0);
    }
  };

  async function submit(e) {
    e.preventDefault();
    const name = String(form?.name || '').trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      if (form.mode === 'group-add') {
        if (groups.some((g) => g.label === name)) return toast(`「${name}」 대분류가 이미 있습니다`, 'error');
        await save([...groups, { id: newGroupId(), label: name, keys: [] }], `「${name}」 대분류를 더했습니다`);
      } else if (form.mode === 'group-rename') {
        await save(
          groups.map((g) => (g.id === form.groupId ? { ...g, label: name } : g)),
          '대분류 이름을 바꿨습니다',
        );
      } else if (form.mode === 'type-add') {
        const t = await addDefectType(name, checkerName);
        if (!t) return toast(`「${name}」은(는) 이미 있는 유형입니다`, 'error');
        const gid = form.groupId === UNGROUPED ? null : form.groupId;
        if (gid) await save(groups.map((g) => (g.id === gid ? { ...g, keys: [...g.keys, t.key] } : g)));
        toast(`「${t.label}」 유형을 더했습니다 — 품질 집계에도 바로 잡힙니다`, 'success');
      } else if (form.mode === 'sub-add') {
        const cur = subs[form.typeKey] || [];
        if (cur.includes(name)) return toast(`「${name}」 세부가 이미 있습니다`, 'error');
        await saveDefectSubs(form.typeKey, [...cur, name], checkerName);
      }
      setForm(null);
    } catch (err) {
      console.error(err);
      toast('저장하지 못했습니다', 'error', 0);
    } finally {
      setBusy(false);
    }
  }

  const moveType = (t, gid) => {
    const next = groups.map((g) => ({ ...g, keys: g.keys.filter((k) => k !== t.key) }));
    const to = next.find((g) => g.id === gid);
    if (to) to.keys = [...to.keys, t.key];
    save(next, `「${t.label}」을(를) 「${to?.label || '미분류'}」(으)로 옮겼습니다`);
  };

  const removeGroup = async (g) => {
    if (g.types.length) return toast('안에 유형이 있으면 지울 수 없습니다 — 먼저 다른 대분류로 옮겨 주세요', 'error');
    if (!(await confirm(`「${g.label}」 대분류를 지울까요?`))) return;
    save(
      groups.filter((x) => x.id !== g.id),
      '대분류를 지웠습니다',
    );
  };

  const removeSub = async (t, name) => {
    if (!(await confirm(`「${t.label} › ${name}」 세부를 지울까요?\n이미 적힌 불량의 세부 글자는 그대로 남습니다.`)))
      return;
    saveDefectSubs(
      t.key,
      (subs[t.key] || []).filter((x) => x !== name),
      checkerName,
    ).catch(() => toast('지우지 못했습니다', 'error', 0));
  };

  // 유형 지우기 — 쓰인 적이 있으면 옮길 유형을 골라야 한다 (예전 「유형 삭제」 창과 같은 규칙)
  const askDelete = async (t) => {
    setDel({ t, uses: null, moveTo: '' });
    try {
      const n = await countDefectTypeUse(t.label);
      setDel((cur) => (cur?.t.key === t.key ? { ...cur, uses: n } : cur));
    } catch {
      setDel(null);
      toast('불량 기록을 읽지 못했습니다', 'error', 0);
    }
  };
  const runDelete = () => {
    const { t, uses: n, moveTo } = del;
    setDel(null);
    (async () => {
      try {
        if (n) await moveDefectType(t.label, moveTo);
        await setDefectTypeHidden(t.key, true, checkerName);
        toast(
          n ? `「${t.label}」 불량 ${n}건을 「${moveTo}」(으)로 옮기고 지웠습니다` : `「${t.label}」 유형을 지웠습니다`,
          'success',
          0,
        );
      } catch (err) {
        console.error(err);
        toast(`「${t.label}」 유형을 지우지 못했습니다 — 옮기다 멈췄을 수 있으니 다시 해 주세요`, 'error', 0);
      }
    })();
  };

  return (
    <div className="dtx">
      <div className="dtx-head">
        <p className="dtx-lede">
          <b>대분류</b>로 묶고 그 안의 <b>유형</b>을 불량 칸에서 고릅니다. <b>세부</b>는 고르지 않아도 됩니다. 여기서
          바꾸면 불량 등록 화면과 품질보증 통계에 바로 같이 바뀝니다.
        </p>
        {canEdit && (
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => setForm({ mode: 'group-add', name: '' })}
          >
            <Icon name="plus" className="btn-ic" />
            대분류 추가
          </button>
        )}
      </div>

      <div className="dtx-grid">
        {shown.map((g) => (
          <section className="dtx-group" key={g.id}>
            <header className="dtx-group-head">
              <h3>{g.label}</h3>
              <span className="dtx-group-n">{g.types.length}개</span>
              {canEdit && g.id !== UNGROUPED && (
                <span className="dtx-group-acts">
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm"
                    onClick={() => setForm({ mode: 'group-rename', groupId: g.id, name: g.label })}
                    aria-label={`${g.label} 이름 바꾸기`}
                    title="이름 바꾸기"
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm icon-btn--danger"
                    onClick={() => removeGroup(g)}
                    aria-label={`${g.label} 지우기`}
                    title="대분류 지우기"
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              )}
            </header>
            <ul className="dtx-types">
              {g.types.map((t) => (
                <li key={t.key} className="dtx-type">
                  <div className="dtx-type-row">
                    <span className="dtype-dot" style={{ background: t.color }} />
                    <span className="dtx-type-name">{t.label}</span>
                    <span className="dtx-type-uses">{uses[t.key] || 0}건</span>
                    {canEdit && (
                      <span className="dtx-type-acts">
                        <Select
                          value={g.id === UNGROUPED ? '' : g.id}
                          onChange={(v) => v && moveType(t, v)}
                          options={groupOptions}
                          placeholder="대분류 옮기기"
                          className="dtx-move"
                          ariaLabel={`${t.label} 대분류 옮기기`}
                        />
                        <button
                          type="button"
                          className="icon-btn icon-btn--sm icon-btn--danger"
                          onClick={() => askDelete(t)}
                          aria-label={`${t.label} 지우기`}
                          title="유형 지우기"
                        >
                          <Icon name="trash" />
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="dtx-subs">
                    {(subs[t.key] || []).map((s) => (
                      <span className="dtx-sub" key={s}>
                        {s}
                        {canEdit && (
                          <button type="button" onClick={() => removeSub(t, s)} aria-label={`${s} 지우기`}>
                            <Icon name="close" />
                          </button>
                        )}
                      </span>
                    ))}
                    {canEdit && (
                      <button
                        type="button"
                        className="dtx-sub-add"
                        onClick={() => setForm({ mode: 'sub-add', typeKey: t.key, typeLabel: t.label, name: '' })}
                      >
                        + 세부
                      </button>
                    )}
                  </div>
                </li>
              ))}
              {g.types.length === 0 && <li className="dtx-empty">유형이 없습니다</li>}
            </ul>
            {canEdit && (
              <button
                type="button"
                className="dtx-add"
                onClick={() => setForm({ mode: 'type-add', groupId: g.id, groupLabel: g.label, name: '' })}
              >
                <Icon name="plus" className="btn-ic" />
                유형 추가
              </button>
            )}
          </section>
        ))}
      </div>

      {hidden.length > 0 && (
        <section className="dtx-hidden">
          <h3>지운 유형</h3>
          <p>고르는 목록에서만 빠졌습니다. 지난 불량과 품질 집계에는 그대로 남아 있습니다.</p>
          <ul>
            {hidden.map((t) => (
              <li key={t.key}>
                <span className="dtype-dot" style={{ background: t.color }} />
                {t.label}
                {canEdit && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() =>
                      setDefectTypeHidden(t.key, false, checkerName).catch(() => toast('되살리지 못했습니다', 'error'))
                    }
                  >
                    되살리기
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 이름 넣기 — 대분류 추가·이름 바꾸기 · 유형 추가 · 세부 추가 */}
      <Modal
        isOpen={!!form}
        onClose={() => setForm(null)}
        title={
          form?.mode === 'group-add'
            ? '대분류 추가'
            : form?.mode === 'group-rename'
              ? '대분류 이름 바꾸기'
              : form?.mode === 'type-add'
                ? `유형 추가 · ${form.groupLabel}`
                : `세부 추가 · ${form?.typeLabel || ''}`
        }
      >
        <form onSubmit={submit}>
          <input
            className="wk-search"
            value={form?.name || ''}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder={
              form?.mode === 'type-add'
                ? '유형 이름 (예: 커넥터 체결 불량)'
                : form?.mode === 'sub-add'
                  ? '세부 이름 (예: 피복 손상)'
                  : '대분류 이름'
            }
            aria-label="이름"
            maxLength={20}
            autoFocus
          />
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
              style={{ marginLeft: 'auto' }}
            >
              취소
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !String(form?.name || '').trim()}>
              저장
            </button>
          </div>
        </form>
      </Modal>

      {/* 유형 지우기 확인 — 쓰인 유형이면 옮길 유형을 골라야 「지우기」가 켜진다 */}
      <Modal isOpen={!!del} onClose={() => setDel(null)} title="유형 지우기">
        {del && (
          <>
            <p className="wk-pick-lede">
              {del.uses == null
                ? `「${del.t.label}」(으)로 적힌 불량을 세는 중…`
                : del.uses === 0
                  ? `「${del.t.label}」(으)로 적힌 불량이 없습니다. 고르는 목록에서 뺍니다.`
                  : `「${del.t.label}」(으)로 적힌 불량 ${del.uses}건을 옮길 유형을 고르세요. 옮긴 뒤 목록에서 뺍니다.`}
            </p>
            {del.uses > 0 && (
              <Select
                value={del.moveTo}
                onChange={(v) => setDel((d) => ({ ...d, moveTo: v }))}
                options={types
                  .filter((t) => !t.hidden && t.key !== del.t.key)
                  .map((t) => ({ value: t.label, label: t.label }))}
                placeholder="옮길 유형"
                ariaLabel="옮길 유형"
              />
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setDel(null)}
                style={{ marginLeft: 'auto' }}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={del.uses == null || (del.uses > 0 && !del.moveTo)}
                onClick={runDelete}
              >
                지우기
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
