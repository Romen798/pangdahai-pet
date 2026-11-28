/*
 * 示例插件：只申请 activity + say 两项能力。
 *
 * 复刻自 OpenPets「番茄钟 / 喝水提醒」那类插件的最小形态：
 *   activate(ctx)  装上时调一次，拿到受限 ctx
 *   返回的 api     可以带 deactivate()，卸载时宿主会调
 *
 * 装法：把整个目录拷到 %APPDATA%\DshPet\plugins\（和 data.json 同级），重启桌宠。
 */
'use strict';

let timer = null;

exports.activate = function (ctx) {
  timer = setTimeout(() => {
    ctx.activity.set({ kind: 'done', label: ctx.manifest.name + ' 已上线', ttlMs: 15000 });
    ctx.say('插件装上了。', 3000);
  }, 10000);

  return {
    deactivate() {
      clearTimeout(timer);
      ctx.activity.clear();
    }
  };
};
