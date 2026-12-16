// 同步删除传播与冲突复活（以最新编辑为准）回归
const { setup, reporter } = require("./helpers");
const { U, Store } = setup();
const { check, finish } = reporter();

// 场景 A：本地不存在的纯墓碑，不落库、不堆积
Store.purge();
Store.applyRecords([{ id: "ghost1", kind: "task", deleted: true, updatedAt: 200, title: "幽灵" }]);
check("空库收到纯墓碑不落库", Store.find("tasks", "ghost1") === null);
check("空库 list 不含墓碑", Store.list("tasks").length === 0);

// 场景 B：本地已有记录，远端墓碑（更晚 updatedAt）覆盖后删除
const t = Store.add("tasks", { title: "待删事项", date: U.todayStr() });
const localTs = t.updatedAt;
Store.applyRecords([{ id: t.id, kind: "task", deleted: true, updatedAt: localTs + 1000, title: "待删事项" }]);
const after = Store.find("tasks", t.id);
check("已有记录被墓碑标记 deleted", !!after && after.deleted === true);
check("list 过滤已删除记录", Store.list("tasks").length === 0);

// 场景 C：正常新增记录正常落地
Store.purge();
Store.applyRecords([{ id: "new1", kind: "task", deleted: false, updatedAt: 300, title: "正常事项" }]);
check("正常新增记录落地", Store.find("tasks", "new1") !== null);
check("正常记录进入 list", Store.list("tasks").length === 1);

// 场景 D：删除之后的更晚编辑，复活记录（最新编辑为准）
Store.purge();
const d = Store.add("tasks", { title: "先后删", date: U.todayStr() });
const base = d.updatedAt;
Store.applyRecords([{ id: d.id, kind: "task", deleted: true, updatedAt: base + 1000, title: "先后删" }]);
Store.applyRecords([{ id: d.id, kind: "task", deleted: false, updatedAt: base + 2000, title: "改回的内容" }]);
const revived = Store.find("tasks", d.id);
check("晚于删除的编辑复活记录", !!revived && revived.deleted !== true && revived.title === "改回的内容");
check("复活后进入 list", Store.list("tasks").length === 1);

// 场景 E：旧编辑不能覆盖更晚的删除墓碑
Store.purge();
const e = Store.add("tasks", { title: "勿复活", date: U.todayStr() });
const baseE = e.updatedAt;
Store.applyRecords([{ id: e.id, kind: "task", deleted: true, updatedAt: baseE + 1000, title: "勿复活" }]);
Store.applyRecords([{ id: e.id, kind: "task", deleted: false, updatedAt: baseE + 500, title: "旧编辑" }]);
const still = Store.find("tasks", e.id);
check("旧编辑不覆盖新墓碑", !!still && still.deleted === true);
check("被墓碑记录不进 list", Store.list("tasks").length === 0);

finish("sync-delete");
