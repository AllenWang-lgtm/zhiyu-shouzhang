// cloudfunctions/identifyPlant/index.js
// 微信云函数：安全转发多模态视觉大模型（通义千问 VL / 豆包 / GPT-4o / Gemini）
// 请在微信云开发控制台 -> 云函数 -> identifyPlant -> 环境变量 中配置：
//   VISION_API_KEY   (必填) 视觉大模型 API Key
//   VISION_PROVIDER  (可选) openai_compat（默认）或 gemini
//   VISION_ENDPOINT  (可选) 默认 https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions
//   VISION_MODEL     (可选) 默认 qwen-vl-plus（gemini 模式下默认 gemini-2.0-flash）

const cloud = require('wx-server-sdk');
const https = require('https');
const http = require('http');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const BUILTIN_SPECIES = [
  ['monstera', '龟背竹'],
  ['pothos', '绿萝'],
  ['succulent', '多肉植物'],
  ['snake_plant', '虎皮兰'],
  ['fiddle_leaf', '琴叶榕'],
  ['money_tree', '发财树'],
  ['orchid', '蝴蝶兰'],
  ['rose', '开花月季'],
  ['peace_lily', '白掌'],
  ['calathea', '孔雀竹芋'],
  ['spider_plant', '吊兰'],
  ['aloe', '芦荟'],
  ['rubber_plant', '橡皮树'],
  ['cactus', '仙人球'],
  ['hydrangea', '绣球花'],
  ['jasmine', '茉莉花'],
  ['clivia', '君子兰'],
  ['mint', '薄荷'],
  ['bird_of_paradise', '天堂鸟'],
  ['kalanchoe', '长寿花'],
  ['bougainvillea', '三角梅'],
  ['string_of_buttons', '钱串锦'],
  ['jade_variegata', '白玉锦'],
  ['moonstones', '桃蛋'],
  ['serissa', '六月雪'],
  ['plumbago', '蓝雪花'],
  ['camellia', '茶花'],
  ['osmanthus', '桂花'],
  ['rosemary', '迷迭香'],
  ['jade_plant', '玉树']
];

const VALID_SPECIES_IDS = new Set(BUILTIN_SPECIES.map(([id]) => id));
const VALID_POTS = new Set(['terracotta', 'ceramic', 'plastic', 'glass']);
const VALID_SOILS = new Set(['universal', 'gritty', 'peat', 'moss']);
const VALID_LOCATIONS = new Set(['south_balcony', 'bright_window', 'indoor_shade']);

const SPECIES_LIST_TEXT = BUILTIN_SPECIES.map(([id, name]) => `${id}:${name}`).join(', ');
const VISION_PROMPT = `你是温和专业的家庭园艺师。请识别照片中的盆栽植物并输出完整的家庭养护小抄档案，严格仅返回纯 JSON 对象（不要 markdown 代码块或多余文字）：
{
  "speciesName": "中文植物名",
  "latin": "拉丁学名（不知可留空）",
  "matchedSpeciesId": "从 [${SPECIES_LIST_TEXT}] 中选最接近的 id，否则填 custom",
  "recommendedBaseDays": 1到30之间的整数（春秋22度基准浇水间隔天数）,
  "coldTolerance": 0到15之间的整数（耐寒温度摄氏度）,
  "heatAlertTemp": 28到40之间的整数（高温警戒温度摄氏度）,
  "suggestedPot": "terracotta / ceramic / plastic / glass 之一",
  "suggestedSoil": "universal / gritty / peat / moss 之一",
  "suggestedLocation": "south_balcony / bright_window / indoor_shade 之一",
  "wateringPrinciple": "8字以内的浇水口诀（如：见干见湿 · 怕闷涝）",
  "lightPreference": "一句话光照偏好（如：明亮散射光，忌烈日直晒）",
  "summary": "一句话总结该植物生长习性与缺水信号",
  "tips": ["养护要点1（浇水实操）", "养护要点2（光照/温湿度）", "养护要点3（常见避坑提醒）"],
  "healthObservation": "针对照片中这盆植物状态的一句话温和观察"
}`;

function postJSON(urlStr, headers, bodyObj, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const payload = JSON.stringify(bodyObj);
    const lib = parsed.protocol === 'http:' ? http : https;

    const req = lib.request({
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }, headers),
      timeout: timeoutMs
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`模型接口返回 HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
        }
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(new Error('模型返回内容不是合法 JSON'));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('视觉模型请求超时'));
    });
    req.on('error', (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

function parseVisionJsonText(text) {
  const cleaned = String(text || '').replace(/```json|```/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('模型未返回结构化 JSON');
  }
  const raw = JSON.parse(cleaned.slice(start, end + 1));
  const tips = Array.isArray(raw.tips)
    ? raw.tips.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 4)
    : [];

  return {
    speciesName: String(raw.speciesName || '未知绿植').slice(0, 24),
    latin: String(raw.latin || '').slice(0, 48),
    matchedSpeciesId: VALID_SPECIES_IDS.has(raw.matchedSpeciesId) ? raw.matchedSpeciesId : 'custom',
    recommendedBaseDays: Math.max(1, Math.min(35, Math.round(Number(raw.recommendedBaseDays) || 7))),
    coldTolerance: Math.max(0, Math.min(18, Math.round(Number(raw.coldTolerance) || 8))),
    heatAlertTemp: Math.max(26, Math.min(42, Math.round(Number(raw.heatAlertTemp) || 34))),
    suggestedPot: VALID_POTS.has(raw.suggestedPot) ? raw.suggestedPot : 'ceramic',
    suggestedSoil: VALID_SOILS.has(raw.suggestedSoil) ? raw.suggestedSoil : 'universal',
    suggestedLocation: VALID_LOCATIONS.has(raw.suggestedLocation) ? raw.suggestedLocation : 'bright_window',
    wateringPrinciple: String(raw.wateringPrinciple || '见干见湿').slice(0, 24),
    lightPreference: String(raw.lightPreference || '明亮柔和散射光').slice(0, 48),
    summary: String(raw.summary || '请结合表土干湿与通风节奏养护。').slice(0, 120),
    tips,
    healthObservation: String(raw.healthObservation || '已为你匹配推荐养护参数。').slice(0, 120)
  };
}

exports.main = async (event) => {
  const apiKey = (process.env.VISION_API_KEY || '').trim();
  const provider = (process.env.VISION_PROVIDER || 'openai_compat').trim().toLowerCase();
  const endpoint = (process.env.VISION_ENDPOINT || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions').trim();
  const model = (process.env.VISION_MODEL || (provider === 'gemini' ? 'gemini-2.0-flash' : 'qwen-vl-plus')).trim();

  if (!apiKey) {
    return {
      ok: false,
      code: 'MISSING_ENV_KEY',
      message: '尚未在云函数环境变量中配置 VISION_API_KEY，请先配置或使用「演示识图」'
    };
  }

  let imageBase64 = event && event.imageBase64 ? String(event.imageBase64).trim() : '';
  const mimeType = (event && event.mimeType) || 'image/jpeg';

  // 也支持前端先上传到云存储，传 fileID 到云函数下载
  if (!imageBase64 && event && event.fileID) {
    try {
      const fileRes = await cloud.downloadFile({ fileID: event.fileID });
      imageBase64 = fileRes.fileContent.toString('base64');
    } catch (err) {
      return {
        ok: false,
        code: 'DOWNLOAD_FAILED',
        message: '云存储图片下载失败'
      };
    }
  }

  if (!imageBase64) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: '缺少图片数据（imageBase64 或 fileID）'
    };
  }

  // 去掉可能自带的 data URL 前缀
  const pureBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  const dataUrl = `data:${mimeType};base64,${pureBase64}`;

  try {
    let modelText = '';

    if (provider === 'gemini') {
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await postJSON(geminiUrl, {}, {
        contents: [
          {
            parts: [
              { text: VISION_PROMPT },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: pureBase64
                }
              }
            ]
          }
        ]
      });
      modelText = (resp && resp.candidates && resp.candidates[0] && resp.candidates[0].content && resp.candidates[0].content.parts && resp.candidates[0].content.parts[0] && resp.candidates[0].content.parts[0].text) || '';
    } else {
      const resp = await postJSON(
        endpoint,
        { Authorization: `Bearer ${apiKey}` },
        {
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: VISION_PROMPT },
                { type: 'image_url', image_url: { url: dataUrl } }
              ]
            }
          ]
        }
      );
      modelText = (resp && resp.choices && resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content) || '';
    }

    const parsed = parseVisionJsonText(modelText);
    return {
      ok: true,
      data: parsed
    };
  } catch (err) {
    return {
      ok: false,
      code: 'UPSTREAM_ERROR',
      message: (err && err.message) || '多模态识花调用失败'
    };
  }
};
