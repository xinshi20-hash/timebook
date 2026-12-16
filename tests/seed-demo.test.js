// 示例数据回归：新库里每个有新建功能的页面至少 3 条示例记录；已有数据的集合不被覆盖
const path = require("path");
const { reporter, jsDir } = require("./helpers");

const mem = {};
global.window = { dispatchEvent() {}, addEventListener() {} };
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
};
require(path.join(jsDir, "util.js"));
global.U = global.window.U;
require(path.join(jsDir, "store.js"));
const Store = global.window.Store;
const r = reporter();

const need = ["diaries", "blocks", "tasks", "txns", "anniv", "weights", "sleeps", "stickies", "habits", "photos", "convs"];
need.forEach(function (k) {
  const n = Store.list(k).length;
  r.check("示例 " + k + " 至少 3 条（实际 " + n + "）", n >= 3);
});
r.check("清单示例存在", Store.list("lists").length >= 1);

const listTasks = Store.list("tasks").filter(function (t) { return !!t.listId; });
r.check("清单待办至少 3 条", listTasks.length >= 3);

const plainTasks = Store.list("tasks").filter(function (t) { return !t.listId; });
r.check("普通待办至少 3 条", plainTasks.length >= 3);

const doneTasks = Store.list("tasks").filter(function (t) { return !!t.done; });
r.check("待办里有已完成项", doneTasks.length >= 1);

r.check("示例数据标记已写入", !!Store.meta.demoSeedV);

/* 二次启动不应重复补种 */
const before = Store.list("tasks").length;
const parsed = JSON.parse(JSON.stringify(Store.db));
parsed.tasks.push({ id: "u1", title: "用户自己的一条", done: false, deleted: false, date: "2026-12-09" });
localStorage.setItem("timebook.data.v1", JSON.stringify(parsed));
delete require.cache[path.join(jsDir, "store.js")];
delete require.cache[path.join(jsDir, "util.js")];
require(path.join(jsDir, "util.js"));
global.U = global.window.U;
require(path.join(jsDir, "store.js"));
const Store2 = global.window.Store;
r.check("重启后只保留用户那条的新增", Store2.list("tasks").length === before + 1);

/* 老库升级：没有 demoSeedV 标记的库，非空集合原样保留，空集合补示例 */
const legacy = {
  v: 1,
  diaries: [{ id: "d1", date: "2026-12-01", text: "我自己写的那篇", deleted: false }],
  habits: [{ id: "h1", name: "我自己加的习惯", color: "blue", deleted: false }],
  settings: {}, meta: { deviceId: "x" },
};
Object.keys(legacy).forEach(function (k) {});
localStorage.setItem("timebook.data.v1", JSON.stringify(legacy));
delete require.cache[path.join(jsDir, "store.js")];
delete require.cache[path.join(jsDir, "util.js")];
require(path.join(jsDir, "util.js"));
global.U = global.window.U;
require(path.join(jsDir, "store.js"));
const Store3 = global.window.Store;
r.check("老库升级：日记没被覆盖", Store3.list("diaries").length === 1 && Store3.list("diaries")[0].text === "我自己写的那篇");
r.check("老库升级：习惯没被覆盖", Store3.list("habits").length === 1);
r.check("老库升级：待办补了示例", Store3.list("tasks").length >= 3);
r.check("老库升级：日程补了示例", Store3.list("blocks").length >= 3);
r.check("老库升级：标记已写", !!Store3.meta.demoSeedV);

r.finish("seed-demo");