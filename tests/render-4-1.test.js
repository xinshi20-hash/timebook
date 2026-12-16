// 投资表与时间规划视图渲染回归
const { setup, reporter } = require("./helpers");
const { U, Store, V } = setup();
const { check, finish } = reporter();

const today = U.todayStr();
Store.add("invests", { date: today, name: "测试股票", code: "T001", type: "stock", side: "buy", shares: 100, price: 10, fee: 0, accountId: "", createdAt: 1 });
Store.add("invests", { date: today, name: "测试股票", code: "T001", type: "stock", side: "sell", shares: 50, price: 15, fee: 0, accountId: "", createdAt: 2 });
Store.add("invests", { date: today, name: "测试股票", code: "T001", type: "stock", side: "buy", shares: 50, price: 12, fee: 0, accountId: "", createdAt: 3 });
/* 1.2.97 起时间块并入待办：这里改成一条带起止时间的待办，验证它会落到时间轴上 */
Store.add("tasks", { title: "夜班", date: today, time: "23:00", endTime: "23:45", pri: 0, show: ["cal", "stats"], status: "todo" });

V.state.ledgerTab = "invests";
const investHtml = V.ledger();
check("投资表含已实现列头", investHtml.includes("已实现"));
check("投资表含累计已实现盈亏", investHtml.includes("累计已实现盈亏"));
check("已实现盈亏为 250.00", investHtml.includes("250.00"));

const planHtml = V.plan();
check("时间轴渲染带起止时间的待办标题", planHtml.includes("夜班"));
check("时间轴标出待办的结束时间", planHtml.includes("23:45"));

finish("render-4-1");
