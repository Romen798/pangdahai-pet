/*
 * 打印皮肤量测结果（排查用）
 * 用法：runtime\electron.exe dev\check-skin.js
 */
const { app } = require('electron');
const path = require('path');

const APP = process.env.PET_APP_DIR || path.join(__dirname, '..', 'app');
const { measureSkin } = require(path.join(APP, 'skin.js'));

app.whenReady().then(() => {
  const m = measureSkin(path.join(APP, 'assets', 'skin'));
  console.log(JSON.stringify(m, null, 2));
  app.quit();
});
