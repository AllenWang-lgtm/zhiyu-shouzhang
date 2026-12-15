// miniprogram/pages/balcony/balcony.js
const { SEASONS, WEATHERS, CITIES, getCityById } = require('../../utils/data');
const { getPlantIllustrationUri } = require('../../utils/plantSvg');
const {
  evaluatePlantWatering,
  annotateForecastDays,
  buildClimateAlerts,
  tempTag,
  urgRank
} = require('../../utils/watering');
const {
  searchLocalCities,
  searchRemoteCities,
  fetchWeatherByLocation,
  autoLocateAndFetchWeather
} = require('../../utils/weather');
const storage = require('../../utils/storage');

const WEATHER_EMOJIS = {
  sunny: '☀️',
  cloudy: '⛅',
  rainy: '🌧️',
  dry: '💨'
};

Page({
  data: {
    todayLabel: '',
    seasons: SEASONS,
    weathers: WEATHERS.map((w) => Object.assign({}, w, { emoji: WEATHER_EMOJIS[w.id] || '☀️' })),
    climate: {},
    forecastDays: [],
    tempBadge: '',
    syncMetaText: '',
    alerts: [],
    filter: 'all',
    totalCount: 0,
    urgentCount: 0,
    okCount: 0,
    displayPlants: [],
    syncingWeather: false,
    locatingCity: false,
    recentlyWateredId: '',
    undoBanner: null,
    showCitySheet: false,
    showSettingsSheet: false,
    runtimeChannelText: '',
    aiPresetList: [
      storage.AI_PRESETS.zhipu,
      storage.AI_PRESETS.qwen_vl,
      storage.AI_PRESETS.deepseek,
      storage.AI_PRESETS.gemini
    ],
    aiDomainHint: '',
    aiConfig: {},
    citySearch: '',
    hotCities: CITIES.filter((c) => c.hot),
    totalCitiesCount: CITIES.length,
    cityResults: [],
    searchingRemoteCity: false
  },

  onLoad() {
    this._undoTimer = null;
    this._stampTimer = null;
    this._citySearchTimer = null;
    this.refreshView();
    const state = storage.loadState();
    const c = state.climate || {};
    const histCount = Object.keys(state.climateHistory || {}).length;
    const hasForecast = Array.isArray(c.forecast) && c.forecast.length > 0;
    if (!c.lastSyncedTs || histCount <= 1 || !hasForecast || c.syncSource === 'fallback' || (c.syncSource !== 'manual' && Date.now() - c.lastSyncedTs > 1800000)) {
      const baseCity = getCityById(c.cityId);
      this.applyCity({
        id: c.cityId,
        name: c.cityName || baseCity.name,
        lat: c.cityLat || baseCity.lat,
        lon: c.cityLon || baseCity.lon,
        zone: baseCity.zone
      }, true);
    }
  },

  onShow() {
    this.refreshView();
  },

  onUnload() {
    if (this._undoTimer) clearTimeout(this._undoTimer);
    if (this._stampTimer) clearTimeout(this._stampTimer);
    if (this._citySearchTimer) clearTimeout(this._citySearchTimer);
  },

  onPullDownRefresh() {
    this.handleSyncWeather().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  refreshView(overrideState) {
    const state = overrideState || storage.loadState();
    const today = new Date();
    const weekChars = '日一二三四五六';
    const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日 · 周${weekChars[today.getDay()]}`;

    const c = state.climate;
    const cityName = c.cityName || getCityById(c.cityId).name;
    const tm = c.lastSyncedAt ? `${c.lastSyncedAt} · ` : '';
    const syncMetaText = c.syncSource === 'open-meteo'
      ? `实时天气 · ${tm}湿度${c.humidity}%`
      : c.syncSource === 'wttr'
        ? `实时气象站 · ${tm}湿度${c.humidity}%`
        : c.syncSource === 'fallback'
          ? (c.domainBlocked ? '⚠️ 需配置天气合法域名（暂用参考温）' : `离线参考（点同步重试）· 湿度约${c.humidity}%`)
          : '手动模拟 · 点「同步」获取实况';

    const evaluated = state.plants.map((p) => {
      const ev = evaluatePlantWatering(p, c, today, state.climateHistory, state.logs);
      return Object.assign({}, p, {
        ev,
        isPhoto: Boolean(p.photoPath),
        visualSrc: p.photoPath || getPlantIllustrationUri(p.speciesId)
      });
    }).sort((a, b) => urgRank(a.ev.urgency) - urgRank(b.ev.urgency) || a.ev.daysUntilNext - b.ev.daysUntilNext);

    const urgentCount = evaluated.filter((x) => x.ev.isUrgent).length;
    const filter = this.data.filter;
    const displayPlants = evaluated.filter((x) => {
      if (filter === 'urgent') return x.ev.isUrgent;
      if (filter === 'ok') return !x.ev.isUrgent;
      return true;
    });

    this.setData({
      todayLabel,
      climate: Object.assign({}, c, { cityName }),
      forecastDays: annotateForecastDays(state.plants, c, today),
      tempBadge: tempTag(c.temperature),
      syncMetaText,
      alerts: buildClimateAlerts(state.plants, c, today),
      totalCount: evaluated.length,
      urgentCount,
      okCount: evaluated.length - urgentCount,
      displayPlants
    });
  },

  onTempChanging(e) {
    const temp = Number(e.detail.value);
    const state = storage.updateClimate({ temperature: temp, syncSource: 'manual' });
    this.refreshView(state);
  },

  onTempChange(e) {
    const temp = Number(e.detail.value);
    const state = storage.updateClimate({ temperature: temp, syncSource: 'manual' });
    this.refreshView(state);
  },

  selectSeason(e) {
    const season = e.currentTarget.dataset.season;
    const state = storage.updateClimate({ season });
    this.refreshView(state);
  },

  selectWeather(e) {
    const weather = e.currentTarget.dataset.weather;
    const state = storage.updateClimate({ weather, syncSource: 'manual' });
    this.refreshView(state);
  },

  setFilter(e) {
    this.setData({ filter: e.currentTarget.dataset.filter }, () => {
      this.refreshView();
    });
  },

  handleWaterPlant(e) {
    const plantId = e.currentTarget.dataset.id;
    const res = storage.waterPlantById(plantId);
    if (!res) return;

    this.setData({
      recentlyWateredId: plantId,
      undoBanner: {
        message: `已给「${res.plant.nickname}」记上浇水印章`,
        token: res.undoToken
      }
    });
    this.refreshView(res.state);

    if (this._stampTimer) clearTimeout(this._stampTimer);
    this._stampTimer = setTimeout(() => {
      this.setData({ recentlyWateredId: '' });
    }, 1800);

    if (this._undoTimer) clearTimeout(this._undoTimer);
    this._undoTimer = setTimeout(() => {
      this.setData({ undoBanner: null });
    }, 4500);
  },

  handleUndoWater() {
    const banner = this.data.undoBanner;
    if (!banner || !banner.token) return;
    if (this._undoTimer) clearTimeout(this._undoTimer);
    const state = storage.undoWaterAction(banner.token);
    this.setData({ undoBanner: null, recentlyWateredId: '' });
    this.refreshView(state);
    wx.showToast({ title: '已撤销浇水记录', icon: 'none' });
  },

  applyCity(cityObj, silent) {
    const curState = storage.loadState();
    const prevCityId = curState.climate && curState.climate.cityId;
    const cityChanged = Boolean(prevCityId && cityObj.id && prevCityId !== cityObj.id);
    const cityName = cityObj.locatedLabel || cityObj.name;
    storage.updateClimate({
      cityId: cityObj.id,
      cityName,
      cityLat: cityObj.lat,
      cityLon: cityObj.lon
    });
    this.setData({
      syncingWeather: true,
      showCitySheet: silent ? this.data.showCitySheet : false
    });
    this.refreshView();

    return fetchWeatherByLocation(cityObj, curState.climate.season).then((r) => {
      const nextState = storage.updateClimate({
        temperature: r.temperature,
        weather: r.weather,
        humidity: r.humidity,
        forecast: Array.isArray(r.forecast) && r.forecast.length ? r.forecast : (cityChanged ? [] : (curState.climate.forecast || [])),
        syncSource: r.source,
        domainBlocked: Boolean(r.domainBlocked),
        lastSyncedAt: r.syncedAt,
        lastSyncedTs: r.syncedTs || Date.now()
      }, {
        dailyHistory: r.dailyHistory,
        replaceHistory: cityChanged && Boolean(r.dailyHistory)
      });
      this.setData({ syncingWeather: false });
      this.refreshView(nextState);
      if (silent) return;
      if (!r.ok && r.domainBlocked) {
        wx.showModal({
          title: '实况天气被微信域名拦截',
          content: '请在微信公众平台 → 开发管理 → 开发设置 → request合法域名 中添加 https://api.open-meteo.com 与 https://wttr.in（或在手机预览点右上角「··· → 打开调试」即可立刻获取实时温度）。当前暂用季节参考温度。',
          showCancel: false,
          confirmText: '我知道了'
        });
        return;
      }
      wx.showToast({
        title: r.ok
          ? `已同步${cityName}实时天气 ${r.temperature}°C`
          : `联网超时，暂用${cityName}参考温 ${r.temperature}°C`,
        icon: 'none'
      });
    });
  },

  handleSyncWeather() {
    const c = this.data.climate;
    const baseCity = getCityById(c.cityId);
    return this.applyCity({
      id: c.cityId,
      name: c.cityName || baseCity.name,
      lat: c.cityLat || baseCity.lat,
      lon: c.cityLon || baseCity.lon,
      zone: baseCity.zone
    });
  },

  handleAutoLocate() {
    if (this.data.locatingCity) return;
    this.setData({ locatingCity: true });
    const prevCityId = this.data.climate && this.data.climate.cityId;
    const prevForecast = (this.data.climate && this.data.climate.forecast) || [];
    autoLocateAndFetchWeather(this.data.climate.season)
      .then((r) => {
        const cityName = r.city.locatedLabel || r.city.name;
        const cityChanged = Boolean(prevCityId && r.city.id && prevCityId !== r.city.id);
        const nextState = storage.updateClimate({
          cityId: r.city.id,
          cityName,
          cityLat: r.city.lat,
          cityLon: r.city.lon,
          temperature: r.temperature,
          weather: r.weather,
          humidity: r.humidity,
          forecast: Array.isArray(r.forecast) && r.forecast.length ? r.forecast : (cityChanged ? [] : prevForecast),
          syncSource: r.source,
          domainBlocked: Boolean(r.domainBlocked),
          lastSyncedAt: r.syncedAt,
          lastSyncedTs: r.syncedTs || Date.now()
        }, {
          dailyHistory: r.dailyHistory,
          replaceHistory: cityChanged && Boolean(r.dailyHistory)
        });
        this.setData({ locatingCity: false, showCitySheet: false });
        this.refreshView(nextState);
        if (!r.ok && r.domainBlocked) {
          wx.showModal({
            title: `已定位到「${cityName}」`,
            content: '位置已更新，但实时天气请求被微信域名拦截。请在微信公众平台 request合法域名 添加 https://api.open-meteo.com（或预览时点右上角「··· → 打开调试」再点同步）。',
            showCancel: false,
            confirmText: '我知道了'
          });
          return;
        }
        wx.showToast({
          title: r.ok
            ? `已定位至「${cityName}」· 实况 ${r.temperature}°C`
            : `已定位至「${cityName}」· 暂用参考温 ${r.temperature}°C`,
          icon: 'none'
        });
      })
      .catch((err) => {
        this.setData({ locatingCity: false });
        wx.showToast({
          title: (err && err.message) || '定位失败，请直接搜索城市',
          icon: 'none',
          duration: 2600
        });
      });
  },

  openCitySheet() {
    this.setData({
      showCitySheet: true,
      citySearch: '',
      cityResults: [],
      searchingRemoteCity: false
    });
  },

  onCitySearchInput(e) {
    const q = e.detail.value || '';
    const localList = searchLocalCities(q);
    this.setData({
      citySearch: q,
      cityResults: localList
    });
    if (this._citySearchTimer) clearTimeout(this._citySearchTimer);
    const trimmed = q.trim();
    if (trimmed.length >= 2) {
      this._citySearchTimer = setTimeout(() => {
        this.setData({ searchingRemoteCity: true });
        searchRemoteCities(trimmed).then((remoteList) => {
          if (this.data.citySearch.trim() !== trimmed) return;
          const merged = localList.slice();
          remoteList.forEach((rc) => {
            if (!merged.some((x) => x.name === rc.name)) merged.push(rc);
          });
          this.setData({
            cityResults: merged,
            searchingRemoteCity: false
          });
        });
      }, 360);
    }
  },

  selectHotCity(e) {
    const id = e.currentTarget.dataset.id;
    this.applyCity(getCityById(id));
  },

  selectSearchCity(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const city = this.data.cityResults[idx];
    if (city) this.applyCity(city);
  },

  openSettings() {
    const cfg = storage.loadAiConfig();
    const presetObj = storage.AI_PRESETS[cfg.preset] || storage.AI_PRESETS.zhipu;
    const ch = storage.getRuntimeChannelInfo();
    const runtimeChannelText = ch.version ? `${ch.envLabel} v${ch.version}` : ch.envLabel;
    this.setData({
      showSettingsSheet: true,
      runtimeChannelText,
      aiConfig: cfg,
      aiDomainHint: presetObj.domainHint || ''
    });
  },

  selectAiPreset(e) {
    const presetId = e.currentTarget.dataset.preset;
    const p = storage.AI_PRESETS[presetId];
    if (!p) return;
    const cur = Object.assign({}, this.data.aiConfig, {
      preset: p.id,
      provider: p.provider,
      endpoint: p.endpoint,
      model: p.model
    });
    this.setData({
      aiConfig: cur,
      aiDomainHint: p.domainHint || ''
    });
  },

  onAiInput(e) {
    const field = e.currentTarget.dataset.field;
    const key = `aiConfig.${field}`;
    this.setData({ [key]: e.detail.value });
  },

  saveAiSettings() {
    storage.saveAiConfig(this.data.aiConfig || {});
    this.setData({ showSettingsSheet: false });
    wx.showToast({ title: 'AI 识图配置已双备份保存', icon: 'success' });
  },

  closeSheets() {
    this.setData({ showCitySheet: false, showSettingsSheet: false });
  },

  noop() {},

  handleCopyBackup() {
    const state = storage.loadState();
    wx.setClipboardData({
      data: JSON.stringify(state, null, 2),
      success() {
        wx.showToast({ title: 'JSON 备份已复制，可粘贴存至文件传输助手', icon: 'none', duration: 2400 });
      }
    });
  },

  handleImportBackup() {
    wx.getClipboardData({
      success: (res) => {
        const rawText = (res && res.data) || '';
        let preview;
        try {
          const parsed = JSON.parse(String(rawText).trim());
          const cand = (parsed && parsed.state && Array.isArray(parsed.state.plants)) ? parsed.state : parsed;
          if (!cand || !Array.isArray(cand.plants) || !cand.climate) {
            throw new Error('invalid');
          }
          preview = { plantCount: cand.plants.length, logCount: Array.isArray(cand.logs) ? cand.logs.length : 0 };
        } catch (e) {
          wx.showToast({ title: '剪贴板里不是有效的植愈手账 JSON 备份', icon: 'none', duration: 2400 });
          return;
        }
        wx.showModal({
          title: '导入手账备份',
          content: `检测到备份包含 ${preview.plantCount} 盆植物、${preview.logCount} 条手账记录。确认覆盖当前阳台数据并导入吗？`,
          confirmColor: '#5B8A5E',
          success: (m) => {
            if (!m.confirm) return;
            const out = storage.importStateFromJson(rawText);
            if (!out.ok) {
              wx.showToast({ title: out.error || '导入失败', icon: 'none' });
              return;
            }
            this.setData({ showSettingsSheet: false, undoBanner: null });
            this.refreshView(out.state);
            wx.showToast({ title: `已导入 ${out.plantCount} 盆植物`, icon: 'success' });
          }
        });
      },
      fail: () => {
        wx.showToast({ title: '未能读取剪贴板，请先复制备份内容', icon: 'none' });
      }
    });
  },

  handleClearAllPlants() {
    wx.showModal({
      title: '清空所有植物',
      content: '确认一键清空当前全部示例植物与养护记录，从零开始记录你的阳台吗？',
      confirmColor: '#D47A53',
      success: (res) => {
        if (res.confirm) {
          const next = storage.clearAllPlantsAndLogs();
          this.setData({ showSettingsSheet: false, undoBanner: null });
          this.refreshView(next);
          wx.showToast({ title: '已清空，点右上角「添新盆」开始吧', icon: 'none' });
        }
      }
    });
  },

  handleResetDemo() {
    wx.showModal({
      title: '恢复示例阳台',
      content: '确认重置为初次示例绿植与手账记录吗？当前本地记录将被覆盖。',
      confirmColor: '#C95B4E',
      success: (res) => {
        if (res.confirm) {
          const next = storage.resetDemoState();
          this.setData({ showSettingsSheet: false, undoBanner: null });
          this.refreshView(next);
          wx.showToast({ title: '已恢复示例阳台', icon: 'none' });
        }
      }
    });
  },

  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: `/pages/detail/detail?id=${encodeURIComponent(id)}` });
  },

  goAddPlant() {
    wx.navigateTo({ url: '/pages/plant-form/plant-form' });
  },

  onShareAppMessage() {
    return {
      title: '植愈手账 · 绿植动态浇水日记',
      path: '/pages/balcony/balcony'
    };
  },

  onShareTimeline() {
    return {
      title: '植愈手账 · 按当地天气动态算浇水周期的绿植手账'
    };
  }
});
