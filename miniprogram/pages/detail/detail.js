// miniprogram/pages/detail/detail.js
const {
  CARE_ACTIONS,
  POT_MATERIALS,
  POT_SIZES,
  SOIL_TYPES,
  LIGHT_LOCATIONS,
  WEATHERS
} = require('../../utils/data');
const { getPlantIllustrationUri } = require('../../utils/plantSvg');
const {
  evaluatePlantWatering,
  analyzeWateringHistory,
  formatDateISO,
  formatShortCNDate
} = require('../../utils/watering');
const {
  SYMPTOM_TAGS,
  diagnosePlantPhoto,
  simulateDiagnosis
} = require('../../utils/aiIdentify');
const storage = require('../../utils/storage');

Page({
  data: {
    plantId: '',
    plant: null,
    climate: null,
    ev: null,
    isPhoto: false,
    visualSrc: '',
    calibration: null,
    recentLogs: [],
    showNoteSheet: false,
    careActions: CARE_ACTIONS,
    noteAction: 'note',
    noteText: '',
    showDoctorSheet: false,
    hasAiKey: false,
    symptomList: SYMPTOM_TAGS.map((name) => ({ name, active: false })),
    doctorPhotoPath: '',
    doctorNote: '',
    doctorLoading: false,
    doctorResult: null,
    doctorSaved: false
  },

  onLoad(options) {
    const id = options && options.id ? decodeURIComponent(options.id) : '';
    this.setData({ plantId: id });
  },

  onShow() {
    this.refreshView();
  },

  refreshView(overrideState) {
    const state = overrideState || storage.loadState();
    const plant = state.plants.find((p) => p.id === this.data.plantId);
    if (!plant) {
      wx.showToast({ title: '未找到该植物档案', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 800);
      return;
    }

    const ev = evaluatePlantWatering(plant, state.climate, new Date(), state.climateHistory, state.logs);
    const calibration = analyzeWateringHistory(plant, state.logs, ev);
    const recentLogs = state.logs
      .filter((l) => l.plantId === plant.id)
      .slice(0, 6)
      .map((l) => {
        const act = CARE_ACTIONS.find((a) => a.id === l.action) || CARE_ACTIONS[0];
        return Object.assign({}, l, {
          actionLabel: act.label,
          actionColor: act.color,
          shortDate: formatShortCNDate(l.date)
        });
      });

    const aiP = plant.aiCareProfile || null;
    const careGuide = {
      isAi: Boolean(aiP),
      summary: (aiP && aiP.summary) || ev.species.summary || '',
      lightPreference: (aiP && aiP.lightPreference) || ev.species.lightPreference || '',
      tips: (aiP && Array.isArray(aiP.tips) && aiP.tips.length) ? aiP.tips : (ev.species.tips || [])
    };

    const aiCfg = storage.loadAiConfig();
    const hasAiKey = Boolean(aiCfg && aiCfg.apiKey && aiCfg.apiKey.trim());

    wx.setNavigationBarTitle({ title: `${plant.nickname} · 植物档案` });

    this.setData({
      plant,
      climate: state.climate,
      ev,
      careGuide,
      hasAiKey,
      isPhoto: Boolean(plant.photoPath),
      visualSrc: plant.photoPath || getPlantIllustrationUri(plant.speciesId),
      calibration,
      recentLogs
    });
  },

  handleQuickWater() {
    const res = storage.waterPlantById(this.data.plantId);
    if (!res) return;
    this.refreshView(res.state);
    wx.showToast({ title: `已给「${res.plant.nickname}」浇透水`, icon: 'success' });
  },

  handleQuickCare(e) {
    const action = e.currentTarget.dataset.action;
    const ev = this.data.ev;
    let defaultNote = '';
    if (action === 'fertilize' && ev && ev.fertilize) {
      defaultNote = `薄施了一次肥（推荐：${ev.fertilize.type}，${ev.fertilize.potAmount}）。`;
    } else if (action === 'mist' && ev && ev.mist) {
      defaultNote = `完成了一次喷雾保湿（当前湿度 ${ev.mist.status === 'due' ? '偏干' : '适宜'}）。`;
    }
    const res = storage.logCareAction({
      plantId: this.data.plantId,
      action,
      date: formatDateISO(new Date()),
      note: defaultNote
    });
    if (!res) return;
    this.refreshView(res.state);
    wx.showToast({ title: `已记录${res.act.shortLabel}并更新倒计时`, icon: 'none' });
  },

  handleApplyCalibration() {
    const cal = this.data.calibration;
    if (!cal) return;
    const res = storage.applyCalibration(this.data.plantId, cal.suggestedBaseDays);
    if (!res) return;
    this.refreshView(res.state);
    wx.showToast({
      title: `已微调基准为 ${cal.suggestedBaseDays} 天`,
      icon: 'success'
    });
  },

  // --- AI 拍照问诊 ---
  openDoctorSheet() {
    const aiCfg = storage.loadAiConfig();
    this.setData({
      showDoctorSheet: true,
      hasAiKey: Boolean(aiCfg && aiCfg.apiKey && aiCfg.apiKey.trim()),
      doctorLoading: false
    });
  },

  closeDoctorSheet() {
    this.setData({ showDoctorSheet: false });
  },

  chooseDoctorPhoto() {
    const onPicked = (tempPath) => {
      if (!tempPath) return;
      this.setData({
        doctorPhotoPath: tempPath,
        doctorResult: null,
        doctorSaved: false
      });
    };
    if (wx.chooseMedia) {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['camera', 'album'],
        sizeType: ['compressed'],
        success: (res) => {
          const f = res.tempFiles && res.tempFiles[0];
          onPicked(f && f.tempFilePath);
        }
      });
    } else {
      wx.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['camera', 'album'],
        success: (res) => {
          onPicked(res.tempFilePaths && res.tempFilePaths[0]);
        }
      });
    }
  },

  usePlantCoverPhoto() {
    const cover = this.data.plant && this.data.plant.photoPath;
    if (!cover) return;
    this.setData({
      doctorPhotoPath: cover,
      doctorResult: null,
      doctorSaved: false
    });
  },

  toggleSymptom(e) {
    const idx = Number(e.currentTarget.dataset.idx);
    const list = this.data.symptomList.map((item, i) => (
      i === idx ? Object.assign({}, item, { active: !item.active }) : item
    ));
    this.setData({ symptomList: list });
  },

  onDoctorNoteInput(e) {
    this.setData({ doctorNote: e.detail.value });
  },

  buildDoctorContext() {
    const plant = this.data.plant || {};
    const ev = this.data.ev || {};
    const c = this.data.climate || {};
    const potMat = (POT_MATERIALS.find((x) => x.id === plant.potMaterial) || {}).label || '常规花盆';
    const potSz = (POT_SIZES.find((x) => x.id === plant.potSize) || {}).label || '中盆';
    const soil = (SOIL_TYPES.find((x) => x.id === plant.soilType) || {}).label || '通用营养土';
    const loc = (LIGHT_LOCATIONS.find((x) => x.id === plant.location) || {}).label || '明亮散射光';
    const wObj = WEATHERS.find((x) => x.id === c.weather) || WEATHERS[0];
    const symptoms = this.data.symptomList.filter((x) => x.active).map((x) => x.name);

    return {
      plantName: plant.nickname || '我的绿植',
      speciesName: ev.speciesDisplayName || '未知绿植',
      potDesc: `${potSz} · ${potMat} · ${soil}`,
      locationDesc: loc,
      coldTolerance: ev.coldTolerance,
      heatAlertTemp: ev.heatAlertTemp,
      temperature: c.temperature,
      humidity: c.humidity !== undefined ? c.humidity : 55,
      weatherLabel: wObj ? wObj.label : '多云',
      lastWateredLabel: ev.lastWateredLabel || '未知',
      lastFertilizedLabel: (ev.fertilize && ev.fertilize.lastLabel) || '尚未记录施肥',
      recentLogs: (this.data.recentLogs || []).slice(0, 5),
      symptoms,
      userNote: this.data.doctorNote
    };
  },

  runDoctorDiagnosis(e) {
    if (this.data.doctorLoading) return;
    const isDemo = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode === 'demo';
    if (!isDemo && !this.data.doctorPhotoPath) {
      wx.showToast({ title: '请先拍一张患处叶片/盆土特写', icon: 'none' });
      this.chooseDoctorPhoto();
      return;
    }

    const ctx = this.buildDoctorContext();
    this.setData({ doctorLoading: true, doctorResult: null, doctorSaved: false });

    const task = isDemo
      ? simulateDiagnosis(ctx)
      : diagnosePlantPhoto(this.data.doctorPhotoPath, ctx);

    task
      .then((res) => {
        this.setData({
          doctorLoading: false,
          doctorResult: res,
          doctorSaved: false
        });
      })
      .catch((err) => {
        this.setData({ doctorLoading: false });
        if (err && err.code === 'NEED_CONFIG') {
          wx.showModal({
            title: '尚未配置 AI Key',
            content: '请先回「我的阳台 → 右上角整理台」填入免费智谱 glm-4v-flash API Key，或者点「演示问诊」先看看效果。',
            showCancel: false
          });
          return;
        }
        wx.showToast({
          title: (err && err.message) ? err.message.slice(0, 28) : '问诊失败，请重试',
          icon: 'none',
          duration: 2800
        });
      });
  },

  saveDoctorResultToLog() {
    const res = this.data.doctorResult;
    if (!res || this.data.doctorSaved) return;
    const firstStep = Array.isArray(res.immediateSteps) && res.immediateSteps[0] ? `｜首步：${res.immediateSteps[0]}` : '';
    const logRes = storage.logCareAction({
      plantId: this.data.plantId,
      action: 'note',
      date: formatDateISO(new Date()),
      note: `🩺 ${res.summaryNote || res.diagnosisTitle}${firstStep}`
    });
    if (!logRes) return;
    this.setData({ doctorSaved: true });
    this.refreshView(logRes.state);
    wx.showToast({ title: '已存入植物养护手账', icon: 'success' });
  },

  resetDoctorResult() {
    this.setData({
      doctorResult: null,
      doctorSaved: false
    });
  },

  openNoteSheet() {
    this.setData({
      showNoteSheet: true,
      noteAction: 'note',
      noteText: ''
    });
  },

  closeNoteSheet() {
    this.setData({ showNoteSheet: false });
  },

  noop() {},

  selectNoteAction(e) {
    this.setData({ noteAction: e.currentTarget.dataset.action });
  },

  onNoteInput(e) {
    this.setData({ noteText: e.detail.value });
  },

  submitNote() {
    const res = storage.logCareAction({
      plantId: this.data.plantId,
      action: this.data.noteAction,
      date: formatDateISO(new Date()),
      note: this.data.noteText
    });
    if (!res) return;
    this.setData({ showNoteSheet: false });
    this.refreshView(res.state);
    wx.showToast({ title: '已盖章记入手账', icon: 'success' });
  },

  goEditPlant() {
    wx.navigateTo({
      url: `/pages/plant-form/plant-form?id=${encodeURIComponent(this.data.plantId)}`
    });
  },

  handleDeletePlant() {
    const nick = this.data.plant ? this.data.plant.nickname : '这盆植物';
    wx.showModal({
      title: '移出阳台',
      content: `确定要将「${nick}」从我的阳台移除吗？`,
      confirmColor: '#C95B4E',
      success: (res) => {
        if (res.confirm) {
          storage.deletePlantById(this.data.plantId);
          wx.showToast({ title: `已移出「${nick}」`, icon: 'none' });
          setTimeout(() => wx.navigateBack(), 500);
        }
      }
    });
  },

  onShareAppMessage() {
    const nick = this.data.plant ? this.data.plant.nickname : '我的绿植';
    return {
      title: `植愈手账 · 看看我的「${nick}」养护小档案`,
      path: '/pages/balcony/balcony'
    };
  },

  onShareTimeline() {
    return {
      title: '植愈手账 · 绿植动态浇水日记'
    };
  }
});
