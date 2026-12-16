/* lunar.js —— 公历转农历（离线，1900–2100），不依赖网络 */
(function () {
  /* 每年一位：高 16 位存平月大小，低 4 位存闰月，0x10000 标记闰月大月 */
  var lunarInfo = [
    0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
    0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
    0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
    0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
    0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
    0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
    0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
    0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
    0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
    0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
    0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
    0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
    0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
    0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
    0x0d520
  ];

  var MONTH_CN = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "冬", "腊"];
  var DAY_CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

  function leapMonth(y) { return lunarInfo[y - 1900] & 0xf; }
  function leapDays(y) {
    if (!leapMonth(y)) return 0;
    return (lunarInfo[y - 1900] & 0x10000) ? 30 : 29;
  }
  function monthDays(y, m) {
    return (lunarInfo[y - 1900] & (0x10000 >> m)) ? 30 : 29;
  }
  function yearDays(y) {
    var sum = 348;
    for (var i = 0x8000; i > 0x8; i >>= 1) { if (lunarInfo[y - 1900] & i) sum++; }
    return sum + leapDays(y);
  }

  function dayName(d) {
    if (d === 10) return "初十";
    if (d < 10) return "初" + DAY_CN[d - 1];
    if (d === 20) return "二十";
    if (d < 20) return "十" + DAY_CN[d - 11];
    if (d === 30) return "三十";
    return "廿" + DAY_CN[d - 21];
  }

  /* dateStr: YYYY-MM-DD；返回农历对象，范围外返回 null */
  function toLunar(dateStr) {
    var parts = (dateStr || "").split("-");
    if (parts.length !== 3) return null;
    var y = +parts[0], m = +parts[1], d = +parts[2];
    if (y < 1900 || y > 2100) return null;

    var base = Date.UTC(1900, 0, 31); /* 1900 年正月初一 */
    var target = Date.UTC(y, m - 1, d);
    var offset = Math.round((target - base) / 86400000);
    if (offset < 0) return null;

    var ly = 1900, dayOfYear;
    while (ly < 2101 && offset >= yearDays(ly)) {
      offset -= yearDays(ly);
      ly++;
    }
    var leap = leapMonth(ly);
    var isLeap = false;
    var lm = 1;
    for (lm = 1; lm <= 12; lm++) {
      var md = monthDays(ly, lm);
      if (offset < md) break;
      offset -= md;
      if (lm === leap) {
        var ld = leapDays(ly);
        if (offset < ld) { isLeap = true; break; }
        offset -= ld;
      }
    }
    var day = offset + 1;
    var monthName = (isLeap ? "闰" : "") + MONTH_CN[lm - 1] + "月";
    return {
      year: ly, month: lm, day: day, leap: isLeap,
      monthName: monthName, dayName: dayName(day),
      /* 初一显示月名，其余显示日名，便于格子里缩成一行 */
      label: day === 1 ? monthName : dayName(day)
    };
  }

  /* 反查：农历年月日（可指定是否闰月）→ 公历日期字符串。
     走的是同一张表，和 toLunar 互为逆运算，范围外返回空串 */
  function lunarToSolar(ly, lm, ld, isLeap) {
    ly = +ly; lm = +lm; ld = +ld;
    if (!ly || !lm || !ld) return "";
    if (ly < 1900 || ly > 2100 || lm < 1 || lm > 12 || ld < 1 || ld > 30) return "";
    var offset = 0;
    for (var y = 1900; y < ly; y++) offset += yearDays(y);
    var leap = leapMonth(ly);
    for (var m = 1; m < lm; m++) {
      offset += monthDays(ly, m);
      if (leap === m) offset += leapDays(ly);
    }
    /* 闰月要排在它前面那个同名平月之后 */
    if (isLeap && leap === lm) offset += monthDays(ly, lm);
    offset += ld - 1;
    var t = Date.UTC(1900, 0, 31) + offset * 86400000;
    var d = new Date(t);
    var mm = d.getUTCMonth() + 1, dd = d.getUTCDate();
    return d.getUTCFullYear() + "-" + (mm < 10 ? "0" + mm : mm) + "-" + (dd < 10 ? "0" + dd : dd);
  }

  window.Lunar = {
    toLunar: toLunar,
    toSolar: lunarToSolar,
    meta: {
      name: "农历换算表",
      source: "内置农历数据表（1900–2100 年每月大小月与闰月编码）",
      range: "1900-01-01 至 2100-12-31",
      builtAt: "2026-12-01",
      expire: "2100-12-31",
      online: false
    }
  };
})();
