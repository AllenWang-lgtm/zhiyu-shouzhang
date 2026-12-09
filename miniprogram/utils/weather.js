// miniprogram/utils/weather.js
// 全国 105 城本地检索 + 免权限 IP 识别城市 + Open-Meteo / wttr.in 实时天气与全球城市检索

const { CITIES, CLIMATE_ZONE_DEFAULTS, getCityById } = require('./data');
const { detectSeason, findNearestCity, formatNowTime } = require('./watering');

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
  const openMeteoUrl = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,relative_humidity_2m,weather_code&timezone=auto&forecast_days=1`;
  const wttrUrl = `https://wttr.in/${city.lat},${city.lon}?format=j1`;

  return requestJSON(openMeteoUrl, 8500)
    .then((data) => {
      const cur = data && data.current;
      if (!cur || typeof cur.temperature_2m !== 'number') {
        throw new Error('无效天气数据');
      }
      const temperature = Math.max(-2, Math.min(40, Math.round(cur.temperature_2m)));
      const humidity = Math.round(cur.relative_humidity_2m !== undefined ? cur.relative_humidity_2m : 55);
      const code = Number(cur.weather_code);
      const weather = ((code >= 51 && code <= 67) || (code >= 71 && code <= 86) || code >= 95)
        ? 'rainy'
        : humidity <= 36
          ? 'dry'
          : (code === 0 || code === 1)
            ? 'sunny'
            : 'cloudy';

      return {
        ok: true,
        source: 'open-meteo',
        city,
        temperature,
        humidity,
        weather,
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
          return {
            ok: true,
            source: 'wttr',
            city,
            temperature,
            humidity,
            weather,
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
