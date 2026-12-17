// functions/diaryWeather.js
//
// 일기 작성 화면에서 고른 날짜의 날씨를 학생이 등록한 학교 위치 기준으로 돌려줍니다.
//
//   요청: { date: "yyyyMMdd" }   (로그인한 학생 본인 기준. 위치는 users/{uid}.studentInfo.school 의 좌표 사용)
//   응답: { date, weather: "sunny" | "cloudy" | "rainy" | "snowy" | null, reason?: "no-school" | "no-data" }
//
// 조회하는 API (둘 다 공공데이터포털 기상청, 인증키는 KMA_SERVICE_KEY 하나를 같이 사용)
//   - 오늘          : 단기예보 조회서비스 getVilageFcst
//   - 어제까지      : 지상(종관, ASOS) 일자료 조회서비스 getWthrDataList
//     → 단기예보는 최근 3일치만 조회되므로 지난 날짜는 실제 관측값을 씁니다.
//       전날 관측값은 다음 날 오전 10시 이후에 올라오므로, 아직 없으면 단기예보로 대신합니다.
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getFirestore } = require("firebase-admin/firestore");
const { ASOS_STATIONS } = require("./asosStations");

const kmaKey = defineSecret("KMA_SERVICE_KEY"); // 공공데이터포털의 "일반 인증키(Decoding)" 값

const FORECAST_URL = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst";
const ASOS_DAILY_URL = "https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList";

const KMA_OK = "00";
const KMA_NO_DATA = "03";

const DAY_START_HOUR = 6; // 하루의 대표 날씨를 정할 때 보는 시간대 (06~21시)
const DAY_END_HOUR = 21;
const MIN_WET_HOURS = 2; // 이 시간 이상 비/눈이면 "비" 또는 "눈"
const MIN_RAIN_MM = 1; // 하루 강수량이 이 값 이상이면 "비"
const FORECAST_KEEP_DAYS = 2; // 단기예보로 대신할 수 있는 지난 날짜 범위

/* ------------------------------------------------------------
 * 날짜 (Cloud Functions 의 기본 시간대는 UTC 라서 KST 로 직접 계산합니다)
 * ------------------------------------------------------------ */
const DAY_MS = 24 * 60 * 60 * 1000;

function kstNow(now = Date.now()) {
  const iso = new Date(now + 9 * 60 * 60 * 1000).toISOString();
  return { ymd: iso.slice(0, 10).replace(/-/g, ""), hhmm: iso.slice(11, 16).replace(":", "") };
}

function ymdToUtc(ymd) {
  return Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)));
}

function addDays(ymd, days) {
  return new Date(ymdToUtc(ymd) + days * DAY_MS).toISOString().slice(0, 10).replace(/-/g, "");
}

function isValidYmd(ymd) {
  return typeof ymd === "string" && /^\d{8}$/.test(ymd) && addDays(ymd, 0) === ymd;
}

/* ------------------------------------------------------------
 * 위치
 * ------------------------------------------------------------ */

// 위경도 → 단기예보 격자(nx, ny). 기상청 활용가이드의 LCC DFS 변환식
function toGrid(lat, lon) {
  const RAD = Math.PI / 180;
  const re = 6371.00877 / 5.0;
  const slat1 = 30.0 * RAD;
  const slat2 = 60.0 * RAD;
  const olon = 126.0 * RAD;
  const olat = 38.0 * RAD;
  const tan = (rad) => Math.tan(Math.PI * 0.25 + rad * 0.5);

  const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(tan(slat2) / tan(slat1));
  const sf = (Math.pow(tan(slat1), sn) * Math.cos(slat1)) / sn;
  const ro = (re * sf) / Math.pow(tan(olat), sn);
  const ra = (re * sf) / Math.pow(tan(lat * RAD), sn);

  let theta = lon * RAD - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;

  return {
    nx: Math.floor(ra * Math.sin(theta) + 43 + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + 136 + 0.5),
  };
}

function nearestStations(lat, lon, count) {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  return ASOS_STATIONS
    .map(([id, name, sLat, sLon]) => ({
      id,
      name,
      distance: Math.hypot(sLat - lat, (sLon - lon) * cosLat),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count);
}

/* ------------------------------------------------------------
 * 기상청 호출
 * ------------------------------------------------------------ */

/** @returns {Promise<Array|null>} 조회된 항목. 자료가 없으면 null */
async function requestKma(baseUrl, params) {
  const url = new URL(baseUrl);
  url.searchParams.set("serviceKey", kmaKey.value().trim());
  url.searchParams.set("pageNo", "1");
  url.searchParams.set("dataType", "JSON");
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));

  const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
  const text = await res.text();

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // 인증키 오류 등은 dataType=JSON 이어도 XML/평문으로 옵니다.
    throw new Error(`기상청 응답 오류 (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }

  const code = json?.response?.header?.resultCode;
  if (code === KMA_NO_DATA) return null;
  if (code !== KMA_OK) {
    throw new Error(`기상청 오류 코드 ${code}: ${json?.response?.header?.resultMsg}`);
  }

  const items = json.response.body?.items?.item;
  return Array.isArray(items) && items.length > 0 ? items : null;
}

/* ------------------------------------------------------------
 * 하루의 대표 날씨 정하기
 * ------------------------------------------------------------ */

// 단기예보: SKY(1 맑음, 3 구름많음, 4 흐림), PTY(0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기)
function weatherFromForecast(items, ymd) {
  let rain = 0;
  let snow = 0;
  let wet = 0;
  let clear = 0;
  let cloudy = 0;

  items.forEach(({ category, fcstDate, fcstTime, fcstValue }) => {
    const hour = Number(String(fcstTime).slice(0, 2));
    if (String(fcstDate) !== ymd || hour < DAY_START_HOUR || hour > DAY_END_HOUR) return;

    if (category === "PTY" && String(fcstValue) !== "0") {
      wet += 1;
      if (["1", "2", "4"].includes(String(fcstValue))) rain += 1;
      if (["2", "3"].includes(String(fcstValue))) snow += 1;
    }
    if (category === "SKY") {
      if (String(fcstValue) === "1") clear += 1;
      else cloudy += 1;
    }
  });

  if (wet >= MIN_WET_HOURS) return snow >= rain ? "snowy" : "rainy";
  if (clear + cloudy === 0) return null;
  return clear >= cloudy ? "sunny" : "cloudy";
}

// ASOS 일자료: ddMefs(최심신적설 cm), sumRn(강수량 mm), avgTca(평균 전운량 0~10),
//              sumSsHr(일조시간), ssDur(가조시간). 값이 없으면 빈 문자열로 옵니다.
function weatherFromObservation(item) {
  const num = (value) => {
    const text = String(value ?? "").trim();
    return text === "" || Number.isNaN(Number(text)) ? null : Number(text);
  };

  if ((num(item.ddMefs) ?? 0) > 0) return "snowy";
  if ((num(item.sumRn) ?? 0) >= MIN_RAIN_MM) return "rainy";

  const cloud = num(item.avgTca);
  if (cloud !== null) return cloud <= 5 ? "sunny" : "cloudy";

  // 구름을 관측하지 않는 지점은 일조율로 판단합니다.
  const sunshine = num(item.sumSsHr);
  const daylight = num(item.ssDur);
  if (sunshine !== null && daylight) return sunshine / daylight >= 0.5 ? "sunny" : "cloudy";

  return null;
}

async function fetchForecast(ymd, { lat, lon }, now) {
  // 02시 발표분에 그날 03시 이후가 모두 들어 있습니다. (02:10 이후 조회 가능)
  const published = ymd < now.ymd || now.hhmm >= "0215";
  const items = await requestKma(FORECAST_URL, {
    numOfRows: 1000,
    base_date: published ? ymd : addDays(ymd, -1),
    base_time: published ? "0200" : "2300",
    ...toGrid(lat, lon),
  });
  return items ? weatherFromForecast(items, ymd) : null;
}

async function fetchObservation(ymd, { lat, lon }) {
  // 가까운 관측소에 값이 없으면 그다음 관측소를 봅니다.
  for (const station of nearestStations(lat, lon, 3)) {
    const items = await requestKma(ASOS_DAILY_URL, {
      numOfRows: 1,
      dataCd: "ASOS",
      dateCd: "DAY",
      startDt: ymd,
      endDt: ymd,
      stnIds: station.id,
    });
    const weather = items ? weatherFromObservation(items[0]) : null;
    if (weather) return weather;
  }
  return null;
}

async function fetchWeather(ymd, location, now) {
  if (ymd === now.ymd) return fetchForecast(ymd, location, now);

  const canUseForecast = ymd >= addDays(now.ymd, -FORECAST_KEEP_DAYS);
  try {
    const observed = await fetchObservation(ymd, location);
    if (observed || !canUseForecast) return observed;
  } catch (err) {
    if (!canUseForecast) throw err;
    console.error("ASOS 일자료 조회 실패, 단기예보로 대신합니다: ", err);
  }
  return fetchForecast(ymd, location, now);
}

// 학생이 등록한 학교(배열의 마지막 항목)의 좌표
async function fetchSchoolLocation(uid) {
  const snapshot = await getFirestore().doc(`users/${uid}`).get();
  const schools = snapshot.data()?.studentInfo?.school;
  const school = Array.isArray(schools) ? schools[schools.length - 1] : null;
  const lat = Number(school?.latitude);
  const lon = Number(school?.longitude);
  return lat && lon ? { lat, lon } : null;
}

exports.diaryWeather = onCall(
  { secrets: [kmaKey], region: "asia-northeast3" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요합니다.");

    const date = request.data?.date;
    const now = kstNow();
    if (!isValidYmd(date) || date > now.ymd) {
      throw new HttpsError("invalid-argument", "날짜(yyyyMMdd)는 오늘까지만 조회할 수 있습니다.");
    }

    const location = await fetchSchoolLocation(request.auth.uid);
    if (!location) return { date, weather: null, reason: "no-school" };

    let weather;
    try {
      weather = await fetchWeather(date, location, now);
    } catch (err) {
      console.error("날씨 조회 실패: ", err);
      throw new HttpsError("unavailable", "날씨 정보를 가져올 수 없습니다.");
    }
    return weather ? { date, weather } : { date, weather: null, reason: "no-data" };
  }
);

// 테스트용 (index.js 에서는 diaryWeather 만 내보냅니다)
exports.internals = { kstNow, isValidYmd, toGrid, nearestStations, weatherFromForecast, weatherFromObservation, fetchWeather };
