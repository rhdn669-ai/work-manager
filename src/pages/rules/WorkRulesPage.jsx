import { useMemo, useState } from 'react';
import Icon from '../../components/common/Icon';
import RULES from '../../data/workRules.json';

// 취업규칙 — 전 직원이 앱 안에서 바로 읽는다 (2026-10-06 대표님 「전 직원에게 공유되는 취업규칙 탭」).
// 근로기준법 제14조 «근로자가 자유롭게 열람할 수 있는 곳에 게시» — 로그인한 모든 직원에게 열린다.
// 본문은 회사 HWP(2025.08.27 제정)를 옮긴 고정 문서(src/data/workRules.json). 개정 때는 새 HWP를 받아
// 같은 변환기로 다시 만든다 — 앱에서 고치는 기능은 두지 않는다(대표님 「저에게 요청」).

const chapterKey = (ch) => (ch.appendix ? 'appx' : `ch${ch.no}`);
const chapterLabel = (ch) => (ch.appendix ? '부칙' : `제${ch.no}장 ${ch.title}`);
const articleKey = (ch, a) => `${chapterKey(ch)}-a${a.no}`;

// 검색어를 강조 — 글자 그대로 찾는다(정규식 특수문자는 무력화)
function Hl({ text, q }) {
  if (!q) return text;
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = String(text).split(new RegExp(`(${esc})`, 'gi'));
  return parts.map((p, i) => (p.toLowerCase() === q.toLowerCase() ? <mark key={i}>{p}</mark> : p));
}

// 본문 한 줄의 모양 — ①항 / 1.호 / 들여쓴 호
function lineClass(line) {
  if (/^[①-⑳➀-➉]/.test(line)) return 'wr-p';
  if (/^\s*\d+\.\s/.test(line)) return 'wr-item';
  if (/^\s*[가-하]\.\s/.test(line)) return 'wr-sub';
  return 'wr-text';
}

export default function WorkRulesPage() {
  const [q, setQ] = useState('');
  const query = q.trim();

  // 검색 — 조 제목·본문에 검색어가 있는 조만 남긴다
  const shown = useMemo(() => {
    if (!query) return RULES.chapters;
    const k = query.toLowerCase();
    return RULES.chapters
      .map((ch) => ({
        ...ch,
        articles: ch.articles.filter((a) => a.title.toLowerCase().includes(k) || a.body.toLowerCase().includes(k)),
      }))
      .filter((ch) => ch.articles.length > 0);
  }, [query]);
  const hitCount = shown.reduce((n, ch) => n + ch.articles.length, 0);
  const total = RULES.chapters.reduce((n, ch) => n + ch.articles.length, 0);

  const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="page wr-page">
      <div className="page-header">
        <div>
          <h2>{RULES.title}</h2>
          <p className="wr-meta">
            {RULES.company} · 제정 {RULES.enacted}
            {RULES.revisions?.length > 0 && ` · 개정 ${RULES.revisions[RULES.revisions.length - 1]}`} · 총 {total}개 조
          </p>
        </div>
      </div>

      <div className="wr-search">
        <Icon name="search" className="wr-search-ic" />
        <input
          id="wr-q"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="찾을 낱말 (예: 연차, 휴직, 퇴직금)"
          aria-label="취업규칙 검색"
          autoComplete="off"
        />
        {query && (
          <span className="wr-hits" role="status">
            {hitCount}개 조
          </span>
        )}
      </div>

      <div className="wr-body">
        <nav className="wr-toc" aria-label="장 목차">
          {RULES.chapters.map((ch) => {
            const on = shown.some((s) => chapterKey(s) === chapterKey(ch));
            return (
              <button
                key={chapterKey(ch)}
                type="button"
                className={`wr-toc-item${on ? '' : ' is-dim'}`}
                onClick={() => go(chapterKey(ch))}
                disabled={!on}
              >
                {chapterLabel(ch)}
              </button>
            );
          })}
        </nav>

        <div className="wr-doc">
          {shown.length === 0 && <p className="wr-empty">「{query}」이(가) 들어간 조가 없습니다.</p>}
          {shown.map((ch) => (
            <section key={chapterKey(ch)} id={chapterKey(ch)} className="wr-chapter">
              <h3 className="wr-chapter-title">{chapterLabel(ch)}</h3>
              {ch.articles.map((a) => (
                <article key={articleKey(ch, a)} id={articleKey(ch, a)} className="wr-article">
                  <h4 className="wr-article-title">
                    <span className="wr-article-no">제{a.no}조</span>
                    <Hl text={a.title} q={query} />
                  </h4>
                  <div className="wr-article-body">
                    {a.body.split('\n').map((line, i) =>
                      line.trim() === '' ? null : (
                        <p key={i} className={lineClass(line)}>
                          <Hl text={line.trim()} q={query} />
                        </p>
                      ),
                    )}
                  </div>
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
