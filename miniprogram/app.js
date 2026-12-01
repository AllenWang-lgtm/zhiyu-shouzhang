// miniprogram/app.js
const storage = require('./utils/storage');

App({
  globalData: {
    cloudReady: false,
    // 如已开通微信云开发，可在此填入云环境 ID（留空则使用默认云环境）
    cloudEnvId: ''
  },

  onLaunch() {
    // 确保首次启动初始化本地示例数据
    storage.loadState();

    // 初始化微信云开发（用于安全转发 AI 拍照识花云函数 identifyPlant）
    if (wx.cloud) {
      try {
        const initOpts = { traceUser: true };
        if (this.globalData.cloudEnvId) {
          initOpts.env = this.globalData.cloudEnvId;
        }
        wx.cloud.init(initOpts);
        this.globalData.cloudReady = true;
      } catch (err) {
        this.globalData.cloudReady = false;
      }
    }
  }
});
