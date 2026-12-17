// src/components/DiaryWriteScreen.jsx
//
// 학생 메뉴(StudentMenuGrid)의 "일기 작성"(key: "diary")을 누르면 진입하는 화면입니다.
//
// 구성: 날짜 → 날씨 → 본문 → 기분
// 저장 버튼은 상단 바 오른쪽에 있으며, 본문이나 기분을 선택하기 전에는 보이지 않습니다.
//
// 저장은 다른 화면과 같이 네이티브에 맡깁니다.
//   JS → Native : diarySave { KEY, date, weather, content, mood, overwrite }
//   Native → JS : window.onNativediaryRegisterComplete()
//                 window.onNativediaryRegisterError({ code, message })
//                 code "exists" = 그 날짜의 일기가 이미 있음 → 바꿀지 물어보고 overwrite: true 로 다시 요청
//
// 날짜를 고를 때마다(처음 포함) 그 날짜에 저장된 일기가 있는지 먼저 확인하고, 있으면 화면에 채웁니다.
//   JS → Native : diaryLoadReq { date }
//   Native → JS : window.onNativeDiaryLoaded({ date, diary: { weather, content, mood } | 없음, error: true | 없음 })
//
// 저장된 일기가 없을 때만 날씨를 Cloud Function(diaryWeather)에서 받아 미리 선택해 둡니다.
//   JS → Native : diaryWeatherReq { date }
//   Native → JS : window.onNativeDiaryWeather({ date, weather, reason })
//                 weather 가 없으면 학생이 직접 고릅니다. reason "no-school" = 등록된 학교(위치) 없음
//
// ※ 학교/학원용 studentMenuRegisterSave 는 일부러 쓰지 않습니다.
//   그 브릿지는 users/{uid}.studentInfo 에 저장하고 부모에게 푸시까지 보내므로,
//   일기 본문이 부모 조회 데이터에 그대로 포함됩니다.
import { useState, useCallback, useEffect, useRef } from "react";
import "../css/SchoolRegisterScreen.css";
import "../css/DiaryWriteScreen.css";
import DateRangePickerModal, { toYmd } from "../pages/DateRangePickerModal";
import { WEATHER_OPTIONS, MOOD_OPTIONS } from "../utils/diaryOptions";

const MAX_CONTENT_LENGTH = 2000;
const WEATHER_TIMEOUT_MS = 12000;
const LOAD_TIMEOUT_MS = 8000;

const WEATHER_MESSAGES = {
  loading: "날씨를 확인하고 있어요...",
  auto: "학교 근처 날씨예요. 다르면 바꿔도 돼요. (자료: 기상청)",
  "no-school": "학교를 등록하면 날씨를 자동으로 채워줘요.",
  failed: "날씨를 가져오지 못했어요. 직접 골라주세요.",
};

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// "20261217" → "2026년 12월 17일 목요일"
function formatDiaryDate(ymd) {
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(4, 6));
  const day = Number(ymd.slice(6, 8));
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()];
  return `${year}년 ${month}월 ${day}일 ${weekday}요일`;
}

// Date → "오후 6:31"
function formatTime(time) {
  return time.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit", hour12: true });
}

/** @returns {boolean} 네이티브에 전달했으면 true, 브릿지가 없으면 false */
function postToNative(name, body) {
  if (window.webkit?.messageHandlers?.[name]) {
    window.webkit.messageHandlers[name].postMessage(body);
    return true;
  }
  if (window.AndroidBridge?.[name]) {
    window.AndroidBridge[name](JSON.stringify(body));
    return true;
  }
  console.warn(`Native ${name} 브릿지를 찾을 수 없습니다.`);
  return false;
}

function DiaryWriteScreen({ onBack, onComplete, screenKey }) {
  const [date, setDate] = useState(() => toYmd(new Date()));
  const [weather, setWeather] = useState(null);
  const [weatherStatus, setWeatherStatus] = useState("loading"); // WEATHER_MESSAGES 의 key | "manual" | "saved"
  const [weatherCheckedAt, setWeatherCheckedAt] = useState(null); // 기상청 날씨를 응답받은 시각
  const [content, setContent] = useState("");
  const [mood, setMood] = useState(null);
  const [loadedDiary, setLoadedDiary] = useState(null); // 화면에 불러온 저장된 일기 { weather, content, mood }
  const [foundDiary, setFoundDiary] = useState(null); // 쓰던 내용이 있어 불러올지 물어보는 중인 일기
  const [weatherRequestDate, setWeatherRequestDate] = useState(null); // 날씨를 조회할 날짜 (저장된 일기가 없을 때만)
  const [nextDate, setNextDate] = useState(null); // 고친 내용을 버리고 옮겨갈지 물어보는 중인 날짜

  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);
  const [saveVisible, setSaveVisible] = useState(false); // 본문/기분을 한 번이라도 선택하면 true
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // 저장하지 않으면 사라지는 내용이 있는지
  const hasUnsavedChanges = loadedDiary
    ? content !== loadedDiary.content || mood !== loadedDiary.mood || weather !== loadedDiary.weather
    : Boolean(content.trim());

  useEffect(() => {
    window.onNativediaryRegisterComplete = () => {
      setSaving(false);
      onComplete?.({ screenKey });
    };

    window.onNativediaryRegisterError = (payload) => {
      setSaving(false);
      if (payload?.code === "exists") {
        setOverwriteConfirmOpen(true);
        return;
      }
      setError(payload?.message || "일기를 저장하지 못했어요. 잠시 후 다시 시도해주세요.");
    };

    return () => {
      delete window.onNativediaryRegisterComplete;
      delete window.onNativediaryRegisterError;
    };
  }, [onComplete, screenKey]);

  // 늦게 도착하는 응답에서 "지금 쓰던 내용이 있는지"를 확인하기 위한 ref
  const hasDraftRef = useRef(false);
  useEffect(() => {
    hasDraftRef.current = Boolean(content.trim() || mood);
  }, [content, mood]);

  // 지금 자동 날씨를 기다리는 날짜. 학생이 날씨를 직접 고르면 null 이 되어 늦게 온 응답을 무시합니다.
  const pendingWeatherDateRef = useRef(null);
  const weatherPickedRef = useRef(false); // 이 날짜의 날씨를 학생이 직접 골랐는지

  const showSavedDiary = useCallback((saved) => {
    const diary = {
      weather: WEATHER_OPTIONS.some((o) => o.key === saved.weather) ? saved.weather : null,
      content: saved.content ?? "",
      mood: MOOD_OPTIONS.some((o) => o.key === saved.mood) ? saved.mood : null,
    };
    setLoadedDiary(diary);
    setWeather(diary.weather);
    setWeatherStatus("saved");
    setContent(diary.content);
    setMood(diary.mood);
    setSaveVisible(false); // 고치기 시작하면 다시 보입니다.
    setError("");
  }, []);

  const requestWeather = useCallback((targetDate) => {
    if (!weatherPickedRef.current) setWeatherRequestDate(targetDate);
  }, []);

  // 날짜가 정해질 때마다(처음 포함) 저장된 일기를 먼저 확인합니다.
  useEffect(() => {
    let done = false;

    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);

      if (result.diary) {
        if (hasDraftRef.current) setFoundDiary(result.diary);
        else showSavedDiary(result.diary);
        return;
      }
      // 확인에 실패해도 계속 쓸 수 있습니다. 이미 일기가 있다면 저장할 때 "exists" 로 다시 물어봅니다.
      if (result.error) setError("이 날 쓴 일기가 있는지 확인하지 못했어요.");
      requestWeather(date);
    };

    window.onNativeDiaryLoaded = (payload) => {
      if (payload?.date === date) finish(payload);
    };

    const sent = postToNative("diaryLoadReq", { date });
    const timer = setTimeout(() => finish({ error: sent }), sent ? LOAD_TIMEOUT_MS : 0);

    return () => {
      done = true;
      clearTimeout(timer);
      delete window.onNativeDiaryLoaded;
    };
  }, [date, showSavedDiary, requestWeather]);

  // 저장된 일기가 없는 날짜의 날씨를 요청합니다.
  useEffect(() => {
    if (!weatherRequestDate) return undefined;
    pendingWeatherDateRef.current = weatherRequestDate;

    const finish = (status, nextWeather = null) => {
      pendingWeatherDateRef.current = null;
      if (nextWeather) setWeather(nextWeather);
      setWeatherStatus(status);
    };

    window.onNativeDiaryWeather = (payload) => {
      if (!payload?.date || payload.date !== pendingWeatherDateRef.current) return;
      if (WEATHER_OPTIONS.some((option) => option.key === payload.weather)) {
        setWeatherCheckedAt(new Date());
        finish("auto", payload.weather);
      } else {
        finish(payload.reason === "no-school" ? "no-school" : "failed");
      }
    };

    const sent = postToNative("diaryWeatherReq", { date: weatherRequestDate });
    const timer = setTimeout(() => {
      if (pendingWeatherDateRef.current === weatherRequestDate) finish("failed");
    }, sent ? WEATHER_TIMEOUT_MS : 0);

    return () => {
      clearTimeout(timer);
      delete window.onNativeDiaryWeather;
    };
  }, [weatherRequestDate]);

  const moveToDate = (targetDate) => {
    // 불러온 일기는 그 날짜의 것이므로 비우고, 새로 쓰던 내용은 날짜만 바꿔서 그대로 가져갑니다.
    if (loadedDiary) {
      setLoadedDiary(null);
      setContent("");
      setMood(null);
      setSaveVisible(false);
    }
    pendingWeatherDateRef.current = null;
    weatherPickedRef.current = false;
    setWeatherRequestDate(null);
    setWeather(null);
    setWeatherStatus("loading");
    setError("");
    setDate(targetDate);
  };

  const handleDateConfirm = ({ startDate }) => {
    setDatePickerOpen(false);
    if (startDate === date) return;
    if (loadedDiary && hasUnsavedChanges) {
      setNextDate(startDate);
      return;
    }
    moveToDate(startDate);
  };

  // 저장된 일기를 불러오지 않고 쓰던 내용을 계속 씁니다.
  const keepDraft = () => {
    setFoundDiary(null);
    requestWeather(date);
  };

  // 값을 바꾸면 이전 안내/오류 문구는 지웁니다.
  const handleSelectWeather = (key) => {
    pendingWeatherDateRef.current = null;
    weatherPickedRef.current = true;
    setWeatherStatus("manual");
    setWeather(key);
    if (loadedDiary) setSaveVisible(true); // 저장된 일기는 날씨만 고쳐도 저장할 수 있게
    setError("");
  };

  const handleContentChange = (e) => {
    setContent(e.target.value);
    setError("");
  };

  // 선택된 기분을 다시 누르면 선택이 해제됩니다.
  const handleSelectMood = (key) => {
    setMood((prev) => (prev === key ? null : key));
    setSaveVisible(true);
    setError("");
  };

  const handleSubmit = (overwrite = false) => {
    const trimmed = content.trim();

    if (!weather) {
      setError("날씨를 골라주세요.");
      return;
    }
    if (!trimmed) {
      setError("일기 내용을 적어주세요.");
      return;
    }
    if (!mood) {
      setError("기분을 골라주세요.");
      return;
    }

    setError("");
    setSaving(true);

    const sent = postToNative("diarySave", {
      KEY: screenKey ?? "diary",
      date, // yyyyMMdd
      weather,
      content: trimmed,
      mood,
      overwrite: overwrite || Boolean(loadedDiary), // 불러온 일기를 고치는 중이면 다시 묻지 않습니다.
    });

    if (!sent) {
      setSaving(false);
      setError("지금은 일기를 저장할 수 없어요. 앱을 최신 버전으로 업데이트해주세요.");
    }
  };

  // 쓰던 내용이 있으면 바로 나가지 않고 한 번 확인합니다.
  const handleBackPress = () => {
    if (hasUnsavedChanges) {
      setLeaveConfirmOpen(true);
      return;
    }
    onBack?.();
  };

  return (
    <div className="school-register-screen">
      <div className="school-register-topbar">
        <button
          type="button"
          className="school-register-back-btn"
          onClick={handleBackPress}
          disabled={saving}
          aria-label="뒤로"
        >
          <BackArrowIcon />
        </button>
        <h1 className="school-register-title">일기 작성</h1>
        {saveVisible ? (
          <button
            type="button"
            className="diary-save-btn"
            onClick={() => handleSubmit()}
            disabled={saving}
            aria-label={saving ? "저장 중" : "저장"}
          >
            {saving ? <span className="school-search-spinner" /> : "저장"}
          </button>
        ) : (
          <span className="school-register-topbar-spacer" />
        )}
      </div>

      {/* 어디까지 스크롤했든 보이도록 본문이 아니라 상단 바 아래에 둡니다. */}
      {error && <p className="diary-error" role="alert">{error}</p>}

      <div className="school-register-content diary-content">
        <button
          type="button"
          className="diary-date-btn"
          onClick={() => setDatePickerOpen(true)}
          aria-label={`날짜 선택, ${formatDiaryDate(date)}`}
        >
          <span>{formatDiaryDate(date)}</span>
          <CalendarIcon />
        </button>
        {loadedDiary && (
          <p className="diary-hint" role="status">저장된 일기를 불러왔어요. 고친 뒤 다시 저장할 수 있어요.</p>
        )}

        <section className="diary-section">
          <h2 className="diary-section-title">
            날씨
            {/* 학생이 직접 고른 날씨에는 조회 시각을 표시하지 않습니다. */}
            {weatherStatus === "auto" && weatherCheckedAt && (
              <span className="diary-section-note"> ({formatTime(weatherCheckedAt)} 조회)</span>
            )}
          </h2>
          <OptionGrid options={WEATHER_OPTIONS} selectedKey={weather} onSelect={handleSelectWeather} />
          {WEATHER_MESSAGES[weatherStatus] && (
            <p className="diary-hint" role="status">{WEATHER_MESSAGES[weatherStatus]}</p>
          )}
        </section>

        <section className="diary-section">
          <h2 className="diary-section-title">
            <label htmlFor="diary-content-input">무슨 일이 있었나요?</label>
          </h2>
          <textarea
            id="diary-content-input"
            className="diary-textarea"
            placeholder="기억에 남는 일을 적어보세요."
            value={content}
            onFocus={() => setSaveVisible(true)}
            onChange={handleContentChange}
            maxLength={MAX_CONTENT_LENGTH}
          />
          <span className="diary-count">
            {content.length.toLocaleString()} / {MAX_CONTENT_LENGTH.toLocaleString()}
          </span>
        </section>

        <section className="diary-section">
          <h2 className="diary-section-title">기분이 어땠나요?</h2>
          <OptionGrid options={MOOD_OPTIONS} selectedKey={mood} onSelect={handleSelectMood} />
          <p className="diary-hint">기분은 연결된 부모님도 볼 수 있어요. 일기 내용은 나만 볼 수 있어요.</p>
        </section>
      </div>

      <DateRangePickerModal
        open={datePickerOpen}
        single
        maxDate={toYmd(new Date())}
        initialStart={date}
        onClose={() => setDatePickerOpen(false)}
        onConfirm={handleDateConfirm}
      />

      {overwriteConfirmOpen && (
        <ConfirmModal
          title="이 날 쓴 일기가 이미 있어요"
          body="지금 쓴 일기로 바꾸면 전에 쓴 일기는 사라져요."
          confirmLabel="새 일기로 바꾸기"
          cancelLabel="취소"
          onConfirm={() => {
            setOverwriteConfirmOpen(false);
            handleSubmit(true);
          }}
          onCancel={() => setOverwriteConfirmOpen(false)}
        />
      )}

      {foundDiary && (
        <ConfirmModal
          title="이 날 쓴 일기가 있어요"
          body="저장된 일기를 불러오면 지금 쓰던 내용은 사라져요."
          confirmLabel="저장된 일기 불러오기"
          cancelLabel="계속 쓰기"
          onConfirm={() => {
            setFoundDiary(null);
            showSavedDiary(foundDiary);
          }}
          onCancel={keepDraft}
        />
      )}

      {nextDate && (
        <ConfirmModal
          title="고친 내용을 저장하지 않았어요"
          body="다른 날짜로 옮기면 고친 내용이 사라져요."
          confirmLabel="저장하지 않고 옮기기"
          cancelLabel="계속 쓰기"
          onConfirm={() => {
            setNextDate(null);
            moveToDate(nextDate);
          }}
          onCancel={() => setNextDate(null)}
        />
      )}

      {leaveConfirmOpen && (
        <ConfirmModal
          title="일기를 그만 쓸까요?"
          body="지금 나가면 쓰던 내용이 사라져요."
          confirmLabel="나가기"
          cancelLabel="계속 쓰기"
          onConfirm={() => onBack?.()}
          onCancel={() => setLeaveConfirmOpen(false)}
        />
      )}
    </div>
  );
}

function ConfirmModal({ title, body, confirmLabel, cancelLabel, onConfirm, onCancel }) {
  return (
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-modal" onClick={(e) => e.stopPropagation()}>
        <p className="confirm-title">{title}</p>
        <p className="confirm-body">{body}</p>
        <button type="button" className="confirm-danger-btn" onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" className="confirm-cancel-btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}

/* 아이콘 + 이름으로 된 4열 단일 선택 메뉴 (날씨, 기분 공용) */
function OptionGrid({ options, selectedKey, onSelect }) {
  return (
    <div className="diary-option-grid">
      {options.map((option) => {
        const selected = option.key === selectedKey;
        return (
          <button
            key={option.key}
            type="button"
            className={`diary-option${selected ? " selected" : ""}`}
            aria-pressed={selected}
            onClick={() => onSelect(option.key)}
          >
            <span className="diary-option-icon" aria-hidden="true">{option.icon}</span>
            <span className="diary-option-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function BackArrowIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15 5L8 12L15 19"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

export default DiaryWriteScreen;
