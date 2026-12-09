// miniprogram/pages/journal/journal.js
const { CARE_ACTIONS, WEATHERS } = require('../../utils/data');
const { formatDateISO, formatShortCNDate } = require('../../utils/watering');
const storage = require('../../utils/storage');

Page({
  data: {
    weekdays: ['日', '一', '二', '三', '四', '五', '六'],
    calendarYear: new Date().getFullYear(),
    calendarMonth: new Date().getMonth() + 1,
    calendarCells: [],
    selectedDate: '',
    selectedDateLabel: '',
    monthWaterCount: 0,
    totalLogCount: 0,
    uniqueDaysCount: 0,
    displayLogs: [],
    showDiarySheet: false,
    plants: [],
    plantNames: [],
    diaryPlantIndex: 0,
    careActions: CARE_ACTIONS,
    diaryAction: 'water',
    diaryDate: formatDateISO(new Date()),
    diaryNote: ''
  },

  onShow() {
    this.refreshView();
  },

  refreshView(overrideState) {
    const state = overrideState || storage.loadState();
    const y = this.data.calendarYear;
    const m = this.data.calendarMonth;
    const monthPrefix = `${y}-${String(m).padStart(2, '0')}`;
    const todayISO = formatDateISO(new Date());

    const monthLogs = state.logs.filter((l) => l.date && l.date.indexOf(monthPrefix) === 0);
    const monthWaterCount = monthLogs.filter((l) => l.action === 'water').length;
    const daySet = {};
    state.logs.forEach((l) => {
      if (l.date) daySet[l.date] = true;
    });

    const byDate = {};
    monthLogs.forEach((l) => {
      if (!byDate[l.date]) byDate[l.date] = [];
      byDate[l.date].push(l);
    });

    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const daysInMonth = new Date(y, m, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ key: `pad_${i}`, muted: true, dayLabel: '', iso: '', dots: [] });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      const isSelected = iso === this.data.selectedDate;
      const dots = (byDate[iso] || []).slice(0, 3).map((l) => {
        if (isSelected) return '#FFFDF7';
        const act = CARE_ACTIONS.find((a) => a.id === l.action) || CARE_ACTIONS[0];
        return act.color;
      });
      cells.push({
        key: iso,
        muted: false,
        dayLabel: String(d),
        iso,
        isToday: iso === todayISO,
        isSelected,
        dots
      });
    }

    const filteredLogs = this.data.selectedDate
      ? state.logs.filter((l) => l.date === this.data.selectedDate)
      : state.logs;

    const displayLogs = filteredLogs.map((l) => {
      const act = CARE_ACTIONS.find((a) => a.id === l.action) || CARE_ACTIONS[0];
      const wo = WEATHERS.find((w) => w.id === l.weather) || WEATHERS[0];
      return Object.assign({}, l, {
        actionStamp: act.stamp,
        actionLabel: act.label,
        actionColor: act.color,
        weatherLabel: wo.label,
        shortDate: formatShortCNDate(l.date)
      });
    });

    this.setData({
      calendarCells: cells,
      monthWaterCount,
      totalLogCount: state.logs.length,
      uniqueDaysCount: Object.keys(daySet).length,
      selectedDateLabel: this.data.selectedDate ? `${formatShortCNDate(this.data.selectedDate)} 的记录` : '',
      displayLogs,
      plants: state.plants,
      plantNames: state.plants.map((p) => p.nickname)
    });
  },

  shiftMonth(e) {
    const delta = Number(e.currentTarget.dataset.shift);
    const d = new Date(this.data.calendarYear, this.data.calendarMonth - 1 + delta, 1);
    this.setData({
      calendarYear: d.getFullYear(),
      calendarMonth: d.getMonth() + 1
    }, () => this.refreshView());
  },

  selectCalendarDate(e) {
    const iso = e.currentTarget.dataset.iso;
    if (!iso) return;
    const nextDate = this.data.selectedDate === iso ? '' : iso;
    this.setData({ selectedDate: nextDate }, () => this.refreshView());
  },

  clearSelectedDate() {
    this.setData({ selectedDate: '' }, () => this.refreshView());
  },

  openDiarySheet() {
    if (!this.data.plants.length) {
      wx.showToast({ title: '请先去阳台添一盆植物吧', icon: 'none' });
      return;
    }
    this.setData({
      showDiarySheet: true,
      diaryPlantIndex: 0,
      diaryAction: 'water',
      diaryDate: this.data.selectedDate || formatDateISO(new Date()),
      diaryNote: ''
    });
  },

  closeDiarySheet() {
    this.setData({ showDiarySheet: false });
  },

  noop() {},

  onDiaryPlantChange(e) {
    this.setData({ diaryPlantIndex: Number(e.detail.value) });
  },

  selectDiaryAction(e) {
    this.setData({ diaryAction: e.currentTarget.dataset.action });
  },

  onDiaryDateChange(e) {
    this.setData({ diaryDate: e.detail.value });
  },

  onDiaryNoteInput(e) {
    this.setData({ diaryNote: e.detail.value });
  },

  submitDiary() {
    const plant = this.data.plants[this.data.diaryPlantIndex];
    if (!plant) return;
    const res = storage.logCareAction({
      plantId: plant.id,
      action: this.data.diaryAction,
      date: this.data.diaryDate,
      note: this.data.diaryNote
    });
    if (res) {
      this.setData({ showDiarySheet: false });
      this.refreshView(res.state);
      wx.showToast({ title: `已记录「${plant.nickname}」的${res.act.shortLabel}`, icon: 'none' });
    }
  },

  deleteLog(e) {
    const id = e.currentTarget.dataset.id;
    const nextState = storage.deleteLogById(id);
    this.refreshView(nextState);
    wx.showToast({ title: '已删除该条记录', icon: 'none' });
  },

  onShareAppMessage() {
    return {
      title: '植愈手账 · 记录每一盆绿植的养护日记',
      path: '/pages/balcony/balcony'
    };
  },

  onShareTimeline() {
    return {
      title: '植愈手账 · 绿植动态浇水日记'
    };
  }
});
