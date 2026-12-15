// miniprogram/utils/weather.js
// 全国 105 城本地检索 + 免权限 IP 识别城市 + Open-Meteo / wttr.in 实时天气与全球城市检索

const { CITIES, CLIMATE_ZONE_DEFAULTS, getCityById } = require('./data');
const { detectSeason, findNearestCity, formatDateISO, parseLocalDate, daysBetween, formatNowTime } = require('./watering');

const FORECAST_ICON_MAP = { sunny: '☀️', cloudy: '⛅', rainy: '🌧️', dry: '💨' };
const FORECAST_LABEL_MAP = { sunny: '晴', cloudy: '阴', rainy: '雨', dry: '干' };

function weatherFromWmoCode(code, humidity) {
  const c = Number(code);
  if ((c >= 51 && c <= 67) || (c >= 71 && c <= 86) || c >= 95) return 'rainy';
  if (humidity !== undefined && humidity !== null && Number(humidity) <= 36) return 'dry';
  if (c === 0 || c === 1) return 'sunny';
  return 'cloudy';
}

function formatForecastDayLabel(dateStr, todayISO) {
  const diff = daysBetween(todayISO, parseLocalDate(dateStr));
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === 3) return '大后天';
  const parts = String(dateStr || '').split('-');
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : dateStr;
}

function parseOpenMeteoDailyHistory(daily, todayISO) {
  const history = {};
  if (!daily || !Array.isArray(daily.time)) return history;
  const maxArr = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
  const minArr = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
  const codeArr = Array.isArray(daily.weather_code) ? daily.weather_code : [];
  for (let i = 0; i < daily.time.length; i++) {
    const dateStr = String(daily.time[i] || '').slice(0, 10);
    if (!dateStr || (todayISO && dateStr >= todayISO)) continue;
    const tMax = Number(maxArr[i]);
    const tMin = Number(minArr[i]);
    if (Number.isNaN(tMax) && Number.isNaN(tMin)) continue;
    const avg = (!Number.isNaN(tMax) && !Number.isNaN(tMin))
      ? (tMax + tMin) / 2
      : (!Number.isNaN(tMax) ? tMax : tMin);
    const temperature = Math.max(-2, Math.min(40, Math.round(avg)));
    const weather = weatherFromWmoCode(codeArr[i]);
    history[dateStr] = {
      temperature,
      weather,
      season: detectSeason(parseLocalDate(dateStr)),
      source: 'open-meteo'
    };
  }
  return history;
}

function parseOpenMeteoForecast(daily, todayISO) {
  const list = [];
  if (!daily || !Array.isArray(daily.time)) return list;
  const maxArr = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
  const minArr = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
  const codeArr = Array.isArray(daily.weather_code) ? daily.weather_code : [];
  for (let i = 0; i < daily.time.length; i++) {
    const dateStr = String(daily.time[i] || '').slice(0, 10);
    if (!dateStr || (todayISO && dateStr <= todayISO)) continue;
    const tMax = Number(maxArr[i]);
    const tMin = Number(minArr[i]);
    if (Number.isNaN(tMax) && Number.isNaN(tMin)) continue;
    const minTemp = Math.round(!Number.isNaN(tMin) ? tMin : tMax);
    const maxTemp = Math.round(!Number.isNaN(tMax) ? tMax : tMin);
    const weather = weatherFromWmoCode(codeArr[i]);
    list.push({
      date: dateStr,
      dateLabel: formatForecastDayLabel(dateStr, todayISO),
      minTemp,
      maxTemp,
      weather,
      weatherLabel: FORECAST_LABEL_MAP[weather] || '阴',
      icon: FORECAST_ICON_MAP[weather] || '⛅'
    });
    if (list.length >= 3) break;
  }
  return list;
}

function parseWttrForecast(weatherArr, todayISO) {
  const list = [];
  if (!Array.isArray(weatherArr)) return list;
  for (let i = 0; i < weatherArr.length; i++) {
    const item = weatherArr[i];
    const dateStr = String((item && item.date) || '').slice(0, 10);
    if (!dateStr || (todayISO && dateStr <= todayISO)) continue;
    const minTemp = Math.round(Number(item.mintempC));
    const maxTemp = Math.round(Number(item.maxtempC));
    if (Number.isNaN(minTemp) || Number.isNaN(maxTemp)) continue;
    const midHour = Array.isArray(item.hourly) ? (item.hourly[4] || item.hourly[0]) : null;
    const wc = Number(midHour && midHour.weatherCode) || 116;
    const weather = (wc >= 176 || wc === 143) ? 'rainy' : wc === 113 ? 'sunny' : 'cloudy';
    list.push({
      date: dateStr,
      dateLabel: formatForecastDayLabel(dateStr, todayISO),
      minTemp,
      maxTemp,
      weather,
      weatherLabel: FORECAST_LABEL_MAP[weather] || '阴',
      icon: FORECAST_ICON_MAP[weather] || '⛅'
    });
    if (list.length >= 3) break;
  }
  return list;
}

function searchLocalCities(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return CITIES.filter((c) => c.hot);
  return CITIES.filter((c) => (
    c.name.toLowerCase().includes(s) ||
    c.province.toLowerCase().includes(s) ||
    c.id.toLowerCase().includes(s)
  )).slice(0, 16);
}

function requestJSON(url, timeout = 8500) {
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      timeout,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data) {
          resolve(res.data);
        } else {
          reject(new Error(`HTTP ${res.statusCode}`));
        }
      },
      fail(err) {
        reject(err || new Error('网络请求失败'));
      }
    });
  });
}

function searchRemoteCities(q) {
  const kw = String(q || '').trim();
  if (kw.length < 2) return Promise.resolve([]);
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(kw)}&count=6&language=zh&format=json`;
  return requestJSON(url, 3800)
    .then((d) => {
      if (!Array.isArray(d.results)) return [];
      return d.results.map((x) => ({
        id: `geo_${x.id}`,
        name: x.name,
        province: x.admin1 || x.country || '',
        lat: Number(x.latitude),
        lon: Number(x.longitude),
        zone: 'east',
        isRemote: true
      }));
    })
    .catch(() => []);
}

function isDomainBlockError(err) {
  const msg = String((err && (err.errMsg || err.message)) || '').toLowerCase();
  return msg.indexOf('domain list') !== -1 || msg.indexOf('合法域名') !== -1;
}

function fetchWeatherByLocation(cityObj, seasonOverride) {
  const city = cityObj && typeof cityObj.lat === 'number'
    ? cityObj
    : getCityById((cityObj && cityObj.id) || cityObj);
  const openMeteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,relative_humidity_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&past_days=14&forecast_days=4&timezone=auto`;
  const wttrUrl = `https://wttr.in/${city.lat},${city.lon}?format=j1`;

  return requestJSON(openMeteoUrl, 8500)
    .then((data) => {
      const cur = data && data.current;
      if (!cur || typeof cur.temperature_2m !== 'number') {
        throw new Error('无效天气数据');
      }
      const temperature = Math.max(-2, Math.min(40, Math.round(cur.temperature_2m)));
      const humidity = Math.round(cur.relative_humidity_2m !== undefined ? cur.relative_humidity_2m : 55);
      const weather = weatherFromWmoCode(cur.weather_code, humidity);
      const todayISO = formatDateISO(new Date());
      const dailyHistory = parseOpenMeteoDailyHistory(data.daily, todayISO);
      const forecast = parseOpenMeteoForecast(data.daily, todayISO);
      dailyHistory[todayISO] = {
        temperature,
        weather,
        season: detectSeason(new Date()),
        source: 'open-meteo'
      };

      return {
        ok: true,
        source: 'open-meteo',
        city,
        temperature,
        humidity,
        weather,
        dailyHistory,
        forecast,
        syncedAt: formatNowTime(),
        syncedTs: Date.now()
      };
    })
    .catch((err1) => {
      const firstDomainBlocked = isDomainBlockError(err1);
      return requestJSON(wttrUrl, 7500)
        .then((data2) => {
          const cc = data2 && data2.current_condition && data2.current_condition[0];
          if (!cc || cc.temp_C === undefined) {
            throw new Error('wttr-empty');
          }
          const temperature = Math.max(-2, Math.min(40, Math.round(Number(cc.temp_C))));
          const humidity = Math.round(Number(cc.humidity) || 55);
          const wc = Number(cc.weatherCode) || 116;
          const weather = (wc >= 176 || wc === 143)
            ? 'rainy'
            : humidity <= 36
              ? 'dry'
              : wc === 113
                ? 'sunny'
                : 'cloudy';
          const todayISO = formatDateISO(new Date());
          const forecast = parseWttrForecast(data2.weather, todayISO);
          return {
            ok: true,
            source: 'wttr',
            city,
            temperature,
            humidity,
            weather,
            forecast,
            syncedAt: formatNowTime(),
            syncedTs: Date.now()
          };
        })
        .catch((err2) => {
          const domainBlocked = firstDomainBlocked || isDomainBlockError(err2);
          const season = seasonOverride || detectSeason(new Date());
          const def = CLIMATE_ZONE_DEFAULTS[city.zone] || CLIMATE_ZONE_DEFAULTS.east;
          const temperature = (city.seasonalTemp && city.seasonalTemp[season] !== undefined)
            ? city.seasonalTemp[season]
            : (def.temp[season] !== undefined ? def.temp[season] : 20);
          const weather = (city.seasonalWeather && city.seasonalWeather[season]) || def.weather[season] || 'cloudy';
          const humidity = weather === 'rainy' ? 82 : weather === 'dry' ? 32 : weather === 'sunny' ? 48 : 62;

          return {
            ok: false,
            domainBlocked,
            source: 'fallback',
            city,
            temperature,
            humidity,
            weather,
            syncedAt: formatNowTime(),
            syncedTs: Date.now()
          };
        });
    });
}

function autoLocateAndFetchWeather(seasonOverride) {
  return requestJSON('https://wttr.in/?format=j1', 7500)
    .then((data) => {
      const area = data && data.nearest_area && data.nearest_area[0];
      const lat = area && area.latitude !== undefined ? Number(Number(area.latitude).toFixed(4)) : NaN;
      const lon = area && area.longitude !== undefined ? Number(Number(area.longitude).toFixed(4)) : NaN;
      if (Number.isNaN(lat) || Number.isNaN(lon)) {
        throw new Error('自动识别城市失败，请直接点击城市名搜索选择');
      }
      const near = findNearestCity(lat, lon);
      const cityObj = Object.assign({}, near.city, {
        lat,
        lon,
        locatedLabel: near.distanceKm <= 80 ? near.city.name : `${near.city.name}附近`
      });
      return fetchWeatherByLocation(cityObj, seasonOverride);
    })
    .catch((err) => {
      if (isDomainBlockError(err)) {
        throw new Error('请确认 https://wttr.in 已加入 request合法域名，或直接搜索城市');
      }
      throw new Error('自动识别城市超时，请点击城市名搜索选择全国城市');
    });
}

module.exports = {
  searchLocalCities,
  searchRemoteCities,
  fetchWeatherByLocation,
  autoLocateAndFetchWeather
};
