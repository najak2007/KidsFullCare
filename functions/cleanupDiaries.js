// functions/cleanupDiaries.js
//
// 회원 초기화로 users/{uid} 문서가 삭제되어도 Firestore 하위 컬렉션은 자동으로 지워지지 않습니다.
// 일기와 기분 기록이 남지 않도록 함께 삭제합니다.
const { onDocumentDeleted } = require("firebase-functions/v2/firestore");
const { getFirestore } = require("firebase-admin/firestore");

exports.cleanupDiaries = onDocumentDeleted(
  { document: "users/{uid}", region: "asia-northeast3" },
  async (event) => {
    const db = getFirestore();
    const userRef = db.doc(`users/${event.params.uid}`);
    await Promise.all(
      ["diaries", "moods"].map((name) => db.recursiveDelete(userRef.collection(name)))
    );
  }
);
