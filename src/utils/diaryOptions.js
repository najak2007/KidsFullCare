// src/utils/diaryOptions.js
// 일기 작성 화면(학생)과 기분 표시(부모)에서 같이 쓰는 날씨/기분 목록입니다.

// key 는 저장되는 값이므로 바꾸지 마세요. label/icon 은 자유롭게 바꿔도 됩니다.
// 날씨 key 는 functions/diaryWeather.js 가 돌려주는 값과 같아야 합니다.
export const WEATHER_OPTIONS = [
  { key: "sunny", label: "맑음", icon: "☀️" },
  { key: "cloudy", label: "흐림", icon: "☁️" },
  { key: "rainy", label: "비", icon: "🌧️" },
  { key: "snowy", label: "눈", icon: "❄️" },
];

// 기분 key 를 추가하면 firestore.rules 의 moods 허용 목록에도 추가해야 저장됩니다.
export const MOOD_OPTIONS = [
  { key: "happy", label: "행복해요", icon: "😊" },
  { key: "excited", label: "신나요", icon: "🤩" },
  { key: "calm", label: "편안해요", icon: "😌" },
  { key: "soso", label: "그저 그래요", icon: "😐" },
  { key: "sad", label: "슬퍼요", icon: "😢" },
  { key: "angry", label: "화나요", icon: "😠" },
  { key: "worried", label: "걱정돼요", icon: "😟" },
  { key: "tired", label: "피곤해요", icon: "😴" },
];
