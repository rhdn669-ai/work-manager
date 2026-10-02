// 발주서 첨부 PDF 보관 — 한 번 만든 발주서는 내용이 그대로면 다시 만들지 않는다.
//
// 만든 PDF 가 화면 메모리에만 있어, 발주서를 다시 열면 업체마다 7~13초씩 「불러오는 중」이었다
// (2026-10-02 대표님 「한번 생성되면 수정될때 빼고는 바로떠야하는거아님?」).
// 만들 때 파일 보관함에 올리고, 발주 문서에 «지문(sig)·주소»를 적어 둔다. 다음에 열 때 지문이
// 같으면 내려받기만 한다. 지문은 품목·수량·단가·비고·제목·납기로 셈한다(utils/poFingerprint).
//
//   보관 경로  library/po-pdf/<발주id>/<업체키__종류>.pdf — 같은 자리에 덮어써 쌓이지 않는다
//   발주 문서  poFiles.<업체키__종류> = { sig, url, name, at }
import { doc, updateDoc } from '../config/data';
import { db, isServer } from '../config/data';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '../config/firebase';
import * as ServerFiles from './serverFiles';

/** 발주 문서 안의 칸 이름 — 업체 키(supplierKey)와 종류(mail | inner) */
export const poFileKey = (supplierKey, kind) => `${supplierKey}__${kind}`;

// 저장 경로에는 글자·숫자·_-만 — 한글·괄호는 코드로 바꾼다
const pathSafe = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, (c) => c.charCodeAt(0).toString(16));

export async function savePoPdf(purchaseId, fileKey, blob, sig, fileName) {
  const storagePath = `library/po-pdf/${purchaseId}/${pathSafe(fileKey)}.pdf`;
  let url;
  if (isServer) {
    const { bucket, path } = ServerFiles.splitPath(storagePath);
    url = await ServerFiles.uploadFileTo(bucket, path, blob, 'application/pdf');
  } else {
    const r = ref(storage, storagePath);
    await uploadBytes(r, blob, { contentType: 'application/pdf' });
    url = await getDownloadURL(r);
  }
  const meta = { sig, url, name: fileName, at: new Date() };
  await updateDoc(doc(db, 'purchases', purchaseId), { [`poFiles.${fileKey}`]: meta });
  return meta;
}

/** 보관된 것이 있고 지문이 같으면 내려받아 돌려준다 — 없거나 바뀌었으면 null */
export async function loadPoPdf(purchase, fileKey, sig) {
  const meta = purchase?.poFiles?.[fileKey];
  if (!meta || meta.sig !== sig || !meta.url) return null;
  const url = await ServerFiles.resolveUrl(meta.url);
  const res = await fetch(url);
  if (!res.ok) return null;
  return { blob: await res.blob(), name: meta.name || '' };
}
