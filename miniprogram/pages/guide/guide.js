// miniprogram/pages/guide/guide.js
const { SEASONS, WEATHERS, PLANT_CATEGORIES, PLANT_SPECIES, getSpeciesById } = require('../../utils/data');
const { getPlantIllustrationUri } = require('../../utils/plantSvg');
const { evaluatePlantWatering, formatDateISO } = require('../../utils/watering');
const storage = require('../../utils/storage');

Page({
  data: {
    climate: {},
    seasonObj: SEASONS[0],
    weatherLabel: '晴朗',
    categories: PLANT_CATEGORIES,
    activeCategory: 'all',
    searchQuery: '',
    builtInCount: PLANT_SPECIES.filter((s) => s.id !== 'custom').length,
    speciesList: [],
    activeSpecies: null
  },

  onShow() {
    this.refreshView();
  },

  refreshView() {
    const state = storage.loadState();
    const c = state.climate;
    const seasonObj = SEASONS.find((s) => s.id === c.season) || SEASONS[0];
    const weatherObj = WEATHERS.find((w) => w.id === c.weather) || WEATHERS[0];
    const q = this.data.searchQuery.trim().toLowerCase();
    const cat = this.data.activeCategory;
    const today = formatDateISO(new Date());

    const builtIn = PLANT_SPECIES.filter((s) => s.id !== 'custom');
    const filtered = builtIn.filter((sp) => (
      (cat === 'all' || sp.category === cat) &&
      (!q || sp.name.toLowerCase().includes(q) || sp.categoryLabel.toLowerCase().includes(q) || sp.wateringPrinciple.toLowerCase().includes(q))
    )).map((sp) => {
      const ev = evaluatePlantWatering({
        speciesId: sp.id,
        location: sp.defaultLocation,
        potMaterial: sp.defaultPot,
        potSize: sp.defaultSize,
        soilType: sp.defaultSoil,
        lastWateredDate: today
      }, c);
      return Object.assign({}, sp, {
        illustration: getPlantIllustrationUri(sp.id),
        recommendedInterval: ev.recommendedInterval
      });
    });

    this.setData({
      climate: c,
      seasonObj,
      weatherLabel: weatherObj.label,
      speciesList: filtered
    });
  },

  onSearchInput(e) {
    this.setData({ searchQuery: e.detail.value || '' }, () => this.refreshView());
  },

  selectCategory(e) {
    this.setData({ activeCategory: e.currentTarget.dataset.cat }, () => this.refreshView());
  },

  openSpeciesSheet(e) {
    const id = e.currentTarget.dataset.id;
    const sp = getSpeciesById(id);
    const ev = evaluatePlantWatering({
      speciesId: sp.id,
      location: sp.defaultLocation,
      potMaterial: sp.defaultPot,
      potSize: sp.defaultSize,
      soilType: sp.defaultSoil,
      lastWateredDate: formatDateISO(new Date())
    }, this.data.climate);

    this.setData({
      activeSpecies: Object.assign({}, sp, {
        illustration: getPlantIllustrationUri(sp.id),
        recommendedInterval: ev.recommendedInterval,
        fertilize: ev.fertilize,
        mist: ev.mist
      })
    });
  },

  closeSpeciesSheet() {
    this.setData({ activeSpecies: null });
  },

  noop() {},

  adoptSpecies(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ activeSpecies: null });
    wx.navigateTo({
      url: `/pages/plant-form/plant-form?speciesId=${encodeURIComponent(id)}`
    });
  },

  onShareAppMessage() {
    return {
      title: '植愈手账 · 30种常见家庭绿植手绘养护小抄',
      path: '/pages/guide/guide'
    };
  },

  onShareTimeline() {
    return {
      title: '植愈手账 · 30种常见家庭绿植手绘养护小抄'
    };
  }
});
