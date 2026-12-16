// 同步分批与增量上传：验证照片 base64 不再每次全量重传
const { setup, reporter } = require("./helpers");
const { Store } = setup();
const r = reporter();

function bigPhoto(i) {
  return "data:image/jpeg;base64," + String(i).repeat(500000);
}

// 造 3 张约 500KB 字符的照片 + 4 条普通记录
for (let i = 0; i < 3; i++) {
  Store.add("photos", { date: "2026-12-08", note: "p" + i, img: bigPhoto(i) });
}
Store.add("tasks", { date: "2026-12-08", title: "t1", done: false });
Store.add("tasks", { date: "2026-12-09", title: "t2", done: false });
Store.add("diaries", { date: "2026-12-07", title: "d1", text: "x", mood: "good", weather: "晴" });
Store.add("txns", { date: "2026-12-06", dir: "expense", amount: 10, category: "餐饮", note: "" });

const all = Store.buildRecords();
// 新库里内置整张课表（35 门）会被一起导出，基线按实际条数算，不写死
const seeded = Store.list("courses").length;
r.check("全量导出不带参数时条数正确", all.length === 7 + seeded);
r.check("全量导出包含课程", all.filter((x) => x.kind === "course").length === seeded);
r.check("全量导出包含照片 img", all.filter((x) => x.kind === "photo" && x.img).length === 3);

const ts0 = Math.max.apply(null, all.map((x) => x.updatedAt));
const later = Store.add("tasks", { date: "2026-12-10", title: "t3", done: false });
const inc = Store.buildRecords(ts0);
r.check("增量只返回更晚的记录", inc.length === 1 && inc[0].id === later.id);
r.check("增量不含照片", inc.filter((x) => x.kind === "photo").length === 0);

// 切批：每批上限 600000 字符，三张 50 万字符照片应各占一批
const batches = Store.splitBatches(all, 600000, 200);
const total = batches.reduce((n, b) => n + b.length, 0);
r.check("按体积切成多批", batches.length >= 3);
r.check("切批不丢记录", total === all.length);
const maxOne = Math.max.apply(
  null,
  batches.map((b) => b.reduce((n, x) => n + JSON.stringify(x).length, 0))
);
r.check("单批体积不超过上限", maxOne <= 600000 + 60000);

// 计数上限同样生效
const byCount = Store.splitBatches(all, 99999999, 3);
r.check("按条数上限切批", byCount.length === Math.ceil(all.length / 3) && byCount.every((b) => b.length <= 3));

// 水位只进不退
Store.meta.lastPushAt = 0;
Store.markPushed("lastPushAt", 1000);
Store.markPushed("lastPushAt", 500);
r.check("水位不会被推回", Store.meta.lastPushAt === 1000);

// 真实走一遍 Store.sync：mock fetch 记录每批带上来的条数
const calls = [];
global.fetch = function (url, opt) {
  const body = JSON.parse(opt.body);
  calls.push({ pull: body.pull === true, n: body.records.length, since: body.since });
  return Promise.resolve({
    ok: true,
    status: 200,
    json: function () {
      return Promise.resolve({ serverTime: Date.now(), records: [], total: 0 });
    },
  });
};

Store.setSetting("syncUrl", "http://127.0.0.1:9");
Store.meta.lastPushAt = 0;
Store.meta.lastSyncAt = 0;

(async () => {
  // 第一次同步：水位为 0，应当全量分批上传
  const first = await Store.sync();
  const expectBatches = Store.splitBatches(Store.buildRecords(0), 1200000, 200).length;
  const pushCalls = calls.filter((c) => !c.pull);
  const pullCalls = calls.filter((c) => c.pull);
  r.check("首轮推送按批发送", pushCalls.length === expectBatches);
  r.check("推送阶段都不要求拉取", pushCalls.every((c) => c.n >= 0) && pullCalls.length > 0);
  r.check("推送完单独拉一页", calls[calls.length - 1].pull && pullCalls.length === 1);
  const pushed = calls.reduce((n, c) => n + c.n, 0);
  r.check("首轮上传条数等于全量", pushed === all.length + 1);
  r.check("返回值带批次数", first.batches === expectBatches && expectBatches >= 2);

  // 第二次同步：没有本地改动，应当不再重传照片
  calls.length = 0;
  await Store.sync();
  const pushed2 = calls.reduce((n, c) => n + c.n, 0);
  r.check("次轮不重传任何记录", pushed2 === 0);
  r.check("次轮只发一个空批", calls.length === 1);

  // 改动一张照片后，只重传这一张
  const photo = Store.list("photos")[0];
  Store.update("photos", photo.id, { note: "改了备注" });
  calls.length = 0;
  await Store.sync();
  const pushed3 = calls.reduce((n, c) => n + c.n, 0);
  r.check("改一张照片只重传一条", pushed3 === 1);

  // 全量重传体积对比：改造前后单次请求体差距
  const before = JSON.stringify({ since: 0, records: Store.buildRecords() }).length;
  const plan = Store.pushPlan("lastPushAt");
  const worst = Math.max.apply(
    null,
    plan.batches.map((b) => JSON.stringify({ since: 0, pull: false, device: "d", records: b }).length)
  );
  r.check("单批请求体远小于全量", worst < before);

  r.finish("sync-batch");
})();