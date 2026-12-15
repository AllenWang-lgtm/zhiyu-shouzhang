// miniprogram/utils/storage.js
// 微信小程序本地持久化状态管理（wx.getStorageSync / wx.setStorageSync）

const { CARE_ACTIONS, getSpeciesById } = require('./data');
const { createInitialState, formatDateISO, formatNowTime } = require('./watering');

const STORAGE_KEY = 'zhiyu_botanical_journal_v2';
const AI_CONFIG_KEY = 'zhiyu_ai_vision_config_v1';
const AI_PRESETS = {
  qwen_vl: {
    id: 'qwen_vl',
    label: '通义千问 VL',
    provider: 'openai_compat',
    endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: 'qwen-vl-plus',
    domainHint: 'https://dashscope.aliyuncs.com'
  },
  zhipu: {
    id: 'zhipu',
    label: '智谱 GLM-4V',
    provider: 'openai_compat',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-4v-flash',
    domainHint: 'https://open.bigmodel.cn（glm-4v-flash 官方免费视觉模型）'
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    provider: 'openai_compat',
    endpoint: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-vl2',
    domainHint: 'https://api.deepseek.com（注：官方直连暂不支持传图，用硅基流动等中转可改为 https://api.siliconflow.cn/v1/chat/completions）'
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    provider: 'gemini',
    endpoint: '',
    model: 'gemini-2.0-flash',
    domainHint: 'https://generativelanguage.googleapis.com'
  }
};
const DEFAULT_AI_CONFIG = {
  preset: 'zhipu',
  provider: 'openai_compat',
  endpoint: AI_PRESETS.zhipu.endpoint,
  model: AI_PRESETS.zhipu.model,
  apiKey: ''
};

function getUserDataPath() {
  return (typeof wx !== 'undefined' && wx.env && wx.env.USER_DATA_PATH) ? wx.env.USER_DATA_PATH : '';
}

function readJsonBackupFile(filename) {
  const dir = getUserDataPath();
  if (!dir || typeof wx.getFileSystemManager !== 'function') return null;
  try {
    const fs = wx.getFileSystemManager();
    const content = fs.readFileSync(`${dir}/${filename}`, 'utf8');
    if (content && typeof content === 'string') {
      return JSON.parse(content);
    }
  } catch (e) {}
  return null;
}

function writeJsonBackupFile(filename, data) {
  const dir = getUserDataPath();
  if (!dir || typeof wx.getFileSystemManager !== 'function') return false;
  try {
    const fs = wx.getFileSystemManager();
    fs.writeFileSync(`${dir}/${filename}`, JSON.stringify(data), 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

function parseMaybeJson(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
  return null;
}

function loadAiConfig() {
  try {
    const raw = parseMaybeJson(wx.getStorageSync(AI_CONFIG_KEY));
    if (raw && typeof raw === 'object') {
      return Object.assign({}, DEFAULT_AI_CONFIG, raw);
    }
  } catch (e) {}
  const fromFile = readJsonBackupFile('zhiyu_ai_cfg_v1.json');
  if (fromFile && typeof fromFile === 'object') {
    const merged = Object.assign({}, DEFAULT_AI_CONFIG, fromFile);
    try { wx.setStorageSync(AI_CONFIG_KEY, merged); } catch (e) {}
    return merged;
  }
  return Object.assign({}, DEFAULT_AI_CONFIG);
}

function saveAiConfig(cfg) {
  const next = Object.assign({}, DEFAULT_AI_CONFIG, cfg);
  try {
    wx.setStorageSync(AI_CONFIG_KEY, next);
  } catch (e) {}
  writeJsonBackupFile('zhiyu_ai_cfg_v1.json', next);
}

function pruneClimateHistory(history) {
  const src = (history && typeof history === 'object') ? history : {};
  const keys = Object.keys(src).sort();
  if (keys.length <= 45) return src;
  const trimmed = {};
  keys.slice(-45).forEach((k) => { trimmed[k] = src[k]; });
  return trimmed;
}

function normalizeState(raw) {
  if (!raw || !Array.isArray(raw.plants) || !raw.climate) return null;
  if (!Array.isArray(raw.logs)) raw.logs = [];
  if (!raw.climateHistory || typeof raw.climateHistory !== 'object') {
    raw.climateHistory = {};
  }
  return raw;
}

function loadState() {
  try {
    const raw = normalizeState(parseMaybeJson(wx.getStorageSync(STORAGE_KEY)));
    if (raw) return raw;
  } catch (e) {}
  // 若主缓存偶发丢失，自动从永久文件目录恢复
  const fromFile = normalizeState(readJsonBackupFile('zhiyu_journal_v2.json'));
  if (fromFile) {
    try { wx.setStorageSync(STORAGE_KEY, fromFile); } catch (e) {}
    return fromFile;
  }
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state) {
  let okStorage = false;
  try {
    wx.setStorageSync(STORAGE_KEY, state);
    okStorage = true;
  } catch (e) {}
  const okFile = writeJsonBackupFile('zhiyu_journal_v2.json', state);
  return okStorage || okFile;
}

function savePermanentPhoto(tempFilePath) {
  if (!tempFilePath || typeof tempFilePath !== 'string') return '';
  const dir = getUserDataPath();
  if (!dir || tempFilePath.indexOf(dir) === 0 || typeof wx.getFileSystemManager !== 'function') {
    return tempFilePath;
  }
  try {
    const fs = wx.getFileSystemManager();
    const photoDir = `${dir}/plant_photos`;
    try { fs.mkdirSync(photoDir, true); } catch (e) {}
    const extMatch = tempFilePath.match(/\.([a-zA-Z0-9]{2,5})(?:\?|$)/);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const dest = `${photoDir}/p_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
    fs.copyFileSync(tempFilePath, dest);
    return dest;
  } catch (e) {
    try {
      const fs = wx.getFileSystemManager();
      if (typeof fs.saveFileSync === 'function') {
        return fs.saveFileSync(tempFilePath);
      }
    } catch (e2) {}
    return tempFilePath;
  }
}

function removePermanentPhoto(photoPath) {
  const dir = getUserDataPath();
  if (!dir || !photoPath || photoPath.indexOf(`${dir}/plant_photos/`) !== 0) return;
  try {
    wx.getFileSystemManager().unlinkSync(photoPath);
  } catch (e) {}
}

function importStateFromJson(jsonText) {
  try {
    const text = String(jsonText || '').trim();
    if (!text) return { ok: false, error: '剪贴板内容为空' };
    const parsed = JSON.parse(text);
    const candidate = (parsed && parsed.state && Array.isArray(parsed.state.plants)) ? parsed.state : parsed;
    const valid = normalizeState(candidate);
    if (!valid) {
      return { ok: false, error: '剪贴板不是有效的「植愈手账」JSON 备份' };
    }
    valid.climateHistory = pruneClimateHistory(valid.climateHistory);
    saveState(valid);
    return {
      ok: true,
      state: valid,
      plantCount: valid.plants.length,
      logCount: valid.logs.length
    };
  } catch (e) {
    return { ok: false, error: 'JSON 格式解析失败，请确认已完整复制备份文本' };
  }
}

function getRuntimeChannelInfo() {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getAccountInfoSync === 'function') {
      const mp = (wx.getAccountInfoSync() || {}).miniProgram || {};
      const envVersion = mp.envVersion || 'unknown';
      const labelMap = { release: '正式版', trial: '体验版', develop: '开发版（预览）' };
      return {
        envVersion,
        envLabel: labelMap[envVersion] || '本地运行',
        version: mp.version || ''
      };
    }
  } catch (e) {}
  return { envVersion: 'unknown', envLabel: '本地运行', version: '' };
}

function resetDemoState() {
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function clearAllPlantsAndLogs() {
  const state = loadState();
  state.plants = [];
  state.logs = [];
  saveState(state);
  return state;
}

function updateClimate(patch, options) {
  const state = loadState();
  const opts = options || {};
  state.climate = Object.assign({}, state.climate, patch);
  const baseHist = opts.replaceHistory ? {} : Object.assign({}, state.climateHistory || {});
  if (opts.dailyHistory && typeof opts.dailyHistory === 'object') {
    Object.keys(opts.dailyHistory).forEach((k) => {
      baseHist[k] = opts.dailyHistory[k];
    });
  }
  const todayISO = formatDateISO(new Date());
  if (state.climate.temperature !== undefined && state.climate.weather) {
    baseHist[todayISO] = {
      temperature: Number(state.climate.temperature),
      weather: state.climate.weather,
      season: state.climate.season,
      source: state.climate.syncSource || 'manual'
    };
  }
  state.climateHistory = pruneClimateHistory(baseHist);
  saveState(state);
  return state;
}

function waterPlantById(plantId) {
  const state = loadState();
  const plant = state.plants.find((p) => p.id === plantId);
  if (!plant) return null;

  const prevLastWatered = plant.lastWateredDate;
  const today = formatDateISO(new Date());
  const logId = `log_${Date.now()}`;

  plant.lastWateredDate = today;
  state.logs.unshift({
    id: logId,
    plantId: plant.id,
    plantName: plant.nickname,
    speciesId: plant.speciesId,
    action: 'water',
    date: today,
    time: formatNowTime(),
    temperature: state.climate.temperature,
    weather: state.climate.weather,
    note: `已为「${plant.nickname}」浇透水，当前气温 ${state.climate.temperature}°C。`
  });

  saveState(state);
  return {
    state,
    plant,
    undoToken: { plantId: plant.id, prevLastWatered, logId }
  };
}

function undoWaterAction(undoToken) {
  if (!undoToken) return loadState();
  const state = loadState();
  const plant = state.plants.find((p) => p.id === undoToken.plantId);
  if (plant) {
    plant.lastWateredDate = undoToken.prevLastWatered;
  }
  state.logs = state.logs.filter((l) => l.id !== undoToken.logId);
  saveState(state);
  return state;
}

function logCareAction({ plantId, action, note, date }) {
  const state = loadState();
  const plant = state.plants.find((p) => p.id === plantId);
  if (!plant) return null;

  const d = date || formatDateISO(new Date());
  if (action === 'water' && (!plant.lastWateredDate || d >= plant.lastWateredDate)) {
    plant.lastWateredDate = d;
  } else if (action === 'fertilize' && (!plant.lastFertilizedDate || d >= plant.lastFertilizedDate)) {
    plant.lastFertilizedDate = d;
  } else if (action === 'mist' && (!plant.lastMistedDate || d >= plant.lastMistedDate)) {
    plant.lastMistedDate = d;
  }
  const act = CARE_ACTIONS.find((a) => a.id === action) || CARE_ACTIONS[0];
  state.logs.unshift({
    id: `log_${Date.now()}`,
    plantId: plant.id,
    plantName: plant.nickname,
    speciesId: plant.speciesId,
    action,
    date: d,
    time: formatNowTime(),
    temperature: state.climate.temperature,
    weather: state.climate.weather,
    note: String(note || '').trim() || `完成了一次${act.label}。`
  });
  state.logs.sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  saveState(state);
  return { state, plant, act };
}

function deleteLogById(logId) {
  const state = loadState();
  state.logs = state.logs.filter((l) => l.id !== logId);
  saveState(state);
  return state;
}

function applyCalibration(plantId, suggestedBaseDays) {
  const state = loadState();
  const plant = state.plants.find((p) => p.id === plantId);
  if (!plant) return null;
  plant.customBaseDays = Number(suggestedBaseDays);
  saveState(state);
  return { state, plant };
}

function upsertPlant(draft) {
  const state = loadState();
  const sp = getSpeciesById(draft.speciesId);
  const nick = String(draft.nickname || '').trim()
    || (draft.speciesId === 'custom' && draft.customSpeciesName ? draft.customSpeciesName : sp.name);
  const customBase = Number(draft.customBaseDays) === sp.baseIntervalDays
    ? null
    : Number(draft.customBaseDays || sp.baseIntervalDays);
  const fertDays = draft.fertilizeIntervalDays !== undefined && draft.fertilizeIntervalDays !== null && draft.fertilizeIntervalDays !== ''
    ? Math.max(0, Math.min(90, Number(draft.fertilizeIntervalDays)))
    : null;
  const mistDays = draft.mistIntervalDays !== undefined && draft.mistIntervalDays !== null && draft.mistIntervalDays !== ''
    ? Math.max(0, Math.min(30, Number(draft.mistIntervalDays)))
    : null;

  if (draft.id) {
    const idx = state.plants.findIndex((p) => p.id === draft.id);
    if (idx >= 0) {
      state.plants[idx] = Object.assign({}, state.plants[idx], {
        speciesId: draft.speciesId,
        customSpeciesName: String(draft.customSpeciesName || '').trim(),
        customBaseDays: customBase,
        fertilizeIntervalDays: fertDays,
        mistIntervalDays: mistDays,
        coldTolerance: draft.coldTolerance !== undefined && draft.coldTolerance !== null
          ? Number(draft.coldTolerance)
          : sp.coldTolerance,
        nickname: nick,
        location: draft.location || sp.defaultLocation,
        potMaterial: draft.potMaterial || sp.defaultPot,
        potSize: draft.potSize || sp.defaultSize,
        soilType: draft.soilType || sp.defaultSoil || 'universal',
        lastWateredDate: draft.lastWateredDate || formatDateISO(new Date()),
        photoPath: draft.photoPath || '',
        note: String(draft.note || '').trim(),
        aiCareProfile: draft.aiCareProfile || null
      });
    }
    saveState(state);
    return { state, isEdit: true, nickname: nick };
  }

  const newPlant = {
    id: `plant_${Date.now()}`,
    speciesId: draft.speciesId,
    customSpeciesName: String(draft.customSpeciesName || '').trim(),
    customBaseDays: customBase,
    fertilizeIntervalDays: fertDays,
    mistIntervalDays: mistDays,
    coldTolerance: draft.coldTolerance !== undefined && draft.coldTolerance !== null
      ? Number(draft.coldTolerance)
      : sp.coldTolerance,
    nickname: nick,
    location: draft.location || sp.defaultLocation,
    potMaterial: draft.potMaterial || sp.defaultPot,
    potSize: draft.potSize || sp.defaultSize,
    soilType: draft.soilType || sp.defaultSoil || 'universal',
    lastWateredDate: draft.lastWateredDate || formatDateISO(new Date()),
    lastFertilizedDate: '',
    lastMistedDate: '',
    photoPath: draft.photoPath || '',
    note: String(draft.note || '').trim(),
    aiCareProfile: draft.aiCareProfile || null
  };
  state.plants.unshift(newPlant);
  saveState(state);
  return { state, isEdit: false, nickname: nick, plant: newPlant };
}

function deletePlantById(plantId) {
  const state = loadState();
  const plant = state.plants.find((p) => p.id === plantId);
  if (plant && plant.photoPath) {
    removePermanentPhoto(plant.photoPath);
  }
  state.plants = state.plants.filter((p) => p.id !== plantId);
  saveState(state);
  return { state, plant };
}

module.exports = {
  STORAGE_KEY,
  AI_PRESETS,
  loadAiConfig,
  saveAiConfig,
  loadState,
  saveState,
  savePermanentPhoto,
  removePermanentPhoto,
  importStateFromJson,
  getRuntimeChannelInfo,
  resetDemoState,
  clearAllPlantsAndLogs,
  updateClimate,
  waterPlantById,
  undoWaterAction,
  logCareAction,
  deleteLogById,
  applyCalibration,
  upsertPlant,
  deletePlantById
};
