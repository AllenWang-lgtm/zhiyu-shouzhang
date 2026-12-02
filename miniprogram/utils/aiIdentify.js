// miniprogram/utils/aiIdentify.js
// 微信小程序 AI 拍照识花：
// 1) 若在「整理台」配置了本地 API Key -> 0 元免云开发直连多模态视觉模型（通义千问 VL / 豆包 / GPT-4o / Gemini）
// 2) 若初始化了微信云开发 -> 走安全代理云函数 identifyPlant
// 3) 内置「演示识图」离线体验模式

const { PLANT_SPECIES } = require('./data');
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
  return `你是温和专业的家庭园艺师。识别照片中的盆栽植物，严格仅返回纯 JSON 对象：{ "speciesName":"中文名","matchedSpeciesId":"从[${spList}]选最接近id否则custom","recommendedBaseDays":1-30整数,"coldTolerance":0-15整数,"suggestedPot":"terracotta/ceramic/plastic/glass","suggestedSoil":"universal/gritty/peat/moss","suggestedLocation":"south_balcony/bright_window/indoor_shade","healthObservation":"一句话温和观察" }`;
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
  return {
    speciesName: raw.speciesName || '未知绿植',
    matchedSpeciesId: ids.has(raw.matchedSpeciesId) ? raw.matchedSpeciesId : 'custom',
    recommendedBaseDays: Math.max(1, Math.min(35, Math.round(Number(raw.recommendedBaseDays) || 7))),
    coldTolerance: Math.max(0, Math.min(18, Math.round(Number(raw.coldTolerance) || 8))),
    suggestedPot: ['terracotta', 'ceramic', 'plastic', 'glass'].includes(raw.suggestedPot) ? raw.suggestedPot : 'ceramic',
    suggestedSoil: ['universal', 'gritty', 'peat', 'moss'].includes(raw.suggestedSoil) ? raw.suggestedSoil : 'universal',
    suggestedLocation: ['south_balcony', 'bright_window', 'indoor_shade'].includes(raw.suggestedLocation) ? raw.suggestedLocation : 'bright_window',
    healthObservation: raw.healthObservation || '已为你匹配推荐养护参数。'
  };
}

function identifyDirectWithApiKey(imageBase64, mimeType, cfg) {
  const prompt = buildVisionPrompt();
  const apiKey = cfg.apiKey.trim();

  return new Promise((resolve, reject) => {
    if (cfg.provider === 'gemini') {
      const model = encodeURIComponent((cfg.model || 'gemini-2.0-flash').trim());
      wx.request({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        method: 'POST',
        timeout: 25000,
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
          try {
            const text = res.data && res.data.candidates && res.data.candidates[0] &&
              res.data.candidates[0].content && res.data.candidates[0].content.parts &&
              res.data.candidates[0].content.parts[0] && res.data.candidates[0].content.parts[0].text;
            resolve(parseVisionResult(text));
          } catch (e) {
            reject(e);
          }
        },
        fail(err) {
          reject(new Error((err && err.errMsg) || '直连请求失败，请检查合法域名或调试模式'));
        }
      });
      return;
    }

    const dataUrl = `data:${mimeType};base64,${imageBase64}`;
    wx.request({
      url: (cfg.endpoint || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions').trim(),
      method: 'POST',
      timeout: 25000,
      header: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      data: {
        model: (cfg.model || 'qwen-vl-plus').trim(),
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
          return reject(new Error(`模型接口返回 HTTP ${res.statusCode}`));
        }
        try {
          const text = res.data && res.data.choices && res.data.choices[0] &&
            res.data.choices[0].message && res.data.choices[0].message.content;
          resolve(parseVisionResult(text));
        } catch (e) {
          reject(e);
        }
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || '直连请求失败，请检查合法域名或调试模式'));
      }
    });
  });
}

function identifyPlantViaCloud(tempFilePath) {
  const aiCfg = storage.loadAiConfig();
  const hasLocalKey = Boolean(aiCfg && aiCfg.apiKey && aiCfg.apiKey.trim());
  const app = getApp();
  const cloudReady = Boolean(wx.cloud && app && app.globalData && app.globalData.cloudReady);

  if (!hasLocalKey && !cloudReady) {
    const err = new Error('请先去首页「整理台」填 API Key（0元免云开发），或点「演示识图」');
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
          speciesName: '橡皮树',
          matchedSpeciesId: 'rubber_plant',
          recommendedBaseDays: 8,
          coldTolerance: 8,
          suggestedPot: 'ceramic',
          suggestedSoil: 'universal',
          suggestedLocation: 'bright_window',
          healthObservation: '（演示结果）革质叶片油亮厚实，已自动匹配橡皮树养护档案。'
        },
        {
          speciesName: '三角梅',
          matchedSpeciesId: 'bougainvillea',
          recommendedBaseDays: 4,
          coldTolerance: 5,
          suggestedPot: 'terracotta',
          suggestedSoil: 'universal',
          suggestedLocation: 'south_balcony',
          healthObservation: '（演示结果）枝叶舒展喜全日照，已自动匹配南阳台红陶盆方案。'
        },
        {
          speciesName: '桃蛋',
          matchedSpeciesId: 'moonstones',
          recommendedBaseDays: 16,
          coldTolerance: 5,
          suggestedPot: 'terracotta',
          suggestedSoil: 'gritty',
          suggestedLocation: 'south_balcony',
          healthObservation: '（演示结果）肉质圆叶自带白粉，已自动匹配红陶盆与高颗粒透气土。'
        }
      ];
      resolve(demos[Math.floor(Math.random() * demos.length)]);
    }, 550);
  });
}

module.exports = {
  identifyPlantViaCloud,
  simulateIdentify
};
