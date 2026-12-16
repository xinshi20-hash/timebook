// 下行分页：验证客户端按 nextCursor 循环拉取，且同一时间戳的多条记录不被跳过
const { setup, reporter } = require("./helpers");
const { Store } = setup();
const r = reporter();

function okResp(obj) {
  return { ok: true, status: 200, json: function () { return Promise.resolve(obj); } };
}

// 10 条远端记录；故意让 r02 和 r03 的 updatedAt 相同，检验复合游标
const remote = [];
for (let i = 0; i < 10; i++) {
  remote.push({
    id: "r" + String(i).padStart(2, "0"),
    kind: "task",
    title: "T" + i,
    done: false,
    deleted: false,
    createdAt: 1,
    updatedAt: 1000 + i,
  });
}
remote[3].updatedAt = remote[2].updatedAt;

const pages = [];
global.fetch = function (url, opt) {
  const body = JSON.parse(opt.body);
  if (!body.pull) return Promise.resolve(okResp({ records: [], serverTime: 5000 }));
  if (body.paged !== true) return Promise.resolve(okResp({ records: [], serverTime: 5000 }));
  const cts = body.cursorTs || 0;
  const cid = body.cursorId || "";
  const since = body.since || 0;
  const rest = remote.filter(function (x) {
    if (x.updatedAt <= since) return false;
    return x.updatedAt > cts || (x.updatedAt === cts && x.id > cid);
  });
  const page = rest.slice(0, 3);
  const more = rest.length > 3;
  const nc = more && page.length ? { ts: page[page.length - 1].updatedAt, id: page[page.length - 1].id } : null;
  pages.push({ n: page.length, ts: cts, id: cid, more: more });
  return Promise.resolve(okResp({ records: page, serverTime: 5000, nextCursor: nc }));
};

Store.setSetting("syncUrl", "http://127.0.0.1:9");
Store.meta.lastSyncAt = 0;
Store.meta.lastPushAt = Date.now() + 60000; // 没有本地变更，跳过推送阶段

(async () => {
  const res = await Store.sync();
  r.check("一共拉了 4 页", pages.length === 4);
  r.check("每页不超过 3 条", pages.every((p) => p.n <= 3));
  r.check("只有最后一页没有游标", pages[pages.length - 1].more === false && pages.slice(0, 3).every((p) => p.more));
  r.check("10 条全部落地", Store.list("tasks").length === 10);
  r.check("同一毫秒的记录都在", Store.list("tasks").some((x) => x.id === "r02") && Store.list("tasks").some((x) => x.id === "r03"));
  r.check("游标带上了 id", pages[1].id === "r02" && pages[1].ts === remote[2].updatedAt);
  r.check("同步时间取服务端时间", Store.meta.lastSyncAt === 5000);
  r.check("返回值带页数", res.pages === 4 && res.changed === 10);

  // 第二轮：上次已同步到 5000，服务端没有新记录，应当只发一页空结果
  pages.length = 0;
  const res2 = await Store.sync();
  r.check("无新数据时只拉一页", pages.length === 1 && pages[0].n === 0);
  r.check("无新数据时 changed 为 0", res2.changed === 0);

  // 旧服务端不带 paged 支持时，按全量一次返回也能落地
  global.fetch = function (url, opt) {
    const body = JSON.parse(opt.body);
    if (!body.pull) return Promise.resolve(okResp({ records: [], serverTime: 6000 }));
    return Promise.resolve(okResp({ records: remote, serverTime: 6000, nextCursor: null }));
  };
  Store.meta.lastSyncAt = 0;
  Store.db.tasks = [];
  const res3 = await Store.sync();
  r.check("老服务端一次返回全部也能落地", Store.list("tasks").length === 10 && res3.pages === 1);

  r.finish("sync-pages");
})();