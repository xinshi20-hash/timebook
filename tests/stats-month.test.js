// 统计页月度趋势的口径回归：体重按天取最后一条、睡眠跨夜累加、月份切换
const { setup, reporter } = require("./helpers");
const { Store, V } = setup();
const r = reporter();

// 12/4 记了两次，应取晚上那条 65.6
Store.add("weights", { date: "2026-12-04", kg: 66.0, note: "早上" });
Store.add("weights", { date: "2026-12-04", kg: 65.6, note: "晚上" });
Store.add("weights", { date: "2026-12-01", kg: 66.4, note: "" });
Store.add("weights", { date: "2026-12-02", kg: 66.2, note: "" });
Store.add("weights", { date: "2026-12-03", kg: 65.9, note: "" });
Store.add("weights", { date: "2026-12-05", kg: 65.8, note: "" });

// 12/2 两段睡眠：23:30→07:10 共 460 分，13:00→13:40 共 40 分，合计 500 分 = 8.3 小时
Store.add("sleeps", { date: "2026-12-02", start: "23:30", end: "07:10", note: "夜睡" });
Store.add("sleeps", { date: "2026-12-02", start: "13:00", end: "13:40", note: "午睡" });

V.state.statsMonth = "2026-12";
const html = V.stats();

r.check("体重按天去重取最后一条", html.indexOf("平均 66.0 kg · 5 天") >= 0);
r.check("睡眠跨夜并按天累加多段", html.indexOf("平均 8.3 小时 · 1 天") >= 0);
r.check("本月画出两张图", html.indexOf('id="chart-weight"') >= 0 && html.indexOf('id="chart-sleep"') >= 0);
r.check("当前月禁用下个月按钮", html.indexOf('aria-label="下个月" disabled') >= 0);
r.check("月份标题正确", html.indexOf("2026 年 12 月") >= 0);

V.state.statsMonth = "2026-11";
const nov = V.stats();
r.check("空月份不画图，用文字占位", nov.indexOf("这个月还没有记录") >= 0 && nov.indexOf('id="chart-weight"') < 0);
r.check("历史月份可以往后翻", nov.indexOf('aria-label="下个月" disabled') < 0);

V.state.statsMonth = "2026-01";
const jan = V.stats();
r.check("跨年月份标题正确", jan.indexOf("2026 年 1 月") >= 0);

// 翻月边界：从当前月往前翻应当成功，往后翻不能超过当前月
V.state.statsMonth = "";
r.check("从当前月往前翻成功", V.statsShift(-1) === true && V.statsMonth() < new Date().toISOString().slice(0, 7));
r.check("从当前月往后翻被拦住", V.statsShift(1) === true && V.statsShift(1) === false);

r.finish("stats-month");