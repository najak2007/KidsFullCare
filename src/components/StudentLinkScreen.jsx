// StudentLinkScreen.jsx
import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import { generateLinkCode } from "../services/generateLinkCode";
import "../css/StudentLinkScreen.css";
import "../css/CodeModal.css";


function requestNativeQRCodeAuthTimeLimit(code) {
  if (window.webkit?.messageHandlers?.qrCodeAuthTimeLimit) {
    window.webkit.messageHandlers.qrCodeAuthTimeLimit.postMessage(code);
  } else if (window.AndroidBridge?.qrCodeAuthTimeLimit) {
    window.AndroidBridge.qrCodeAuthTimeLimit(code);
  } else {
    console.warn("Native QR 코드 인증 시간 제한 브릿지를 찾을 수 없습니다.");
  }
}

function StudentLinkScreen({ onComplete, onBack, loading, directShow }) {
  const [linkInfo, setLinkInfo] = useState(null);
  const [modalMode, setModalMode] = useState("numeric"); // "qr" | "numeric"

  const [qrloading, setQrloading] = useState(false);

  const [showCodeModal, setShowCodeModal] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(120); // 2분
  const [authCompleteName, setAuthCompleteName] = useState(null); // 연결된 학부모 이름
  const [linkCodeResult, setLinkCodeResult] = useState(null); // { code, uid, name } or null
  const [addUserInfo, setAddUserInfo] = useState(null);

  const handleQRCodeGenerate = useCallback(async () => {
    setQrloading(true);
    try {
      const info = await generateLinkCode();
      setModalMode("qr");
      setLinkInfo(info);
      requestNativeQRCodeAuthTimeLimit(info.code);
    } catch (err) {
      console.error(err);
      alert("코드 생성에 실패했습니다.");
    } finally {
      setQrloading(false);
    }
  }, []);

  // directShow=true면 버튼 없이 마운트 시 바로 QR 코드를 생성합니다.
  useEffect(() => {
    if (directShow) {
      handleQRCodeGenerate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // 마운트 시 1회만 실행

  // code가 새로 생기면 모달을 열고 타이머를 리셋합니다. (버튼 클릭이든 자동 생성이든 동일)
  useEffect(() => {
    if (linkInfo) {
      setShowCodeModal(true);
      setRemainingSeconds(120);
    }
  }, [linkInfo]);

  // linkInfo가 있을 때만 1초마다 카운트다운, 0이 되면 자동으로 닫습니다.
  useEffect(() => {
    if (!showCodeModal || !linkInfo) {
      return;
    }
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          if (directShow) {
            onBack();
          }
          setShowCodeModal(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [showCodeModal, linkInfo]);

  useEffect(() => {
    window.onNativeQRCodeAuthComplete = (payload) => {
      setShowCodeModal(false);
      setLinkCodeResult(payload?.result || "");
      setAuthCompleteName(payload?.name || "");
      setAddUserInfo(payload);

      console.info("onNativeQRCodeAuthComplete payload.name" + payload?.name);

    };

    return () => {
      delete window.onNativeQRCodeAuthComplete;
    };
  }, []);

  const formatTime = (totalSeconds) => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const handleLinkCodeResult = useCallback((linkResult) => {
    setAuthCompleteName(null);
    if (linkResult === "추가" || linkResult === "중복") {
      onComplete(addUserInfo);
    } else if (directShow) {
      // 실패: 메인 화면으로 돌아가야 QR 버튼을 다시 눌러 재시도할 수 있습니다.
      onBack();
    }
  }, [onComplete, addUserInfo, directShow, onBack]);

  const handleCancel = useCallback(() => {
    if (directShow) {
      onBack();
    }
    setShowCodeModal(false);
  }, [directShow, onBack]);

  // QR에 넣을 값: 유니버설 링크 URL 형태로 인코딩합니다.
  const qrValue = linkInfo
    ? `https://kidsfullcare.web.app/share?code=${encodeURIComponent(linkInfo.code)}&uid=${encodeURIComponent(linkInfo.uid)}&name=${encodeURIComponent(linkInfo.name)}`
    : "";

  useEffect(() => {
    console.info(
      `StudentLinkScreen: directShow=${directShow}, showCodeModal=${showCodeModal}, authCompleteName=${authCompleteName}, addUserInfo=${addUserInfo}, onComplete=${onComplete}`
    );
  }, [directShow, showCodeModal, authCompleteName]);

  // directShow 모드에서 아직 아무것도 보여줄 게 없으면(자동 생성 대기 중)
  // 빈 레이아웃조차 렌더링하지 않습니다. directShow=false일 때는 버튼이
  // 항상 카드 레이아웃 안에 보여야 하므로 이 조건에 걸리지 않습니다.
  if (directShow && !showCodeModal && authCompleteName === null) {
    return null;
  }

  // 모달(오버레이) 내용만 따로 분리 — 이 부분만 document.body로 포탈됩니다.
  const modalContent = (
    <>
      {showCodeModal && linkInfo && (
        <div
          className="code-modal-overlay"
          onClick={() => handleCancel()}
        >
          <div className="code-modal" onClick={(e) => e.stopPropagation()}>
            <p className="code-modal-label">이 코드를 부모님께 보여주세요</p>

            {modalMode === "qr" ? (
              <div className="code-modal-qr">
                <QRCodeSVG value={qrValue} size={200} includeMargin />
                <p className="code-modal-qr-fallback">
                  코드: <strong>{linkInfo.code}</strong>
                </p>
              </div>
            ) : (
              <p className="code-modal-value">{linkInfo.code}</p>
            )}

            <p className="code-modal-timer">
              {formatTime(remainingSeconds)} 후 자동으로 닫힙니다
            </p>
            <button
              type="button"
              className="code-modal-dismiss-btn"
              onClick={() => handleCancel()}
            >
              나중에
            </button>
          </div>
        </div>
      )}

      {authCompleteName !== null && (
        <div
          className="code-modal-overlay"
          onClick={() => handleLinkCodeResult(linkCodeResult)}
        >
          <div className="code-modal" onClick={(e) => e.stopPropagation()}>
            { linkCodeResult === "에러" ?
            <div className="code-modal-overlap-icon">!</div> :
            linkCodeResult === "중복" ? 
            <div className="code-modal-overlap-icon">✓</div>  : 
            <div className="code-modal-success-icon">✔</div> }
            <p className="code-modal-label">
              {linkCodeResult
                ? linkCodeResult === "중복"
                  ? "인증 상태입니다."
                  : linkCodeResult === "에러"
                  ? "연결하지 못했습니다. 다시 시도해 주세요."
                  : "인증이 완료되었습니다."
                : ""}
            </p>
            <p className="code-modal-value code-modal-success-name">
              {authCompleteName ? `${authCompleteName}님` : "학부모님"}
            </p>
            <p className="code-modal-qr-fallback">
              {linkCodeResult === "중복" ? "과 이미 인증 상태입니다." : linkCodeResult === "에러" ? "과 연결되지 않았습니다." : "과 연결되었습니다"}
            </p>

            { linkCodeResult === "중복" || linkCodeResult === "에러" ? (
            <button
              type="button"
              className="code-modal-dismiss-btn code-modal-overlap-btn"
              onClick={() => handleLinkCodeResult(linkCodeResult)}
            >
              확인
            </button> ) : (
            <button
              type="button"
              className="code-modal-dismiss-btn code-modal-success-btn"
              onClick={() => handleLinkCodeResult(linkCodeResult)}
            >
              확인
            </button>
            )}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="codeview-layout">
      {/* 버튼은 일반 DOM 흐름에 그대로 두어 부모 카드 레이아웃 안에서 렌더링됩니다. */}
      <div className="create-btn-layout">
        {!directShow && (
          <button
            type="button"
            className="qrcode-create-btn"
            onClick={handleQRCodeGenerate}
            disabled={qrloading}
          >
            {qrloading ? "생성 중..." : "QR Code 생성"}
          </button>
        )}
      </div>

      {/* 모달(오버레이)만 body로 포탈하여 z-index/overflow 제약을 피합니다. */}
      {createPortal(modalContent, document.body)}
    </div>
  );
}

export default StudentLinkScreen;
