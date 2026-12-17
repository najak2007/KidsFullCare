// functions/syncFamilyUids.js
//
// users/{uid} 문서의 family(array of {name, uid}) 필드가 바뀔 때마다
// 보안 규칙 검사 전용 필드인 familyUids(array of string)를 자동으로 재계산합니다.
// family는 UI 표시용(이름 포함), familyUids는 규칙에서 멤버십만 빠르게 확인하기 위한 필드입니다.
// 클라이언트는 family만 쓰고, familyUids는 firestore.rules 에서 쓰기가 막혀 있습니다.

const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

function toFamilyUids(family) {
  const uids = (Array.isArray(family) ? family : [])
    .map((member) => member?.uid)
    .filter((uid) => typeof uid === "string" && uid.length > 0);
  return [...new Set(uids)];
}

// 현재 familyUids 가 family 와 이미 맞는지
function isSynced(data) {
  const expected = toFamilyUids(data.family);
  const current = Array.isArray(data.familyUids) ? data.familyUids : [];
  return expected.length === current.length && expected.every((uid) => current.includes(uid));
}

exports.syncFamilyUids = onDocumentWritten(
  { document: "users/{uid}", region: "asia-northeast3" },
  async (event) => {
    const after = event.data?.after;
    if (!after?.exists) return; // 문서 삭제된 경우 별도 처리 불필요

    // 이 함수가 쓴 변경으로 다시 호출되면 여기서 끝납니다. (재귀 방지)
    if (isSynced(after.data())) return;

    // 이벤트는 순서가 바뀌어 도착할 수 있으므로, 이벤트 시점이 아닌 현재 문서를 기준으로 계산합니다.
    const db = getFirestore();
    const ref = db.doc(`users/${event.params.uid}`);
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || isSynced(snapshot.data())) return;

      const uids = toFamilyUids(snapshot.data().family);
      transaction.update(ref, { familyUids: uids.length > 0 ? uids : FieldValue.delete() });
    });
  }
);
