// miniprogram/utils/storage.js
// 微信小程序本地持久化状态管理（wx.getStorageSync / wx.setStorageSync）

const { CARE_ACTIONS, getSpeciesById } = require('./data');
const { createInitialState, formatDateISO, formatNowTime } = require('./watering');

const STORAGE_KEY = 'zhiyu_botanical_journal_v2';
const AI_CONFIG_KEY = 'zhiyu_ai_vision_config_v1';
const DEFAULT_AI_CONFIG = {
  provider: 'openai_compat',
  endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  model: 'qwen-vl-plus',
  apiKey: ''
};

function loadAiConfig() {
  try {
    const raw = wx.getStorageSync(AI_CONFIG_KEY);
    if (raw && typeof raw === 'object') {
      return Object.assign({}, DEFAULT_AI_CONFIG, raw);
    }
  } catch (e) {}
  return Object.assign({}, DEFAULT_AI_CONFIG);
}

function saveAiConfig(cfg) {
  try {
    wx.setStorageSync(AI_CONFIG_KEY, Object.assign({}, DEFAULT_AI_CONFIG, cfg));
  } catch (e) {}
}

function loadState() {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    if (raw && Array.isArray(raw.plants) && raw.climate) {
      if (!Array.isArray(raw.logs)) raw.logs = [];
      return raw;
    }
  } catch (e) {
    // ignore storage read error
  }
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state) {
  try {
    wx.setStorageSync(STORAGE_KEY, state);
  } catch (e) {
    // ignore storage write error
  }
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

function updateClimate(patch) {
  const state = loadState();
  state.climate = Object.assign({}, state.climate, patch);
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

  if (draft.id) {
    const idx = state.plants.findIndex((p) => p.id === draft.id);
    if (idx >= 0) {
      state.plants[idx] = Object.assign({}, state.plants[idx], {
        speciesId: draft.speciesId,
        customSpeciesName: String(draft.customSpeciesName || '').trim(),
        customBaseDays: customBase,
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
        note: String(draft.note || '').trim()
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
    note: String(draft.note || '').trim()
  };
  state.plants.unshift(newPlant);
  saveState(state);
  return { state, isEdit: false, nickname: nick, plant: newPlant };
}

function deletePlantById(plantId) {
  const state = loadState();
  const plant = state.plants.find((p) => p.id === plantId);
  state.plants = state.plants.filter((p) => p.id !== plantId);
  saveState(state);
  return { state, plant };
}

module.exports = {
  STORAGE_KEY,
  loadAiConfig,
  saveAiConfig,
  loadState,
  saveState,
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
