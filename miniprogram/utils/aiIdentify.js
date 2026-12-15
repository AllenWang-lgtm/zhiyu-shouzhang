// miniprogram/utils/aiIdentify.js
// 微信小程序 AI 拍照识花：
// 1) 若在「整理台」配置了本地 API Key -> 0 元免云开发直连多模态视觉模型（通义千问 VL / 智谱 GLM-4V / DeepSeek 兼容网关 / Google Gemini）
// 2) 若初始化了微信云开发 -> 走安全代理云函数 identifyPlant
// 3) 不仅识别品种名称，还完整输出与「养护小抄」一致的浇水口诀、光照偏好、耐寒/高温线、习性简介与 3 条养护要点

const { PLANT_SPECIES, getSpeciesById, getSpeciesCareGuide } = require('./data');
const storage = require('./storage');

function readFileAsBase64(filePath) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: 'base64',
      success(res) {
        resolve(res.data);
      },
      fail(err) {
        reject(err || new Error('读取图片失败'));
      }
    });
  });
}

function guessMimeType(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function buildVisionPrompt() {
  const spList = PLANT_SPECIES.filter((s) => s.id !== 'custom').map((s) => `${s.id}:${s.name}`).join(', ');
  return `你是温和专业的家庭园艺师。请识别照片中的盆栽植物，并输出完整的家庭养护小抄档案（含施肥种类、稀释用量与喷雾建议）。严格仅返回纯 JSON 对象（不要 markdown 代码块或额外解释）：
{
  "speciesName": "中文植物名",
  "latin": "拉丁学名（不知可留空）",
  "matchedSpeciesId": "从[${spList}]中选最接近的 id，否则填 custom",
  "recommendedBaseDays": 1到30之间的整数（春秋22度基准浇水间隔天数）,
  "coldTolerance": 0到15之间的整数（耐寒温度°C）,
  "heatAlertTemp": 28到40之间的整数（高温警戒温度°C）,
  "suggestedPot": "terracotta/ceramic/plastic/glass 之一",
  "suggestedSoil": "universal/gritty/peat/moss 之一",
  "suggestedLocation": "south_balcony/bright_window/indoor_shade 之一",
  "wateringPrinciple": "8字以内的浇水口诀（如：见干见湿 · 怕闷涝）",
  "lightPreference": "一句话光照偏好（如：明亮散射光，忌正午烈日直晒）",
  "summary": "一句话总结该植物的生长习性与缺水判断信号",
  "fertilizeType": "推荐肥料种类（如：生长期花多多1号，花期改花多多2号/磷酸二氢钾）",
  "fertilizeDosage": "稀释比例与用量（如：1:1000兑水灌根，约1克兑1升水）",
  "fertilizeIntervalDays": 7到45之间的整数（生长期施肥周期天数）,
  "mistEnabled": true或false（多肉/绒毛叶/怕黑斑植物填false）,
  "mistIntervalDays": 0到7之间的整数（干燥季喷雾天数，忌喷雾填0）,
  "mistTip": "一句话喷雾保湿或忌喷雾提示",
  "tips": ["养护要点1（浇水实操）", "养护要点2（光照/温湿度）", "养护要点3（常见避坑提醒）"],
  "healthObservation": "针对当前照片中这盆植物叶片与状态的一句话温和观察"
}`;
}

function parseVisionResult(text) {
  const cleaned = String(text || '').replace(/```json|```/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('模型未返回有效 JSON');
  }
  const raw = JSON.parse(cleaned.slice(start, end + 1));
  const ids = new Set(PLANT_SPECIES.map((s) => s.id));
  const matchedId = ids.has(raw.matchedSpeciesId) ? raw.matchedSpeciesId : 'custom';
  const fallbackSp = getSpeciesById(matchedId);
  const fallbackCg = getSpeciesCareGuide(matchedId);
  const tipsArr = Array.isArray(raw.tips)
    ? raw.tips.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
    : [];
  const mistEnabled = typeof raw.mistEnabled === 'boolean' ? raw.mistEnabled : fallbackCg.mistEnabled;
  const mistIntervalDays = mistEnabled
    ? Math.max(1, Math.min(14, Math.round(Number(raw.mistIntervalDays) || fallbackCg.mistInterval || 2)))
    : 0;

  return {
    speciesName: String(raw.speciesName || fallbackSp.name || '未知绿植').slice(0, 24),
    latin: String(raw.latin || (matchedId !== 'custom' ? fallbackSp.latin : '')).slice(0, 48),
    matchedSpeciesId: matchedId,
    recommendedBaseDays: Math.max(1, Math.min(35, Math.round(Number(raw.recommendedBaseDays) || fallbackSp.baseIntervalDays || 7))),
    coldTolerance: Math.max(0, Math.min(18, Math.round(Number(raw.coldTolerance !== undefined ? raw.coldTolerance : fallbackSp.coldTolerance) || 8))),
    heatAlertTemp: Math.max(26, Math.min(42, Math.round(Number(raw.heatAlertTemp !== undefined ? raw.heatAlertTemp : fallbackSp.heatAlertTemp) || 34))),
    suggestedPot: ['terracotta', 'ceramic', 'plastic', 'glass'].includes(raw.suggestedPot) ? raw.suggestedPot : fallbackSp.defaultPot,
    suggestedSoil: ['universal', 'gritty', 'peat', 'moss'].includes(raw.suggestedSoil) ? raw.suggestedSoil : fallbackSp.defaultSoil,
    suggestedLocation: ['south_balcony', 'bright_window', 'indoor_shade'].includes(raw.suggestedLocation) ? raw.suggestedLocation : fallbackSp.defaultLocation,
    wateringPrinciple: String(raw.wateringPrinciple || fallbackSp.wateringPrinciple || '见干见湿').slice(0, 24),
    lightPreference: String(raw.lightPreference || fallbackSp.lightPreference || '明亮柔和散射光').slice(0, 48),
    summary: String(raw.summary || fallbackSp.summary || '请结合表土干湿与环境通风节奏养护。').slice(0, 120),
    fertilizeType: String(raw.fertilizeType || fallbackCg.fertType).slice(0, 64),
    fertilizeDosage: String(raw.fertilizeDosage || fallbackCg.fertDosage).slice(0, 80),
    fertilizeIntervalDays: Math.max(7, Math.min(60, Math.round(Number(raw.fertilizeIntervalDays) || fallbackCg.fertInterval || 15))),
    fertilizeNote: String(raw.fertilizeNote || fallbackCg.fertNote || '').slice(0, 80),
    mistEnabled,
    mistIntervalDays,
    mistTip: String(raw.mistTip || fallbackCg.mistTip).slice(0, 80),
    tips: tipsArr.length ? tipsArr : (fallbackSp.tips || []).slice(0, 3),
    healthObservation: String(raw.healthObservation || '已为你识别品种并生成专属养护小抄。').slice(0, 120)
  };
}

const SYMPTOM_TAGS = [
  '黄叶',
  '焦边/干尖',
  '掉叶/落蕾',
  '黑斑/白粉',
  '疑似虫害',
  '发软/烂根',
  '徒长/发蔫'
];

function callVisionModelRaw(imageBase64, mimeType, prompt, cfg) {
  const apiKey = cfg.apiKey.trim();

  return new Promise((resolve, reject) => {
    if (cfg.provider === 'gemini') {
      const model = encodeURIComponent((cfg.model || 'gemini-2.0-flash').trim());
      wx.request({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        method: 'POST',
        timeout: 30000,
        header: { 'Content-Type': 'application/json' },
        data: {
          contents: [{
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: imageBase64 } }
            ]
          }]
        },
        success(res) {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`Gemini 返回 HTTP ${res.statusCode}`));
          }
          const text = res.data && res.data.candidates && res.data.candidates[0] &&
            res.data.candidates[0].content && res.data.candidates[0].content.parts &&
            res.data.candidates[0].content.parts[0] && res.data.candidates[0].content.parts[0].text;
          resolve(text || '');
        },
        fail(err) {
          reject(new Error((err && err.errMsg) || '直连请求失败，请检查合法域名或调试模式'));
        }
      });
      return;
    }

    const endpoint = (cfg.endpoint || 'https://open.bigmodel.cn/api/paas/v4/chat/completions').trim();
    const modelName = (cfg.model || 'glm-4v-flash').trim();
    const dataUrl = `data:${mimeType};base64,${imageBase64}`;

    wx.request({
      url: endpoint,
      method: 'POST',
      timeout: 30000,
      header: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      data: {
        model: modelName,
        temperature: 0.2,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }]
      },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const errMsg = (res.data && res.data.error && res.data.error.message) || '';
          if (endpoint.indexOf('api.deepseek.com') !== -1) {
            return reject(new Error('DeepSeek 官方直连暂不支持传图，请改用智谱 glm-4v-flash / 通义千问 VL，或换成支持视觉的中转网关'));
          }
          return reject(new Error(`接口返回 HTTP ${res.statusCode}${errMsg ? `：${errMsg.slice(0, 48)}` : ''}`));
        }
        const text = res.data && res.data.choices && res.data.choices[0] &&
          res.data.choices[0].message && res.data.choices[0].message.content;
        resolve(text || '');
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || '直连请求失败，请检查合法域名或开启调试模式'));
      }
    });
  });
}

function identifyDirectWithApiKey(imageBase64, mimeType, cfg) {
  return callVisionModelRaw(imageBase64, mimeType, buildVisionPrompt(), cfg)
    .then((text) => parseVisionResult(text));
}

function buildDiagnosisPrompt(ctx) {
  const c = ctx || {};
  const logsText = Array.isArray(c.recentLogs) && c.recentLogs.length
    ? c.recentLogs.map((l) => `- ${l.date} ${l.actionLabel}（${l.temperature}°C）：${l.note || '无备注'}`).join('\n')
    : '- 暂无最近记录';
  const symText = Array.isArray(c.symptoms) && c.symptoms.length ? c.symptoms.join('、') : '未勾选特定标签（请直接看图判断）';
  const userNote = String(c.userNote || '').trim() || '无额外补充';

  return `你是经验丰富、语气温暖的家庭植物医生。请结合用户上传的患处照片与下方这盆植物的完整养护病历，诊断健康问题并给出家庭可直接操作的急救方案。

【植物病历】
- 品种与爱称：${c.speciesName || '盆栽绿植'}（${c.plantName || '未命名'}）
- 花盆与配土：${c.potDesc || '常规盆土'}
- 摆放光照：${c.locationDesc || '室内明亮散射光'}
- 耐寒/高温线：耐寒 ${c.coldTolerance ?? 8}°C / 高温警戒 ${c.heatAlertTemp ?? 34}°C
- 当前环境：气温 ${c.temperature ?? 20}°C，湿度 ${c.humidity ?? 55}%，天气 ${c.weatherLabel || '多云'}
- 浇水/施肥状态：${c.lastWateredLabel || '未知'}；${c.lastFertilizedLabel || '尚未记录施肥'}
- 最近养护记录：
${logsText}
- 用户观察症状：${symText}
- 用户补充描述：${userNote}

严格仅返回纯 JSON 对象（不要 markdown 代码块或任何额外解释）：
{
  "diagnosisTitle": "12字以内的核心诊断结论（如：水大闷根伴轻微缺光）",
  "severity": "mild / moderate / urgent 之一（mild=轻微关注，moderate=需及时处理，urgent=紧急急救）",
  "severityLabel": "轻微关注 / 需及时处理 / 紧急急救 之一",
  "likelyCauses": ["结合照片和病历最可能的原因1（一句话）", "可能原因2（一句话）"],
  "immediateSteps": ["今天立刻能做的第1步实操（具体可执行）", "第2步实操", "第3步实操"],
  "next7DaysTips": "接下来 7 天在浇水、停肥、通风或隔离方面的避坑提示（1-2句话）",
  "summaryNote": "适合存入养护手账的一句话病历摘要（45字以内）"
}`;
}

function parseDiagnosisResult(text) {
  const cleaned = String(text || '').replace(/```json|```/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('模型未返回有效诊断 JSON');
  }
  const raw = JSON.parse(cleaned.slice(start, end + 1));
  const severity = ['mild', 'moderate', 'urgent'].includes(raw.severity) ? raw.severity : 'moderate';
  const defaultSevLabel = severity === 'urgent' ? '紧急急救' : severity === 'mild' ? '轻微关注' : '需及时处理';
  const likelyCauses = Array.isArray(raw.likelyCauses)
    ? raw.likelyCauses.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
    : [];
  const immediateSteps = Array.isArray(raw.immediateSteps)
    ? raw.immediateSteps.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
    : [];

  return {
    diagnosisTitle: String(raw.diagnosisTitle || '疑似养护环境失衡').slice(0, 24),
    severity,
    severityLabel: String(raw.severityLabel || defaultSevLabel).slice(0, 12),
    likelyCauses: likelyCauses.length ? likelyCauses : ['结合当前环境温湿度与盆土干湿节奏，根系或叶片出现轻微应激。'],
    immediateSteps: immediateSteps.length ? immediateSteps : ['先检查盆土深处干湿并移至通风散射光处观察。', '剪除完全枯黄或腐烂的叶片，避免消耗养分。', '暂缓施肥，待新叶恢复硬挺再按节奏给水。'],
    next7DaysTips: String(raw.next7DaysTips || '未来 7 天暂停施肥、加强开窗通风，等表土下 2-3cm 干爽再少量给水。').slice(0, 160),
    summaryNote: String(raw.summaryNote || `AI 问诊：${raw.diagnosisTitle || '叶片异常'}，已按建议控水通风处理。`).slice(0, 90)
  };
}

function diagnosePlantPhoto(tempFilePath, context) {
  const aiCfg = storage.loadAiConfig();
  const hasLocalKey = Boolean(aiCfg && aiCfg.apiKey && aiCfg.apiKey.trim());
  if (!hasLocalKey) {
    const err = new Error('请先去首页「整理台」填 API Key（推荐智谱免费 glm-4v-flash），或先点「演示问诊」体验');
    err.code = 'NEED_CONFIG';
    return Promise.reject(err);
  }
  return readFileAsBase64(tempFilePath).then((imageBase64) => {
    const mimeType = guessMimeType(tempFilePath);
    return callVisionModelRaw(imageBase64, mimeType, buildDiagnosisPrompt(context), aiCfg)
      .then((text) => parseDiagnosisResult(text));
  });
}

function simulateDiagnosis(context) {
  const c = context || {};
  const syms = Array.isArray(c.symptoms) ? c.symptoms : [];
  return new Promise((resolve) => {
    setTimeout(() => {
      if (syms.indexOf('疑似虫害') !== -1) {
        return resolve({
          diagnosisTitle: '（演示）疑似红蜘蛛/蚜虫初期侵害',
          severity: 'moderate',
          severityLabel: '需及时处理',
          likelyCauses: [
            `当前空气湿度 ${c.humidity ?? 55}% 且室内通风偏弱，叶背容易滋生红蜘蛛或小蚜虫。`,
            '新梢嫩叶汁液丰富，是害虫最先聚集的部位。'
          ],
          immediateSteps: [
            '先将该盆与周边健康植物隔离开，避免虫害扩散。',
            '用清水或稀释洗洁精水（1:500）重点冲洗叶背与叶腋，再擦干。',
            '连续 3 天后复查叶背，若仍有小虫可用家庭护花神或吡虫啉/联苯肼酯喷洒叶背。'
          ],
          next7DaysTips: '未来 7 天暂停施肥，保持明亮通风；喜湿品种可在早晨适度增湿降低红蜘蛛活跃度。',
          summaryNote: `AI 问诊（演示）：疑似初期虫害，已隔离冲洗叶背并持续观察。`
        });
      }
      if (syms.indexOf('发软/烂根') !== -1 || syms.indexOf('黑斑/白粉') !== -1) {
        return resolve({
          diagnosisTitle: '（演示）盆土偏闷引发根系缺氧',
          severity: 'urgent',
          severityLabel: '紧急急救',
          likelyCauses: [
            `结合「${c.lastWateredLabel || '近期浇水'}」与盆土透气度判断，深层盆土可能积水闷根。`,
            '通风不足导致叶面出现水渍或暗斑扩散。'
          ],
          immediateSteps: [
            '立刻停止浇水与施肥，把花盆垫高或放在通风良好的散射光处加速盆土散湿。',
            '用干净剪刀剪去发黑、软烂的病叶，伤口保持干燥切勿碰水。',
            '若 2 天后茎基部仍发软，建议脱盆修剪黑腐烂根，晾根半天换高透气颗粒土重新上盆。'
          ],
          next7DaysTips: '接下来 7 天严禁再浇大水与施肥，可沿盆边轻轻松土透气，等新芽稳住再恢复养护。',
          summaryNote: `AI 问诊（演示）：疑似闷根积水，已剪除病叶并垫高控水通风。`
        });
      }
      resolve({
        diagnosisTitle: '（演示）水湿失衡伴空气偏干',
        severity: 'mild',
        severityLabel: '轻微关注',
        likelyCauses: [
          `结合当前 ${c.temperature ?? 20}°C / 湿度 ${c.humidity ?? 55}% 与「${c.lastWateredLabel || '近期记录'}」，表土干湿交替略不稳定。`,
          '老叶自然代谢叠加空气偏干，容易在叶尖或边缘先出现泛黄干边。'
        ],
        immediateSteps: [
          '用手指探入盆土 2-3cm 检查真实干湿：若深处潮湿就继续等干，若已干透再沿盆边缓慢浇透。',
          '顺着叶形剪掉已完全枯黄的叶尖（留 1mm 干边），减少水分继续流失。',
          '移至明亮散射光且有微风的位置，避开空调暖气直吹。'
        ],
        next7DaysTips: '未来 7 天先暂停施肥，观察新抽出的叶片是否翠绿挺括，无需频繁浇水。',
        summaryNote: `AI 问诊（演示）：轻微黄叶干尖，已修剪枯边并调整通风与浇水节奏。`
      });
    }, 550);
  });
}

function identifyPlantViaCloud(tempFilePath) {
  const aiCfg = storage.loadAiConfig();
  const hasLocalKey = Boolean(aiCfg && aiCfg.apiKey && aiCfg.apiKey.trim());
  const app = getApp();
  const cloudReady = Boolean(wx.cloud && app && app.globalData && app.globalData.cloudReady);

  if (!hasLocalKey && !cloudReady) {
    const err = new Error('请先去首页「整理台」填 API Key（推荐智谱免费 glm-4v-flash），或点「演示识图」');
    err.code = 'NEED_CONFIG';
    return Promise.reject(err);
  }

  return readFileAsBase64(tempFilePath).then((imageBase64) => {
    const mimeType = guessMimeType(tempFilePath);
    if (hasLocalKey) {
      return identifyDirectWithApiKey(imageBase64, mimeType, aiCfg);
    }
    return wx.cloud.callFunction({
      name: 'identifyPlant',
      data: { imageBase64, mimeType }
    }).then((res) => {
      const result = res && res.result;
      if (!result || !result.ok) {
        const e = new Error((result && result.message) || '云函数识图失败');
        e.code = (result && result.code) || 'CLOUD_ERROR';
        throw e;
      }
      return result.data;
    });
  });
}

function simulateIdentify() {
  return new Promise((resolve) => {
    setTimeout(() => {
      const demos = [
        {
          speciesName: '三角梅',
          latin: 'Bougainvillea spectabilis',
          matchedSpeciesId: 'bougainvillea',
          recommendedBaseDays: 4,
          coldTolerance: 5,
          heatAlertTemp: 38,
          suggestedPot: 'terracotta',
          suggestedSoil: 'universal',
          suggestedLocation: 'south_balcony',
          wateringPrinciple: '见干见湿 · 控水促花',
          lightPreference: '全日照南阳台，越晒花越爆',
          summary: '阳光热烈的“叶子花”，盛花期不能缺水，花前适度微旱控水能催出满枝玫红花海。',
          tips: [
            '促花期可等叶片微蔫再给半透水，见花苞后恢复正常浇透。',
            '喜大太阳与强通风，光照不足易只长叶不开花。',
            '冬季低于 5°C 搬入室内避风控水，落叶属正常休眠。'
          ],
          healthObservation: '（演示结果）枝叶舒展油绿，已自动生成三角梅专属习性与养护要点。'
        },
        {
          speciesName: '桃蛋',
          latin: 'Pachyphytum oviferum',
          matchedSpeciesId: 'moonstones',
          recommendedBaseDays: 16,
          coldTolerance: 5,
          heatAlertTemp: 33,
          suggestedPot: 'terracotta',
          suggestedSoil: 'gritty',
          suggestedLocation: 'south_balcony',
          wateringPrinciple: '底叶微皱再浇透',
          lightPreference: '全日照大温差，越晒越粉胖',
          summary: '圆滚滚的粉胖小鹅卵石，表面自带仙气白粉，控养少水才能保持圆润紧实。',
          tips: [
            '切勿用手擦拭叶面白色防晒粉，抹掉后难以恢复。',
            '沿红陶盆边溜水并保持通风，切忌淋在叶片上。',
            '宁可晚浇一周也别手勤，水多容易摊大饼甚至掉叶。'
          ],
          healthObservation: '（演示结果）叶片圆润带白粉，已自动匹配高颗粒土与控水要点。'
        },
        {
          speciesName: '镜面草',
          latin: 'Pilea peperomioides',
          matchedSpeciesId: 'custom',
          recommendedBaseDays: 6,
          coldTolerance: 8,
          heatAlertTemp: 32,
          suggestedPot: 'ceramic',
          suggestedSoil: 'universal',
          suggestedLocation: 'bright_window',
          wateringPrinciple: '见干见湿 · 忌积水',
          lightPreference: '明亮柔和散射光，每周转盆防长歪',
          summary: '铜钱般圆润的北欧风小绿植，表土下 2cm 干爽再浇透，爱追着阳光倾斜生长。',
          tips: [
            '每隔 7-10 天转盆 180°，让圆圆的叶片保持对称伞状株型。',
            '盆土干透大半再浇透，长期潮湿易导致叶柄发黑脱落。',
            '冬季保持 8°C 以上并拉长浇水周期，避免冷风直吹。'
          ],
          healthObservation: '（演示结果）叶片翠绿圆润！已为你识别自定义品种并生成完整养护小抄。'
        }
      ];
      resolve(demos[Math.floor(Math.random() * demos.length)]);
    }, 550);
  });
}

module.exports = {
  SYMPTOM_TAGS,
  identifyPlantViaCloud,
  simulateIdentify,
  diagnosePlantPhoto,
  simulateDiagnosis,
  parseDiagnosisResult
};
