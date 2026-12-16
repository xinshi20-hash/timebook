// shortDate 跨年口径回归
const { setup, reporter } = require("./helpers");
const { U } = setup();
const { check, finish } = reporter();

const now = new Date();
const sameYear = now.getFullYear() + "-06-15";
const lastYear = (now.getFullYear() - 1) + "-12-20";

const same = U.shortDate(sameYear);
const cross = U.shortDate(lastYear);
check("同年短日期不带年份", !same.includes(String(now.getFullYear())) && same === "6月15日");
check("跨年日期带年份", cross.startsWith(String(now.getFullYear() - 1)) && cross.includes("12月20日"));
check("空值返回空串", U.shortDate("") === "");

finish("datelabel");
