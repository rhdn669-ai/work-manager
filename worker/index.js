// Cloudflare Worker 진입점 — 정적 자산(SPA) 서빙 + 발주서 PDF 서버 렌더.
// /api/render-pdf : Browser Rendering(headless Chromium)으로 실제 「PDF 출력」과 동일한 벡터 PDF 생성.
// 그 외 모든 요청 : env.ASSETS(빌드된 dist) — SPA.
import puppeteer from '@cloudflare/puppeteer';

const NEW_ORIGIN = 'https://app.iopn.co.kr';

/** 사람이 주소를 열거나 링크를 누른 «화면 열기»인가 — 조각 파일·API·판 확인은 아니다 */
function isPageOpen(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/assets/')) return false;
  if (url.pathname === '/version.json') return false;
  const mode = request.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  return (request.headers.get('accept') || '').includes('text/html');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // 옛 주소 → 회사 주소 (2026-09-28 대표님 「app ㄱㄱ」). «화면 열기»만 넘긴다.
    // 이미 열려 있던 옛 탭이 부르는 조각 파일(/assets)·판 확인(version.json)·/api 까지 넘기면
    // 다른 주소로 튕겨 가서 막히고 화면이 깨진다 — 그것들은 옛 주소에서 그대로 내준다.
    // 302(임시)로 둔다: 301 은 브라우저가 영구히 기억해 문제가 생겨도 되돌릴 수 없다.
    if (url.hostname.endsWith('.workers.dev') && isPageOpen(request, url)) {
      return Response.redirect(`${NEW_ORIGIN}${url.pathname}${url.search}${url.hash}`, 302);
    }
    if (url.pathname === '/api/render-pdf') {
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      return renderPdf(request, env);
    }
    if (url.pathname === '/api/merge-pdf') {
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      return mergePdf(request);
    }
    if (url.pathname === '/api/hometax/taxinvoice') {
      if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
      return hometaxTaxInvoice(request, env);
    }
    // 정적 자산(SPA) — not_found_handling=single-page-application
    // 단, /assets/* 해시 자산에는 SPA 폴백(HTML) 금지 — 배포 전파 중 폴백 HTML이
    // immutable 캐시 헤더로 브라우저에 1년 저장되어 앱이 영구히 깨지는 사고 방지.
    const res = await env.ASSETS.fetch(request);
    if (url.pathname.startsWith('/assets/') && (res.headers.get('content-type') || '').includes('text/html')) {
      return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    // 화면 뼈대(HTML)는 절대 캐시하지 않는다. 이것이 캐시되면 새로 올린 뒤에도 가장자리 서버가
    // 옛 뼈대를 계속 내주어, 앱이 옛 설정(구글)으로 돌아간 것처럼 보인다 (2026-09-10 실측).
    if ((res.headers.get('content-type') || '').includes('text/html')) {
      const fresh = new Response(res.body, res);
      fresh.headers.set('cache-control', 'no-store, must-revalidate');
      fresh.headers.delete('etag');
      return fresh;
    }
    return res;
  },
};

// ── 홈택스 전자세금계산서(매입) 조회 — 코드에프(CODEF) 스크래핑 ──
// 필요한 Worker 시크릿: CODEF_CLIENT_ID, CODEF_CLIENT_SECRET, CODEF_CONNECTED_ID(공동인증서 1회 등록 시 발급).
// 선택: CODEF_BASE(기본 https://api.codef.io), CODEF_INVOICE_PATH(기본 매입 세금계산서 목록 경로).
// 키 미설정 시 { configured:false } 반환 → 프런트가 설정 안내.
async function hometaxTaxInvoice(request, env) {
  const clientId = (env.CODEF_CLIENT_ID || '').trim();
  const clientSecret = (env.CODEF_CLIENT_SECRET || '').trim();
  const connectedId = (env.CODEF_CONNECTED_ID || '').trim();
  if (!clientId || !clientSecret || !connectedId) {
    return json({ configured: false, message: '코드에프 키/인증서가 아직 설정되지 않았습니다.' });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: '잘못된 요청' }, 400);
  }
  const { startDate, endDate, bizNo } = body || {};
  try {
    // 1) OAuth 토큰
    const tokenRes = await fetch('https://oauth.codef.io/oauth/token?grant_type=client_credentials&scope=read', {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + btoa(`${clientId}:${clientSecret}`),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    if (!tokenRes.ok) return json({ error: '코드에프 토큰 발급 실패', status: tokenRes.status }, 502);
    const token = (await tokenRes.json()).access_token;

    // 2) 홈택스 매입 세금계산서 목록 조회
    const base = (env.CODEF_BASE || 'https://api.codef.io').replace(/\/$/, '');
    const path = env.CODEF_INVOICE_PATH || '/v1/kr/public/nt/etax-invoice/list';
    const payload = {
      organization: '0001',
      connectedId,
      startDate: (startDate || '').replace(/-/g, ''),
      endDate: (endDate || '').replace(/-/g, ''),
      type: '11', // 매입(받은 세금계산서)
      searchType: '0',
    };
    const apiRes = await fetch(base + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const raw = await apiRes.text();
    // CODEF 응답은 URL-encoded JSON
    let parsed;
    try {
      parsed = JSON.parse(decodeURIComponent(raw));
    } catch {
      parsed = JSON.parse(raw);
    }
    // 공급자 사업자번호로 정규화 (bizNo 지정 시 필터)
    const list = parsed?.data?.resTaxInvoiceList || parsed?.data || [];
    const norm = (Array.isArray(list) ? list : []).map((r) => ({
      writeDate: r.resWriteDate || r.resIssueDate || '',
      approvalNo: r.resIssueId || r.resManageNo || '',
      supplierBizNo: (r.resSupplierCorpNum || r.commCorpNum || '').replace(/-/g, ''),
      supplierName: r.resSupplierCorpName || '',
      supplyValue: Number((r.resSupplyValue || '0').toString().replace(/[^0-9-]/g, '')) || 0,
      tax: Number((r.resTaxAmount || '0').toString().replace(/[^0-9-]/g, '')) || 0,
      total: Number((r.resTotalAmount || '0').toString().replace(/[^0-9-]/g, '')) || 0,
    }));
    const filtered = bizNo ? norm.filter((r) => r.supplierBizNo === String(bizNo).replace(/-/g, '')) : norm;
    return json({ configured: true, result: parsed?.result || null, invoices: filtered });
  } catch (e) {
    return json({ error: '조회 오류: ' + (e?.message || String(e)) }, 500);
  }
}

// 여러 PDF URL을 서버에서 받아 하나로 병합(벡터 그대로). 서버 fetch라 Storage CORS와 무관.
// SSRF 방지: 자사 Firebase Storage 도메인만 fetch 허용.
const MERGE_ALLOWED_HOSTS = new Set(['firebasestorage.googleapis.com', 'storage.googleapis.com']);
function isAllowedPdfUrl(u) {
  try {
    const p = new URL(u);
    return p.protocol === 'https:' && MERGE_ALLOWED_HOSTS.has(p.hostname);
  } catch {
    return false;
  }
}

async function mergePdf(request) {
  try {
    const { urls } = await request.json();
    if (!Array.isArray(urls) || urls.length === 0) return json({ error: 'urls가 필요합니다.' }, 400);
    const { PDFDocument } = await import('pdf-lib');
    const merged = await PDFDocument.create();
    let added = 0;
    for (const u of urls) {
      try {
        if (!isAllowedPdfUrl(u)) continue; // 허용 도메인 외 URL 무시
        const res = await fetch(u);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
        const pages = await merged.copyPages(doc, doc.getPageIndices());
        pages.forEach((p) => merged.addPage(p));
        added += 1;
      } catch {
        /* 개별 파일 실패는 건너뜀 */
      }
    }
    if (added === 0) return json({ error: '합칠 PDF를 불러오지 못했습니다.' }, 502);
    const bytes = await merged.save();
    return new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
  } catch (err) {
    return json({ error: err?.message || 'PDF 병합 실패' }, 500);
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// Browser Rendering은 콜드/세션 준비 전 첫 호출에서 "Unable to connect to existing
// session" 오류가 간헐적으로 난다 → 새 브라우저로 재시도해 첫 호출도 견고하게.
// 크롬은 띄우는 데만 몇 초가 걸린다 — 한 번 띄운 것을 10분 살려 두고(keep_alive) 다음 요청이 이어 쓴다.
// 비어 있는 세션이 있으면 거기에 붙고, 없을 때만 새로 띄운다 (2026-10-20 대표님 「첨부본 준비중 너무 오래걸림」)
async function launchBrowser(env, tries = 3, reuse = true) {
  if (reuse)
    try {
      const free = (await puppeteer.sessions(env.BROWSER)).filter((s) => !s.connectionId);
      for (const s of free) {
        try {
          return await puppeteer.connect(env.BROWSER, s.sessionId);
        } catch {
          /* 다른 요청이 먼저 붙었다 — 다음 것 */
        }
      }
    } catch {
      /* 세션 목록을 못 읽으면 새로 띄운다 */
    }
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await puppeteer.launch(env.BROWSER, { keep_alive: 600000 });
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

async function renderPdf(request, env) {
  let browser = null;
  try {
    const { html, cssUrls = [], fileName } = await request.json();
    if (!html) return json({ error: 'html이 필요합니다.' }, 400);

    // ★ CSS를 <link>(브라우저 외부 fetch)에 의존하지 않고, 워커가 env.ASSETS로 직접 읽어
    //   <style>로 인라인한다. Browser Rendering이 자산 URL을 못 가져오면 스타일이 통째로
    //   빠져(표 프레임 사라지고 글자만) PDF가 깨지던 문제를 근본 차단. 실패 시에만 <link> 폴백.
    const origin = new URL(request.url).origin;
    const styleParts = [];
    for (const u of (Array.isArray(cssUrls) ? cssUrls : []).filter(Boolean)) {
      let inlined = false;
      try {
        const path = new URL(String(u), origin).pathname;
        const assetRes = await env.ASSETS.fetch(new Request(new URL(path, origin)));
        if (assetRes.ok) {
          const css = await assetRes.text();
          if (css && css.trim()) {
            styleParts.push(`<style>${css}</style>`);
            inlined = true;
          }
        }
      } catch {
        /* 폴백으로 진행 */
      }
      if (!inlined) {
        styleParts.push(`<link rel="stylesheet" href="${String(u).replace(/"/g, '&quot;')}">`);
      }
    }
    const links = styleParts.join('');

    // 인쇄 양식을 .printable-page 컨텍스트로 감싸 @media print 규칙이 그대로 적용되게 함
    const fullHtml = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><base href="${origin}/">${links}
      <style>html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style>
      </head><body><div class="purchase-detail-page printable-page">${html}</div></body></html>`;

    const renderWith = async (b) => {
      const page = await b.newPage();
      await page.setContent(fullHtml, { waitUntil: 'networkidle0', timeout: 15000 });
      // 웹폰트(Pretendard) 로딩 완료까지 대기 — 한글 글리프 보장
      try {
        await page.evaluate(() => (document.fonts ? document.fonts.ready : null));
      } catch {
        /* 폰트 API 미지원 시 무시 */
      }
      // preferCSSPageSize 는 쓰지 않는다 — 앱의 @page 는 브라우저 인쇄에서 사용자가 고른
      // 용지·방향을 따르도록 size:auto 로 두었는데, 서버가 그 auto 를 따라가면 콘텐츠 폭에
      // 맞춰 제멋대로 잡혀 메일 첨부본과 「PDF 출력」 결과가 미세하게 달라진다.
      // 서버는 언제나 A4 세로로 못 박는다. (2026-08-20 대표님 — 두 출력물 셀 크기 차이)
      const out = await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: false,
        margin: { top: '12mm', right: '10mm', bottom: '5mm', left: '10mm' },
        timeout: 15000,
      });
      // 쓴 탭만 닫는다 — 크롬은 살려 둬 다음 PDF 가 바로 쓴다
      await page.close().catch(() => {});
      return out;
    };

    // 살려 둔 크롬이 고장 난 채 남아 있으면 30초를 다 기다리고 실패했다 — 실측 5번 중 2번
    // (2026-10-26 대표님 「발주서 첨부파일 오류가 계속생김」). 15초에 끊고, 그 크롬은 닫고
    // 새 크롬으로 한 번 더 만든다.
    let pdf;
    browser = await launchBrowser(env);
    try {
      pdf = await renderWith(browser);
    } catch {
      try {
        await browser.close();
      } catch {
        /* 이미 죽었다 */
      }
      browser = await launchBrowser(env, 3, false);
      pdf = await renderWith(browser);
    }
    browser.disconnect();
    browser = null;

    const headers = { 'Content-Type': 'application/pdf' };
    if (fileName) headers['Content-Disposition'] = `inline; filename="${encodeURIComponent(fileName)}"`;
    return new Response(pdf, { headers });
  } catch (err) {
    if (browser) {
      try {
        await browser.close();
      } catch {
        /* ignore */
      }
    }
    return json({ error: err?.message || 'PDF 렌더에 실패했습니다.' }, 500);
  }
}
