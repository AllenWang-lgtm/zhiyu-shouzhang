// miniprogram/pages/detail/detail.js
const { CARE_ACTIONS } = require('../../utils/data');
const { getPlantIllustrationUri } = require('../../utils/plantSvg');
const {
  evaluatePlantWatering,
  analyzeWateringHistory,
  formatDateISO,
  formatShortCNDate
} = require('../../utils/watering');
const storage = require('../../utils/storage');

Page({
  data: {
    plantId: '',
    plant: null,
    ev: null,
    isPhoto: false,
    visualSrc: '',
    calibration: null,
    recentLogs: [],
    showNoteSheet: false,
    careActions: CARE_ACTIONS,
    noteAction: 'note',
    noteText: ''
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

    wx.setNavigationBarTitle({ title: `${plant.nickname} · 植物档案` });

    this.setData({
      plant,
      ev,
      careGuide,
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
