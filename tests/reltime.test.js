// relTime 跨年口径与提示音回归
const { setup, reporter } = require("./helpers");
const { U } = setup();
const { check, finish } = reporter();

check("5 分钟前显示分钟前", U.relTime(Date.now() - 300000).indexOf("分钟前") >= 0);

const tenAgo = Date.now() - 10 * 86400 * 1000;
const sameYear = U.relTime(tenAgo);
check("同年超 7 天不带年份", !/^\d{4}\//.test(sameYear) && sameYear.indexOf("/") >= 0);

const lastYear = new Date(new Date().getFullYear() - 1, 5, 1).getTime();
const cross = U.relTime(lastYear);
check("跨年日期带年份", cross.indexOf(String(new Date().getFullYear() - 1)) === 0);

U.beep();
U.beep();
check("beep 连续调用不抛异常", true);

finish("reltime");
