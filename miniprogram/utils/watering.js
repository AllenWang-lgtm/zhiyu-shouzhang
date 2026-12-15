// miniprogram/utils/watering.js
// 土壤水分积分算法 v3 + 智能施肥/喷雾提醒引擎

const {
  SEASONS,
  WEATHERS,
  LIGHT_LOCATIONS,
  POT_MATERIALS,
  POT_SIZES,
  SOIL_TYPES,
  CITIES,
  POT_FERTILIZE_AMOUNTS,
  getSpeciesById,
  getSpeciesCareGuide
} = require('./data');

function round2(n) {
  return Math.round(n * 100) / 100;
}

function detectSeason(d = new Date()) {
  const m = d.getMonth() + 1;
  return m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
}

function haversineKm(a1, o1, a2, o2) {
  const r = (x) => (x * Math.PI) / 180;
  const dA = r(a2 - a1);
  const dO = r(o2 - o1);
  const h = Math.sin(dA / 2) ** 2 + Math.cos(r(a1)) * Math.cos(r(a2)) * Math.sin(dO / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function findNearestCity(lat, lon) {
  let best = CITIES[0];
  let bestDist = Infinity;
  for (let i = 0; i < CITIES.length; i++) {
    const c = CITIES[i];
    const d = haversineKm(lat, lon, c.lat, c.lon);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return { city: best, distanceKm: Math.round(bestDist) };
}

function parseLocalDate(s) {
  if (!s) {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  const p = String(s).slice(0, 10).split('-').map(Number);
  if (p.length === 3 && !p.some(Number.isNaN)) {
    return new Date(p[0], p[1] - 1, p[2]);
  }
  const d = new Date(s);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function daysBetween(fromStr, toDate = new Date()) {
  const t = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());
  return Math.floor((t - parseLocalDate(fromStr)) / 86400000);
}

function formatDateISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDaysISO(dateStr, days) {
  const b = parseLocalDate(dateStr);
  b.setDate(b.getDate() + days);
  return formatDateISO(b);
}

function formatShortCNDate(s) {
  const d = parseLocalDate(s);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatNowTime(d = new Date()) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function tempTag(t) {
  if (t <= 4) return '严寒 · 严防冻伤';
  if (t <= 11) return '偏冷 · 控水慢养';
  if (t <= 17) return '凉爽微寒';
  if (t <= 25) return '温润适宜';
  if (t <= 31) return '偏热 · 蒸发加快';
  return '酷暑 · 注意遮阴';
}

function urgRank(u) {
  const map = { overdue: 0, today: 1, soon: 2, ok: 3 };
  return map[u] !== undefined ? map[u] : 4;
}

function calcTemperatureFactor(tempC, dp = 'tropical', mp = 'balanced') {
  const t = Math.max(-2, Math.min(40, Number(tempC)));
  if (dp === 'succulent') {
    if (t >= 33) return { factor: round2(1.28 + ((t - 33) / 7) * 0.37), note: '高温半休眠 · 需控水防黑腐' };
    if (t >= 22) return { factor: round2(1 - ((t - 22) / 11) * 0.22), note: t >= 28 ? '偏热 · 通风控水' : '温和生长期' };
    if (t >= 10) return { factor: round2(1 + ((22 - t) / 12) * 0.58), note: t <= 14 ? '微凉 · 蒸发放缓' : '凉爽适生' };
    return { factor: round2(1.58 + ((10 - t) / 12) * 1.15), note: '低温休眠 · 严格控水防冻根' };
  }
  if (t >= 22) {
    const sl = mp === 'thirsty' ? 0.58 : dp === 'temperate' ? 0.54 : 0.48;
    return {
      factor: round2(Math.max(0.4, 1 - ((t - 22) / 18) * sl)),
      note: t >= 32 ? '酷暑强蒸腾 · 间隔大幅缩短' : t >= 27 ? '偏热 · 蒸发加快' : '舒适生长温区'
    };
  }
  if (t >= 12) {
    return {
      factor: round2(1 + ((22 - t) / 10) * (mp === 'drought' ? 0.56 : 0.48)),
      note: t <= 15 ? '偏凉 · 需水减缓' : '温和舒爽'
    };
  }
  return {
    factor: round2(1.48 + ((12 - t) / 14) * (mp === 'drought' ? 1.3 : 1.17)),
    note: t <= 6 ? '严寒休眠 · 宁干勿湿' : '低温慢长 · 拉长间隔'
  };
}

function evaluatePlantWatering(plant, climate, now = new Date(), climateHistory = null, logs = null) {
  const species = getSpeciesById(plant.speciesId);
  const speciesDisplayName = plant.speciesId === 'custom' && plant.customSpeciesName
    ? plant.customSpeciesName
    : species.name;
  const baseDays = Math.max(1, Math.min(45, Number(plant.customBaseDays || species.baseIntervalDays || 7)));
  const isCustomBase = Boolean(plant.customBaseDays && Number(plant.customBaseDays) !== species.baseIntervalDays);
  const dp = species.dormancyProfile || 'tropical';
  const mp = species.moistureProfile || 'balanced';
  const tempInfo = calcTemperatureFactor(climate.temperature, dp, mp);
  const weatherObj = WEATHERS.find((w) => w.id === climate.weather) || WEATHERS[0];
  const seasonObj = SEASONS.find((s) => s.id === climate.season) || SEASONS[0];
  const lightObj = LIGHT_LOCATIONS.find((l) => l.id === plant.location) || LIGHT_LOCATIONS[1];
  const potObj = POT_MATERIALS.find((p) => p.id === plant.potMaterial) || POT_MATERIALS[1];
  const sizeObj = POT_SIZES.find((sz) => sz.id === (plant.potSize || 'medium')) || POT_SIZES[1];
  const soilObj = SOIL_TYPES.find((so) => so.id === (plant.soilType || species.defaultSoil || 'universal')) || SOIL_TYPES[0];

  const staticFactor = baseDays * lightObj.factor * potObj.factor * sizeObj.factor * soilObj.factor;
  const calcDayRaw = (dayCli) => {
    const tInf = calcTemperatureFactor(dayCli.temperature, dp, mp);
    const wObj = WEATHERS.find((w) => w.id === dayCli.weather) || WEATHERS[0];
    const sObj = SEASONS.find((s) => s.id === (dayCli.season || climate.season)) || seasonObj;
    let sFac = sObj.factor;
    if (dp === 'succulent' && sObj.id === 'summer') sFac = 1.12;
    let wFac = wObj.factor;
    if (mp === 'drought' && wObj.id === 'rainy') wFac = 1.42;
    return Math.max(1, Math.min(45, staticFactor * tInf.factor * wFac * sFac));
  };

  let sf = seasonObj.factor;
  if (dp === 'succulent' && climate.season === 'summer') sf = 1.12;
  let wf = weatherObj.factor;
  if (mp === 'drought' && climate.weather === 'rainy') wf = 1.42;

  const todayRaw = Math.max(1, Math.min(45, staticFactor * tempInfo.factor * wf * sf));
  const recommendedInterval = Math.max(1, Math.min(45, Math.round(todayRaw)));
  const daysSinceWatered = Math.max(0, daysBetween(plant.lastWateredDate, now));

  // v3 逐日土壤水分积分模型：按浇水后每一天的真实历史气候累计蒸发消耗，再按今日速率推算剩余天数
  let consumed = 0;
  let dryOutElapsed = null;
  let usedHistoryDays = 0;
  const dayLogs = [];
  const histMap = (climateHistory && typeof climateHistory === 'object') ? climateHistory : null;
  const simDays = Math.min(daysSinceWatered, 60);
  for (let i = 0; i < simDays; i++) {
    const dateISO = addDaysISO(plant.lastWateredDate, i);
    const hist = histMap && histMap[dateISO];
    const dayCli = hist
      ? {
          temperature: hist.temperature,
          weather: hist.weather,
          season: hist.season || detectSeason(parseLocalDate(dateISO))
        }
      : climate;
    const dayRaw = hist ? calcDayRaw(dayCli) : todayRaw;
    const dayLoss = 1 / Math.max(1, dayRaw);
    consumed += dayLoss;
    if (dryOutElapsed === null && consumed >= 0.999) {
      dryOutElapsed = i + 1;
    }
    if (hist) usedHistoryDays += 1;
    const dayWeatherObj = WEATHERS.find((w) => w.id === dayCli.weather) || WEATHERS[0];
    dayLogs.push({
      date: dateISO,
      dateLabel: formatShortCNDate(dateISO),
      temperature: dayCli.temperature,
      weatherLabel: dayWeatherObj.label,
      lossPercent: Math.max(1, Math.round(dayLoss * 100)),
      usedHistory: Boolean(hist)
    });
  }

  const remaining = Math.max(0, Math.min(1, 1 - consumed));
  const moisturePercent = Math.round(remaining * 100);
  const consumedPercent = Math.min(100, Math.round(consumed * 100));
  let daysUntilNext;
  if (daysSinceWatered === 0) {
    daysUntilNext = recommendedInterval;
  } else if (dryOutElapsed !== null) {
    daysUntilNext = -(daysSinceWatered - dryOutElapsed) || 0;
  } else {
    daysUntilNext = Math.max(0, Math.round(remaining * todayRaw));
  }
  const nextWaterDate = addDaysISO(formatDateISO(now), daysUntilNext);
  const moistureBudget = {
    usedHistoryDays,
    daysSinceWatered,
    consumedPercent,
    remainingPercent: moisturePercent,
    todayLossPercent: Math.max(1, Math.round((1 / Math.max(1, todayRaw)) * 100)),
    recentDays: dayLogs.slice(-7),
    hasHistory: usedHistoryDays > 0
  };

  const aiProfile = plant.aiCareProfile || null;
  const effectivePrinciple = (aiProfile && aiProfile.wateringPrinciple) || species.wateringPrinciple;

  let urgency = 'ok';
  let statusText = `还剩 ${daysUntilNext} 天`;
  let actionHint = '状态舒展，静静欣赏就好';
  if (daysUntilNext < 0) {
    urgency = 'overdue';
    statusText = `已超期 ${Math.abs(daysUntilNext)} 天`;
    actionHint = `累计蒸发已达 100%，表土大概率已干透，建议尽快检查并${effectivePrinciple}`;
  } else if (daysUntilNext === 0) {
    urgency = 'today';
    statusText = '今日待看';
    actionHint = `估算余水已见底，摸摸盆土若已干爽就可以浇水啦（${effectivePrinciple}）`;
  } else if (daysUntilNext === 1) {
    urgency = 'soon';
    statusText = '明天该浇';
    actionHint = `估算余水约 ${moisturePercent}%，明天记得来看看它`;
  }

  const coldTolerance = plant.coldTolerance !== undefined && plant.coldTolerance !== null
    ? plant.coldTolerance
    : (species.coldTolerance !== undefined ? species.coldTolerance : 8);
  const heatAlertTemp = (aiProfile && aiProfile.heatAlertTemp !== undefined && aiProfile.heatAlertTemp !== null)
    ? aiProfile.heatAlertTemp
    : (species.heatAlertTemp !== undefined ? species.heatAlertTemp : 34);

  const barColor = urgency === 'overdue'
    ? '#C95B4E'
    : urgency === 'today'
      ? '#D47A53'
      : urgency === 'soon'
        ? '#D4A14B'
        : '#5B8A5E';

  const factors = [
    {
      label: isCustomBase ? '个人微调基准' : '品种春秋基准',
      detail: `${speciesDisplayName} (${baseDays}天)`,
      value: `${baseDays}天`,
      factor: baseDays,
      isBase: true,
      valClass: ''
    },
    {
      label: `气温 ${climate.temperature}°C`,
      detail: tempInfo.note,
      value: `×${tempInfo.factor.toFixed(2)}`,
      factor: tempInfo.factor,
      valClass: tempInfo.factor < 0.96 ? 'faster' : tempInfo.factor > 1.04 ? 'slower' : ''
    },
    {
      label: `天气 · ${weatherObj.label}`,
      detail: weatherObj.desc,
      value: `×${wf.toFixed(2)}`,
      factor: wf,
      valClass: wf < 0.96 ? 'faster' : wf > 1.04 ? 'slower' : ''
    },
    {
      label: `${seasonObj.label}季物候`,
      detail: seasonObj.fullLabel,
      value: `×${sf.toFixed(2)}`,
      factor: sf,
      valClass: sf < 0.96 ? 'faster' : sf > 1.04 ? 'slower' : ''
    },
    {
      label: lightObj.label,
      detail: lightObj.desc,
      value: `×${lightObj.factor.toFixed(2)}`,
      factor: lightObj.factor,
      valClass: lightObj.factor < 0.96 ? 'faster' : lightObj.factor > 1.04 ? 'slower' : ''
    },
    {
      label: potObj.label,
      detail: potObj.desc,
      value: `×${potObj.factor.toFixed(2)}`,
      factor: potObj.factor,
      valClass: potObj.factor < 0.96 ? 'faster' : potObj.factor > 1.04 ? 'slower' : ''
    },
    {
      label: soilObj.label,
      detail: soilObj.desc,
      value: `×${soilObj.factor.toFixed(2)}`,
      factor: soilObj.factor,
      valClass: soilObj.factor < 0.96 ? 'faster' : soilObj.factor > 1.04 ? 'slower' : ''
    },
    {
      label: sizeObj.label,
      detail: '大盆保水久，小盆干得快',
      value: `×${sizeObj.factor.toFixed(2)}`,
      factor: sizeObj.factor,
      valClass: sizeObj.factor < 0.96 ? 'faster' : sizeObj.factor > 1.04 ? 'slower' : ''
    }
  ];

  const care = evaluatePlantCare(plant, climate, logs, now, coldTolerance, heatAlertTemp);

  return {
    species,
    speciesDisplayName,
    soilObj,
    lightObj,
    potObj,
    sizeObj,
    baseDays,
    isCustomBase,
    recommendedInterval,
    daysSinceWatered,
    daysUntilNext,
    nextWaterDate,
    nextWaterLabel: formatShortCNDate(nextWaterDate),
    lastWateredLabel: daysSinceWatered === 0 ? '今天刚浇过' : daysSinceWatered === 1 ? '昨天浇过' : `${daysSinceWatered}天前浇过`,
    moisturePercent,
    barWidth: Math.max(8, moisturePercent),
    barColor,
    urgency,
    isUrgent: urgency === 'overdue' || urgency === 'today',
    statusText,
    actionHint,
    isColdRisk: climate.temperature <= coldTolerance,
    isHeatRisk: climate.temperature >= heatAlertTemp,
    coldTolerance,
    heatAlertTemp,
    effectivePrinciple,
    moistureBudget,
    fertilize: care.fertilize,
    mist: care.mist,
    factors
  };
}

function findLatestActionDate(plant, logs, action, directField) {
  let latest = plant[directField] || '';
  if (Array.isArray(logs) && plant.id) {
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (l.plantId === plant.id && l.action === action && l.date) {
        if (!latest || l.date > latest) latest = l.date;
      }
    }
  }
  return latest;
}

function evaluatePlantCare(plant, climate, logs, now = new Date(), coldTolerance = 8, heatAlertTemp = 34) {
  const guide = getSpeciesCareGuide(plant.speciesId);
  const ai = plant.aiCareProfile || null;
  const t = Number(climate.temperature);
  const humidity = climate.humidity !== undefined && climate.humidity !== null ? Number(climate.humidity) : 55;
  const potSizeKey = plant.potSize || 'medium';
  const potAmount = POT_FERTILIZE_AMOUNTS[potSizeKey] || POT_FERTILIZE_AMOUNTS.medium;

  // 1. 施肥评估（含肥种、兑水比例、按盆径用量、休眠停肥保护）
  const fertType = (ai && ai.fertilizeType) || guide.fertType;
  const fertDosage = (ai && ai.fertilizeDosage) || guide.fertDosage;
  const fertNote = (ai && ai.fertilizeNote) || guide.fertNote;
  const defaultFertDays = (ai && Number(ai.fertilizeIntervalDays) > 0) ? Math.round(Number(ai.fertilizeIntervalDays)) : guide.fertInterval;
  const fertInterval = (plant.fertilizeIntervalDays !== undefined && plant.fertilizeIntervalDays !== null)
    ? Math.max(0, Math.min(90, Number(plant.fertilizeIntervalDays)))
    : defaultFertDays;
  const lastFertDate = findLatestActionDate(plant, logs, 'fertilize', 'lastFertilizedDate');
  const lastFertDays = lastFertDate ? Math.max(0, daysBetween(lastFertDate, now)) : null;
  const lastFertLabel = lastFertDays === null ? '尚未记录' : lastFertDays === 0 ? '今天施过肥' : lastFertDays === 1 ? '昨天施过肥' : `${lastFertDays}天前施过肥`;

  const coldCutoff = Math.max(8, coldTolerance + 2);
  const heatCutoff = Math.min(34, heatAlertTemp);
  let fertStatus = 'ok';
  let fertStatusText = '';
  let fertHint = '';
  let fertDaysUntil = null;
  let nextFertLabel = '';

  if (fertInterval <= 0) {
    fertStatus = 'off';
    fertStatusText = '已关闭提醒';
    fertHint = '你在档案中关闭了该盆的施肥提醒。';
  } else if (t <= coldCutoff) {
    fertStatus = 'paused_cold';
    fertStatusText = '低温休眠 · 暂停施肥';
    fertHint = `当前 ${t}°C 偏冷，根系吸收慢极易烧根，待回暖至 ${coldCutoff + 1}°C 以上再恢复施肥。`;
  } else if (t >= heatCutoff) {
    fertStatus = 'paused_heat';
    fertStatusText = '高温休眠 · 暂停施肥';
    fertHint = `当前 ${t}°C 酷暑，请暂停施肥防烧根。`;
  } else if (!lastFertDate) {
    fertStatus = 'unrecorded';
    fertStatusText = `建议每 ${fertInterval} 天`;
    fertHint = `生长期可每 ${fertInterval} 天薄施一次，点上方「施薄肥」后自动开启倒计时。`;
  } else {
    fertDaysUntil = fertInterval - lastFertDays;
    nextFertLabel = formatShortCNDate(addDaysISO(lastFertDate, fertInterval));
    if (fertDaysUntil < 0) {
      fertStatus = 'due';
      fertStatusText = `已到施肥期（超 ${Math.abs(fertDaysUntil)} 天）`;
      fertHint = `距上次已 ${lastFertDays} 天，可在盆土微润时按下方用量薄施一次。`;
    } else if (fertDaysUntil === 0) {
      fertStatus = 'due';
      fertStatusText = '今日可施肥';
      fertHint = '今天刚好到施肥周期，避开正午在盆土微润时灌根即可。';
    } else if (fertDaysUntil <= 2) {
      fertStatus = 'soon';
      fertStatusText = `${fertDaysUntil} 天后施肥`;
      fertHint = `预计 ${nextFertLabel} 补一次薄肥。`;
    } else {
      fertStatus = 'ok';
      fertStatusText = `还剩 ${fertDaysUntil} 天`;
      fertHint = `下次建议 ${nextFertLabel} 施肥，期间清淡养护即可。`;
    }
  }

  // 2. 喷雾保湿评估（含忌喷品种过滤 + 湿度/阴雨自适应）
  const defaultMistDays = (ai && ai.mistEnabled === false)
    ? 0
    : (ai && Number(ai.mistIntervalDays) > 0)
      ? Math.round(Number(ai.mistIntervalDays))
      : (guide.mistEnabled ? guide.mistInterval : 0);
  const mistBaseInterval = (plant.mistIntervalDays !== undefined && plant.mistIntervalDays !== null)
    ? Math.max(0, Math.min(30, Number(plant.mistIntervalDays)))
    : defaultMistDays;
  const mistTip = (ai && ai.mistTip) || guide.mistTip;
  const lastMistDate = findLatestActionDate(plant, logs, 'mist', 'lastMistedDate');
  const lastMistDays = lastMistDate ? Math.max(0, daysBetween(lastMistDate, now)) : null;
  const lastMistLabel = lastMistDays === null ? '尚未记录' : lastMistDays === 0 ? '今天喷过雾' : lastMistDays === 1 ? '昨天喷过雾' : `${lastMistDays}天前喷过雾`;

  const isDryAir = climate.weather === 'dry' || humidity <= 45;
  const effectiveMistInterval = mistBaseInterval > 0
    ? (isDryAir ? Math.max(1, Math.round(mistBaseInterval * 0.65)) : mistBaseInterval)
    : 0;

  let mistStatus = 'ok';
  let mistStatusText = '';
  let mistHint = '';
  let mistDaysUntil = null;
  let nextMistLabel = '';

  if (mistBaseInterval <= 0) {
    const isSpeciesAvoid = defaultMistDays <= 0;
    mistStatus = isSpeciesAvoid ? 'avoid' : 'off';
    mistStatusText = isSpeciesAvoid ? '忌喷叶面' : '已关闭提醒';
    mistHint = isSpeciesAvoid ? mistTip : '你在档案中关闭了该盆的喷雾提醒。';
  } else if (t <= 6) {
    mistStatus = 'paused_cold';
    mistStatusText = '严寒暂停喷雾';
    mistHint = `气温仅 ${t}°C，叶面沾水极易冻伤，暂不喷雾。`;
  } else if (climate.weather === 'rainy' || humidity >= 75) {
    mistStatus = 'paused_humid';
    mistStatusText = '空气湿润 · 免喷';
    mistHint = `当前湿度 ${humidity}%${climate.weather === 'rainy' ? '（阴雨）' : ''}，空气已足够湿润，暂停喷雾防霉斑。`;
  } else if (!lastMistDate) {
    if (isDryAir) {
      mistStatus = 'due';
      mistStatusText = '空气偏干 · 可喷雾';
      mistHint = `当前湿度偏低（${humidity}%），建议每 ${effectiveMistInterval} 天喷细雾增湿。`;
    } else {
      mistStatus = 'unrecorded';
      mistStatusText = `建议每 ${effectiveMistInterval} 天`;
      mistHint = `干燥时可每 ${effectiveMistInterval} 天喷一次细雾，点上方「喷雾」后开启倒计时。`;
    }
  } else {
    mistDaysUntil = effectiveMistInterval - lastMistDays;
    nextMistLabel = formatShortCNDate(addDaysISO(lastMistDate, effectiveMistInterval));
    if (mistDaysUntil <= 0) {
      mistStatus = 'due';
      mistStatusText = isDryAir ? '空气偏干 · 今日可喷雾' : '今日可喷雾';
      mistHint = `距上次喷雾已 ${lastMistDays} 天，${mistTip}`;
    } else if (mistDaysUntil === 1) {
      mistStatus = 'soon';
      mistStatusText = '明天可喷雾';
      mistHint = `明天记得给叶片轻喷细雾增湿。`;
    } else {
      mistStatus = 'ok';
      mistStatusText = `还剩 ${mistDaysUntil} 天`;
      mistHint = `下次建议 ${nextMistLabel} 喷雾。`;
    }
  }

  return {
    fertilize: {
      status: fertStatus,
      isDue: fertStatus === 'due',
      statusText: fertStatusText,
      hint: fertHint,
      intervalDays: fertInterval,
      defaultIntervalDays: defaultFertDays,
      lastDate: lastFertDate,
      lastLabel: lastFertLabel,
      nextLabel: nextFertLabel,
      daysUntil: fertDaysUntil,
      type: fertType,
      dosage: fertDosage,
      potAmount,
      note: fertNote
    },
    mist: {
      status: mistStatus,
      isDue: mistStatus === 'due',
      statusText: mistStatusText,
      hint: mistHint,
      intervalDays: effectiveMistInterval,
      baseIntervalDays: mistBaseInterval,
      defaultIntervalDays: defaultMistDays,
      lastDate: lastMistDate,
      lastLabel: lastMistLabel,
      nextLabel: nextMistLabel,
      daysUntil: mistDaysUntil,
      tip: mistTip
    }
  };
}

function analyzeWateringHistory(plant, logs, curEv) {
  const uniqueMap = {};
  (logs || []).forEach((l) => {
    if (l.plantId === plant.id && l.action === 'water' && l.date) {
      uniqueMap[l.date] = true;
    }
  });
  const dates = Object.keys(uniqueMap).sort();
  if (dates.length < 3) return null;

  const rec = dates.slice(-5);
  const gaps = [];
  for (let i = 1; i < rec.length; i++) {
    const g = daysBetween(rec[i - 1], parseLocalDate(rec[i]));
    if (g >= 1 && g <= 45) gaps.push(g);
  }
  if (gaps.length < 2) return null;

  const avg = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
  const diff = avg - curEv.recommendedInterval;
  if (Math.abs(diff) < 2) return null;

  const sug = Math.max(1, Math.min(40, Math.round(curEv.baseDays * (avg / Math.max(1, curEv.recommendedInterval)))));
  if (sug === curEv.baseDays) return null;

  return {
    avgActualDays: avg,
    diff,
    suggestedBaseDays: sug,
    message: diff > 0
      ? `你最近 ${gaps.length + 1} 次实际平均每 ${avg} 天浇一次，比系统建议略晚 ${diff} 天；可微调基准为 ${sug} 天。`
      : `你最近 ${gaps.length + 1} 次实际平均每 ${avg} 天浇一次，比系统建议更勤 ${Math.abs(diff)} 天；可微调基准为 ${sug} 天。`
  };
}

function getPlantColdTolerance(p) {
  if (p.coldTolerance !== undefined && p.coldTolerance !== null) return Number(p.coldTolerance);
  const sp = getSpeciesById(p.speciesId);
  return sp.coldTolerance !== undefined ? Number(sp.coldTolerance) : 8;
}

function getPlantHeatAlertTemp(p) {
  const ai = p.aiCareProfile || null;
  if (ai && ai.heatAlertTemp !== undefined && ai.heatAlertTemp !== null) return Number(ai.heatAlertTemp);
  const sp = getSpeciesById(p.speciesId);
  return sp.heatAlertTemp !== undefined ? Number(sp.heatAlertTemp) : 34;
}

function getFutureForecastDays(climate, now = new Date()) {
  const todayISO = formatDateISO(now);
  const raw = Array.isArray(climate && climate.forecast) ? climate.forecast : [];
  return raw
    .filter((d) => d && d.date && d.date > todayISO && !Number.isNaN(Number(d.minTemp)) && !Number.isNaN(Number(d.maxTemp)))
    .slice(0, 3)
    .map((d) => {
      const diff = daysBetween(todayISO, parseLocalDate(d.date));
      const parts = String(d.date).split('-');
      const dateLabel = diff === 1 ? '明天' : diff === 2 ? '后天' : diff === 3 ? '大后天' : `${Number(parts[1])}/${Number(parts[2])}`;
      return Object.assign({}, d, {
        dateLabel,
        minTemp: Math.round(Number(d.minTemp)),
        maxTemp: Math.round(Number(d.maxTemp))
      });
    });
}

function annotateForecastDays(plants, climate, now = new Date()) {
  const days = getFutureForecastDays(climate, now);
  return days.map((d) => {
    const coldHit = (plants || []).some((p) => d.minTemp <= getPlantColdTolerance(p));
    const heatHit = (plants || []).some((p) => d.maxTemp >= getPlantHeatAlertTemp(p) || (d.maxTemp >= 33 && p.location === 'south_balcony'));
    return Object.assign({}, d, {
      isColdAlert: coldHit,
      isHeatAlert: heatHit,
      riskTag: coldHit ? '防冻' : heatHit ? '防晒' : ''
    });
  });
}

function buildClimateAlerts(plants, climate, now = new Date()) {
  const alerts = [];
  const t = Number(climate.temperature);
  const list = Array.isArray(plants) ? plants : [];

  const cold = list.filter((p) => t <= getPlantColdTolerance(p));
  if (cold.length) {
    alerts.push({
      type: 'cold',
      icon: '❄️',
      title: t <= 4 ? '严寒防冻提醒' : '低温防冻提醒',
      message: `当前 ${t}°C 已低于「${cold.slice(0, 3).map((p) => p.nickname).join('、')}」${cold.length > 3 ? ` 等 ${cold.length} 盆` : ''}耐寒线，请及时移入温暖室内并减少浇水。`
    });
  } else if (t <= 10) {
    alerts.push({
      type: 'cold',
      icon: '❄️',
      title: '微寒控水提醒',
      message: `当前仅 ${t}°C，多数植物慢长，建议晴朗中午用温水沿盆边少量给水。`
    });
  }

  const heat = list.filter((p) => t >= getPlantHeatAlertTemp(p) || (t >= 32 && p.location === 'south_balcony'));
  if (heat.length) {
    alerts.push({
      type: 'heat',
      icon: '🔥',
      title: '酷暑遮阴提醒',
      message: `当前 ${t}°C 偏高，「${heat.slice(0, 3).map((p) => p.nickname).join('、')}」${heat.length > 3 ? ` 等 ${heat.length} 盆` : ''}请注意正午遮阴与通风，切勿烈日下浇水。`
    });
  } else if (t >= 33) {
    alerts.push({
      type: 'heat',
      icon: '🔥',
      title: '高温养护提醒',
      message: `气温达 ${t}°C，建议清晨或傍晚浇透，多肉注意通风控水。`
    });
  }

  // 未来 3 天寒潮 / 高温暴晒提前预警
  const futureDays = getFutureForecastDays(climate, now);
  if (futureDays.length) {
    let coldestDay = futureDays[0];
    let hottestDay = futureDays[0];
    futureDays.forEach((d) => {
      if (d.minTemp < coldestDay.minTemp) coldestDay = d;
      if (d.maxTemp > hottestDay.maxTemp) hottestDay = d;
    });

    const firstColdDay = futureDays.find((d) => list.some((p) => d.minTemp <= getPlantColdTolerance(p)));
    const coldAhead = firstColdDay ? list.filter((p) => coldestDay.minTemp <= getPlantColdTolerance(p)) : [];
    if (coldAhead.length && (!cold.length || coldestDay.minTemp <= t - 3 || coldAhead.length > cold.length)) {
      const names = coldAhead.slice(0, 3).map((p) => p.nickname).join('、');
      const extra = coldAhead.length > 3 ? ` 等 ${coldAhead.length} 盆` : '';
      const spanHint = coldestDay.date !== firstColdDay.date && coldestDay.minTemp < firstColdDay.minTemp
        ? `（${coldestDay.dateLabel}将进一步降至 ${coldestDay.minTemp}°C）`
        : '';
      alerts.push({
        type: 'forecast_cold',
        badge: '未来3天提前预警',
        icon: '🥶',
        title: `寒潮提前预警 · ${firstColdDay.dateLabel}最低 ${firstColdDay.minTemp}°C`,
        message: `${firstColdDay.dateLabel}夜间降温${spanHint}将低于「${names}」${extra}耐寒线，请提前搬入温暖室内并暂停浇水施肥。`
      });
    } else if (!cold.length && t - coldestDay.minTemp >= 9 && coldestDay.minTemp <= 12) {
      alerts.push({
        type: 'forecast_cold',
        badge: '未来3天提前预警',
        icon: '🌬️',
        title: `大幅降温预警 · ${coldestDay.dateLabel}最低 ${coldestDay.minTemp}°C`,
        message: `未来3天温差波动较大（较当前低 ${t - coldestDay.minTemp}°C），建议提前避风并适度控水。`
      });
    }

    const firstHeatDay = futureDays.find((d) => list.some((p) => d.maxTemp >= getPlantHeatAlertTemp(p) || (d.maxTemp >= 33 && p.location === 'south_balcony')));
    const heatAhead = firstHeatDay ? list.filter((p) => hottestDay.maxTemp >= getPlantHeatAlertTemp(p) || (hottestDay.maxTemp >= 33 && p.location === 'south_balcony')) : [];
    if (heatAhead.length && (!heat.length || hottestDay.maxTemp >= t + 3 || heatAhead.length > heat.length)) {
      const names = heatAhead.slice(0, 3).map((p) => p.nickname).join('、');
      const extra = heatAhead.length > 3 ? ` 等 ${heatAhead.length} 盆` : '';
      const spanHint = hottestDay.date !== firstHeatDay.date && hottestDay.maxTemp > firstHeatDay.maxTemp
        ? `（${hottestDay.dateLabel}最高达 ${hottestDay.maxTemp}°C）`
        : '';
      alerts.push({
        type: 'forecast_heat',
        badge: '未来3天提前预警',
        icon: '☀️',
        title: `暴晒高温预警 · ${firstHeatDay.dateLabel}最高 ${firstHeatDay.maxTemp}°C`,
        message: `${firstHeatDay.dateLabel}气温攀升${spanHint}将触及「${names}」${extra}高温警戒线，记得提前拉遮阳网、清晨补水并通风。`
      });
    }
  }

  if (climate.weather === 'rainy' && !alerts.length) {
    alerts.push({
      type: 'rain',
      icon: '🌧️',
      title: '阴雨潮湿提示',
      message: '近期空气湿度高、盆土干得慢，系统已自动为你拉长所有植物的建议间隔。'
    });
  }

  return alerts;
}

function createInitialState(now = new Date()) {
  const today = formatDateISO(now);
  const season = detectSeason(now);
  const tempBySeason = { spring: 21, summer: 29, autumn: 20, winter: 12 };
  const initialTemp = tempBySeason[season] !== undefined ? tempBySeason[season] : 21;
  const climate = {
    cityId: 'shanghai',
    cityName: '上海',
    cityLat: 31.2304,
    cityLon: 121.4737,
    temperature: initialTemp,
    weather: season === 'winter' ? 'cloudy' : 'sunny',
    season,
    humidity: 55,
    forecast: [],
    syncSource: 'manual',
    lastSyncedAt: null
  };

  const blueprints = [
    {
      id: 'plant_monstera_1',
      speciesId: 'monstera',
      nickname: '小龟',
      location: 'bright_window',
      potMaterial: 'terracotta',
      potSize: 'large',
      soilType: 'universal',
      targetOffset: 2,
      note: '客厅落地窗旁，上周刚抽出了一片带开背的新卷叶。',
      wNote: '表土下三厘米都干透了，痛痛快快浇到盆底渗水。'
    },
    {
      id: 'plant_pothos_2',
      speciesId: 'pothos',
      nickname: '垂瀑绿萝',
      location: 'indoor_shade',
      potMaterial: 'ceramic',
      potSize: 'medium',
      soilType: 'universal',
      targetOffset: 0,
      note: '放在书架顶层，藤蔓已经垂下来快半米长啦。',
      wNote: '浇透水并给垂下来的叶片轻轻喷了水雾。'
    },
    {
      id: 'plant_rose_3',
      speciesId: 'rose',
      nickname: '蜜桃雪山',
      location: 'south_balcony',
      potMaterial: 'terracotta',
      potSize: 'medium',
      soilType: 'universal',
      targetOffset: -1,
      note: '南阳台C位，枝头冒了 4 个粉扑扑的小花苞。',
      wNote: '清晨浇透水，顺手掐掉了两片底部老叶。'
    },
    {
      id: 'plant_succulent_4',
      speciesId: 'succulent',
      nickname: '糯米莲',
      location: 'south_balcony',
      potMaterial: 'terracotta',
      potSize: 'small',
      soilType: 'gritty',
      targetOffset: -5,
      note: '叶尖晒出了一点温柔的蜜桃红边，高颗粒土控养中。',
      wNote: '底层叶片捏起来软软的，傍晚沿红陶盆边溜了一圈水。'
    },
    {
      id: 'plant_orchid_5',
      speciesId: 'orchid',
      nickname: '翩翩',
      location: 'bright_window',
      potMaterial: 'plastic',
      potSize: 'small',
      soilType: 'moss',
      targetOffset: -4,
      note: '透明盆里根系还泛着青绿色，水苔摸起来微微湿润。',
      wNote: '看到透明盆里气根泛白，沿盆边慢慢浸润了水苔。'
    }
  ];

  const plants = [];
  const logs = [];
  blueprints.forEach((bp, i) => {
    const p = {
      id: bp.id,
      speciesId: bp.speciesId,
      nickname: bp.nickname,
      location: bp.location,
      potMaterial: bp.potMaterial,
      potSize: bp.potSize,
      soilType: bp.soilType,
      customBaseDays: null,
      customSpeciesName: '',
      lastWateredDate: today,
      photoPath: '',
      note: bp.note
    };
    const ev = evaluatePlantWatering(p, climate, now);
    p.lastWateredDate = addDaysISO(today, -Math.max(1, ev.recommendedInterval + bp.targetOffset));
    plants.push(p);
    logs.push({
      id: `log_w_${i}`,
      plantId: bp.id,
      plantName: bp.nickname,
      speciesId: bp.speciesId,
      action: 'water',
      date: p.lastWateredDate,
      time: i % 2 === 0 ? '08:30' : '17:25',
      temperature: initialTemp,
      weather: climate.weather,
      note: bp.wNote
    });
  });

  const rose = plants.find((p) => p.id === 'plant_rose_3');
  if (rose) {
    logs.push({
      id: 'log_r1',
      plantId: rose.id,
      plantName: rose.nickname,
      speciesId: rose.speciesId,
      action: 'water',
      date: addDaysISO(rose.lastWateredDate, -6),
      time: '08:15',
      temperature: initialTemp,
      weather: 'sunny',
      note: '表土微干时浇透了一次水。'
    });
    logs.push({
      id: 'log_r2',
      plantId: rose.id,
      plantName: rose.nickname,
      speciesId: rose.speciesId,
      action: 'water',
      date: addDaysISO(rose.lastWateredDate, -12),
      time: '08:40',
      temperature: initialTemp + 1,
      weather: 'cloudy',
      note: '南阳台风大，顺手检查并浇透。'
    });
  }

  logs.push({
    id: 'log_p',
    plantId: 'plant_monstera_1',
    plantName: '小龟',
    speciesId: 'monstera',
    action: 'prune',
    date: addDaysISO(today, -2),
    time: '15:20',
    temperature: initialTemp,
    weather: 'sunny',
    note: '湿软布擦拭叶片灰尘，发现叶柄里藏着新芽！'
  });
  logs.push({
    id: 'log_f',
    plantId: 'plant_rose_3',
    plantName: '蜜桃雪山',
    speciesId: 'rose',
    action: 'fertilize',
    date: addDaysISO(today, -4),
    time: '09:10',
    temperature: initialTemp + 1,
    weather: 'sunny',
    note: '兑了一小壶 1:1000 磷钾花肥，期待爆花。'
  });

  logs.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const climateHistory = {};
  climateHistory[today] = {
    temperature: initialTemp,
    weather: climate.weather,
    season,
    source: 'manual'
  };
  return { climate, climateHistory, plants, logs };
}

module.exports = {
  round2,
  detectSeason,
  haversineKm,
  findNearestCity,
  parseLocalDate,
  daysBetween,
  formatDateISO,
  addDaysISO,
  formatShortCNDate,
  formatNowTime,
  tempTag,
  urgRank,
  calcTemperatureFactor,
  evaluatePlantWatering,
  evaluatePlantCare,
  analyzeWateringHistory,
  annotateForecastDays,
  buildClimateAlerts,
  createInitialState
};
