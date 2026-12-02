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

    // 仅在配置了 cloudEnvId 时初始化微信云开发（免云开发模式下不报错，可直接在整理台填 API Key 直连 AI 识图）
    if (wx.cloud && this.globalData.cloudEnvId) {
      try {
        wx.cloud.init({
          env: this.globalData.cloudEnvId,
          traceUser: true
        });
        this.globalData.cloudReady = true;
      } catch (err) {
        this.globalData.cloudReady = false;
      }
    }
  }
});
