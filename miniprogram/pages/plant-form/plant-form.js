// miniprogram/pages/plant-form/plant-form.js
const {
  PLANT_SPECIES,
  LIGHT_LOCATIONS,
  POT_MATERIALS,
  POT_SIZES,
  SOIL_TYPES,
  getSpeciesById,
  getSpeciesCareGuide
} = require('../../utils/data');
const { getPlantIllustrationUri } = require('../../utils/plantSvg');
const {
  evaluatePlantWatering,
  formatDateISO,
  addDaysISO
} = require('../../utils/watering');
const storage = require('../../utils/storage');
const aiIdentify = require('../../utils/aiIdentify');

Page({
  data: {
    isEdit: false,
    speciesOptions: PLANT_SPECIES.map((sp) => ({
      id: sp.id,
      name: sp.name,
      shortName: sp.name.slice(0, 4),
      illustration: getPlantIllustrationUri(sp.id)
    })),
    lightLocations: LIGHT_LOCATIONS,
    potMaterials: POT_MATERIALS,
    potSizes: POT_SIZES,
    soilTypes: SOIL_TYPES,
    draft: {},
    selectedSpecies: PLANT_SPECIES[0],
    selectedCareGuide: getSpeciesCareGuide('monstera'),
    previewVisualSrc: '',
    climateTemp: 21,
    previewInterval: 7,
    identifying: false,
    aiObservation: ''
  },

  onLoad(options) {
    const state = storage.loadState();
    this._climate = state.climate;

    const editId = options && options.id ? decodeURIComponent(options.id) : '';
    const presetSpeciesId = options && options.speciesId ? decodeURIComponent(options.speciesId) : 'monstera';

    if (editId) {
      const existing = state.plants.find((p) => p.id === editId);
      if (existing) {
        const sp = getSpeciesById(existing.speciesId);
        const cg = getSpeciesCareGuide(existing.speciesId);
        wx.setNavigationBarTitle({ title: '编辑植物档案' });
        this.applyDraft({
          id: existing.id,
          speciesId: existing.speciesId,
          customSpeciesName: existing.customSpeciesName || '',
          customBaseDays: existing.customBaseDays || sp.baseIntervalDays,
          fertilizeIntervalDays: existing.fertilizeIntervalDays !== undefined && existing.fertilizeIntervalDays !== null
            ? Number(existing.fertilizeIntervalDays)
            : cg.fertInterval,
          mistIntervalDays: existing.mistIntervalDays !== undefined && existing.mistIntervalDays !== null
            ? Number(existing.mistIntervalDays)
            : (cg.mistEnabled ? cg.mistInterval : 0),
          coldTolerance: existing.coldTolerance !== undefined && existing.coldTolerance !== null
            ? existing.coldTolerance
            : sp.coldTolerance,
          nickname: existing.nickname || '',
          location: existing.location || sp.defaultLocation,
          potMaterial: existing.potMaterial || sp.defaultPot,
          potSize: existing.potSize || sp.defaultSize,
          soilType: existing.soilType || sp.defaultSoil || 'universal',
          lastWateredDate: existing.lastWateredDate || formatDateISO(new Date()),
          photoPath: existing.photoPath || '',
          note: existing.note || '',
          aiCareProfile: existing.aiCareProfile || null
        }, true);
        return;
      }
    }

    const sp = getSpeciesById(presetSpeciesId);
    const cg = getSpeciesCareGuide(sp.id);
    wx.setNavigationBarTitle({ title: '入住我的阳台' });
    this.applyDraft({
      id: '',
      speciesId: sp.id,
      customSpeciesName: '',
      customBaseDays: sp.baseIntervalDays,
      fertilizeIntervalDays: cg.fertInterval,
      mistIntervalDays: cg.mistEnabled ? cg.mistInterval : 0,
      coldTolerance: sp.coldTolerance,
      nickname: '',
      location: sp.defaultLocation,
      potMaterial: sp.defaultPot,
      potSize: sp.defaultSize,
      soilType: sp.defaultSoil || 'universal',
      lastWateredDate: formatDateISO(new Date()),
      photoPath: '',
      note: '',
      aiCareProfile: null
    }, false);
  },

  applyDraft(draft, isEditFlag) {
    const isEdit = isEditFlag !== undefined ? isEditFlag : this.data.isEdit;
    const sp = getSpeciesById(draft.speciesId);
    const cg = getSpeciesCareGuide(draft.speciesId);
    const ev = evaluatePlantWatering(draft, this._climate || storage.loadState().climate);

    this.setData({
      isEdit,
      draft,
      selectedSpecies: sp,
      selectedCareGuide: cg,
      previewVisualSrc: draft.photoPath || getPlantIllustrationUri(draft.speciesId),
      climateTemp: (this._climate && this._climate.temperature) || 21,
      previewInterval: ev.recommendedInterval
    });
  },

  pickSpecies(e) {
    const id = e.currentTarget.dataset.id;
    const sp = getSpeciesById(id);
    const cg = getSpeciesCareGuide(id);
    const next = Object.assign({}, this.data.draft, {
      speciesId: sp.id,
      customBaseDays: sp.baseIntervalDays,
      fertilizeIntervalDays: cg.fertInterval,
      mistIntervalDays: cg.mistEnabled ? cg.mistInterval : 0,
      coldTolerance: sp.coldTolerance
    });
    if (!this.data.isEdit) {
      next.location = sp.defaultLocation;
      next.potMaterial = sp.defaultPot;
      next.potSize = sp.defaultSize;
      next.soilType = sp.defaultSoil || 'universal';
    }
    this.applyDraft(next);
  },

  onCustomSpeciesInput(e) {
    this.setData({ 'draft.customSpeciesName': e.detail.value });
  },

  onNicknameInput(e) {
    this.setData({ 'draft.nickname': e.detail.value });
  },

  onNoteInput(e) {
    this.setData({ 'draft.note': e.detail.value });
  },

  stepBaseDays(e) {
    const delta = Number(e.currentTarget.dataset.step);
    const cur = Number(this.data.draft.customBaseDays || this.data.selectedSpecies.baseIntervalDays);
    const nextVal = Math.max(1, Math.min(40, cur + delta));
    const next = Object.assign({}, this.data.draft, { customBaseDays: nextVal });
    this.applyDraft(next);
  },

  stepCareDays(e) {
    const field = e.currentTarget.dataset.field;
    const delta = Number(e.currentTarget.dataset.step);
    const maxVal = field === 'fertilizeIntervalDays' ? 60 : 14;
    const cur = Number(this.data.draft[field] || 0);
    const nextVal = Math.max(0, Math.min(maxVal, cur + delta));
    const next = Object.assign({}, this.data.draft, { [field]: nextVal });
    this.applyDraft(next);
  },

  selectDraftField(e) {
    const field = e.currentTarget.dataset.field;
    const val = e.currentTarget.dataset.val;
    const next = Object.assign({}, this.data.draft);
    next[field] = val;
    this.applyDraft(next);
  },

  setQuickDate(e) {
    const offset = Number(e.currentTarget.dataset.offset);
    const dateStr = addDaysISO(formatDateISO(new Date()), offset);
    this.setData({ 'draft.lastWateredDate': dateStr });
  },

  onLastWateredChange(e) {
    this.setData({ 'draft.lastWateredDate': e.detail.value });
  },

  choosePhoto(e, autoIdentifyAfter) {
    const shouldAutoAi = autoIdentifyAfter === true;
    const onPicked = (filePath) => {
      if (!filePath) return;
      const savedPath = storage.savePermanentPhoto(filePath);
      const next = Object.assign({}, this.data.draft, { photoPath: savedPath });
      this.applyDraft(next);
      if (shouldAutoAi) {
        this.runCloudIdentify(savedPath);
      } else {
        wx.showToast({ title: '已贴入照片并永久保存，可点 AI 识图', icon: 'none' });
      }
    };

    const fallbackChooseImage = () => {
      wx.chooseImage({
        count: 1,
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
        success: (res) => {
          const fp = res.tempFilePaths && res.tempFilePaths[0];
          onPicked(fp);
        },
        fail: (err) => {
          if (err && err.errMsg && err.errMsg.indexOf('cancel') !== -1) return;
          wx.showToast({ title: '未能打开相册/相机，请检查权限', icon: 'none' });
        }
      });
    };

    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed'],
        success: (res) => {
          const file = res.tempFiles && res.tempFiles[0];
          onPicked(file && file.tempFilePath);
        },
        fail: (err) => {
          if (err && err.errMsg && err.errMsg.indexOf('cancel') !== -1) return;
          fallbackChooseImage();
        }
      });
    } else {
      fallbackChooseImage();
    }
  },

  clearPhoto() {
    const next = Object.assign({}, this.data.draft, { photoPath: '' });
    this.setData({ aiObservation: '' });
    this.applyDraft(next);
  },

  applyAiResult(r) {
    const fallbackCg = getSpeciesCareGuide(r.matchedSpeciesId || 'custom');
    const fertInterval = r.fertilizeIntervalDays !== undefined ? Number(r.fertilizeIntervalDays) : fallbackCg.fertInterval;
    const mistInterval = r.mistEnabled === false
      ? 0
      : (r.mistIntervalDays !== undefined ? Number(r.mistIntervalDays) : (fallbackCg.mistEnabled ? fallbackCg.mistInterval : 0));
    const aiCareProfile = {
      speciesName: r.speciesName || '',
      latin: r.latin || '',
      wateringPrinciple: r.wateringPrinciple || '见干见湿',
      lightPreference: r.lightPreference || '明亮柔和散射光',
      heatAlertTemp: r.heatAlertTemp !== undefined ? r.heatAlertTemp : 34,
      summary: r.summary || '',
      fertilizeType: r.fertilizeType || fallbackCg.fertType,
      fertilizeDosage: r.fertilizeDosage || fallbackCg.fertDosage,
      fertilizeIntervalDays: fertInterval,
      fertilizeNote: r.fertilizeNote || fallbackCg.fertNote || '',
      mistEnabled: mistInterval > 0,
      mistIntervalDays: mistInterval,
      mistTip: r.mistTip || fallbackCg.mistTip,
      tips: Array.isArray(r.tips) ? r.tips : [],
      healthObservation: r.healthObservation || ''
    };
    const next = Object.assign({}, this.data.draft, {
      speciesId: r.matchedSpeciesId || 'custom',
      customBaseDays: r.recommendedBaseDays || 7,
      fertilizeIntervalDays: fertInterval,
      mistIntervalDays: mistInterval,
      coldTolerance: r.coldTolerance !== undefined ? r.coldTolerance : 8,
      potMaterial: r.suggestedPot || 'ceramic',
      soilType: r.suggestedSoil || 'universal',
      location: r.suggestedLocation || 'bright_window',
      aiCareProfile
    });
    if (next.speciesId === 'custom') {
      next.customSpeciesName = r.speciesName || '';
    }
    if (!next.nickname) {
      next.nickname = r.speciesName || '';
    }
    if (!next.note && r.healthObservation) {
      next.note = r.healthObservation;
    }
    this.setData({
      identifying: false,
      aiObservation: r.healthObservation || ''
    });
    this.applyDraft(next);
    wx.showToast({ title: `已识别「${r.speciesName}」并生成养护小抄`, icon: 'none' });
  },

  runCloudIdentify(photoPath) {
    this.setData({ identifying: true });
    aiIdentify.identifyPlantViaCloud(photoPath)
      .then((res) => this.applyAiResult(res))
      .catch((err) => {
        this.setData({ identifying: false });
        wx.showToast({
          title: (err && err.message) || '云函数识图未就绪，可先用演示识图',
          icon: 'none',
          duration: 2800
        });
      });
  },

  handleCloudIdentify() {
    if (this.data.identifying) return;
    if (!this.data.draft.photoPath) {
      this.choosePhoto(null, true);
      return;
    }
    this.runCloudIdentify(this.data.draft.photoPath);
  },

  handleDemoIdentify() {
    if (this.data.identifying) return;
    this.setData({ identifying: true });
    aiIdentify.simulateIdentify().then((res) => this.applyAiResult(res));
  },

  submitForm() {
    const res = storage.upsertPlant(this.data.draft);
    wx.showToast({
      title: res.isEdit ? `已更新「${res.nickname}」档案` : `欢迎「${res.nickname}」入住阳台`,
      icon: 'success'
    });
    setTimeout(() => {
      wx.navigateBack();
    }, 500);
  }
});
