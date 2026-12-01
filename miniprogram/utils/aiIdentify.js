// miniprogram/utils/aiIdentify.js
// 微信小程序 AI 拍照识花：优先通过微信云函数 identifyPlant 安全转发多模态视觉大模型，内置演示识图模式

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

function identifyPlantViaCloud(tempFilePath) {
  const app = getApp();
  if (!wx.cloud || !(app && app.globalData && app.globalData.cloudReady)) {
    const err = new Error('当前未初始化微信云开发环境，可先点击「演示识图」体验自动填表');
    err.code = 'CLOUD_NOT_READY';
    return Promise.reject(err);
  }

  return readFileAsBase64(tempFilePath).then((imageBase64) => {
    const mimeType = guessMimeType(tempFilePath);
    return wx.cloud.callFunction({
      name: 'identifyPlant',
      data: {
        imageBase64,
        mimeType
      }
    });
  }).then((res) => {
    const result = res && res.result;
    if (!result || !result.ok) {
      const e = new Error((result && result.message) || '云函数识图失败');
      e.code = (result && result.code) || 'CLOUD_ERROR';
      throw e;
    }
    return result.data;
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
          speciesName: '吊兰',
          matchedSpeciesId: 'spider_plant',
          recommendedBaseDays: 5,
          coldTolerance: 6,
          suggestedPot: 'ceramic',
          suggestedSoil: 'universal',
          suggestedLocation: 'bright_window',
          healthObservation: '（演示结果）弧形细叶状态清爽，建议见干见湿、适当喷雾。'
        },
        {
          speciesName: '长寿花',
          matchedSpeciesId: 'kalanchoe',
          recommendedBaseDays: 10,
          coldTolerance: 6,
          suggestedPot: 'terracotta',
          suggestedSoil: 'gritty',
          suggestedLocation: 'south_balcony',
          healthObservation: '（演示结果）肉质叶片饱满，已自动匹配红陶盆与高颗粒透气土。'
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
