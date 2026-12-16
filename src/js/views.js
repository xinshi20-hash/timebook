/* views.js —— 各页面渲染 */
(function () {
  const V = {};

  V.state = {
    /* 首屏落到哪个页面由设置决定，默认还是日历 */
    view: (function () {
      const want = String(Store.settings.homeView || "calendar");
      const ok = { record: 1, calendar: 1, board: 1, gantt: 1, stats: 1 };
      return ok[want] ? want : "calendar";
    })(),
    trashOpen: false,
    calY: new Date().getFullYear(),
    calM: new Date().getMonth(),
    calSel: U.todayStr(),
    planDate: U.todayStr(),
    taskFilter: "open",
    taskList: "",
    taskOpenList: "",
    receipt: false,
    taskTab: "tasks",
    courseOffset: 0,
    /* 折叠状态落在设置里，重开应用还保持上次收起的那些 */
    secCollapse: (function () {
      const base = { sync: true, update: true, backup: true, about: true };
      let saved = null;
      try {
        const raw = Store.settings.secCollapse;
        saved = typeof raw === "string" ? JSON.parse(raw) : raw;
      } catch (e) { saved = null; }
      if (saved && typeof saved === "object") {
        Object.keys(saved).forEach(function (k) { base[k] = !!saved[k]; });
      }
      return base;
    })(),
    ganttSpan: 14,
    ganttStart: "",
    calMode: "month",
    calDir: "none",
    taskView: "list",
    weekOffset: 0,
    showLunar: false,
    showHistory: false,
    noteSearch: "",
    statsMonth: "",
  };

  /* 通用折叠区：和设置页同一套状态（V.state.secCollapse）+ 同一个点击动作（toggle-sec）
     用法：const f = V.foldHead("stats-kpi", "本周概览"); html += f.open + 内容 + f.close;
     用 sec-block 而不是 card，避免把已有卡片再套一层卡片边框 */
  V.foldHead = function (key, title, right) {
    const collapsed = V.state.secCollapse[key] ? " sec-collapsed" : "";
    return {
      open:
        '<div class="sec-block' + collapsed + '" data-sec="' + key + '">' +
        '<div class="sec-head" data-act="toggle-sec" data-sec="' + key + '">' +
        '<span class="sec-arrow"></span><h3>' + title + "</h3>" +
        '<span style="flex:1"></span>' + (right || "") + "</div>" +
        '<div class="sec-body">',
      close: "</div></div>",
    };
  };

  /* 全站统一 20 色板，来自 util.js */
  const COLORS = U.PALETTE.map(function (p) { return { v: p.k, t: p.t }; });

  /* 主题色（纸色 + 强调色），深浅两套。
     「素纸」已从可选列表拿掉：它就是最早的米白纸底，和其余五套放在一起显得没上色。
     老用户存着 warm 的，toneOf 会落到第一套「陶土」，不报错。 */
  const TONES = [
    { v: "clay", t: "陶土", c: "#9E5A36" },
    { v: "teal", t: "青瓷", c: "#35766B" },
    { v: "rose", t: "樱粉", c: "#A84F5F" },
    { v: "violet", t: "雾紫", c: "#7260A6" },
    { v: "forest", t: "松绿", c: "#577344" },
  ];

  function toneOf(v) {
    for (let i = 0; i < TONES.length; i++) {
      if (TONES[i].v === v) return v;
    }
    return "clay";
  }

  function weekNo(dateStr) {
    const d = U.parseYMD(dateStr) || new Date();
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = (t.getDay() + 6) % 7;
    t.setDate(t.getDate() - day + 3);
    const first = new Date(t.getFullYear(), 0, 4);
    const diff = (t - first) / 86400000;
    return 1 + Math.round((diff - 3 + ((first.getDay() + 6) % 7)) / 7);
  }

  function annivInfo(a) {
    const today = U.todayStr();
    const md = String(a.date || "").slice(5);
    let next = a.date;
    const L = window.Lunar;
    if (a.yearly && a.lunar && L && L.toSolar && L.toLunar) {
      /* 农历生日按农历月日过，对应的公历日期每年都在挪，所以要反查 */
      const base = L.toLunar(a.date);
      const tl = L.toLunar(today);
      if (base && tl) {
        next = L.toSolar(tl.year, base.month, base.day, base.leap) || a.date;
        if (U.diffDays(next, today) < 0) {
          next = L.toSolar(tl.year + 1, base.month, base.day, base.leap) || next;
        }
      }
    } else if (a.yearly) {
      const y = new Date().getFullYear();
      next = y + "-" + md;
      if (U.diffDays(next, today) < 0) next = y + 1 + "-" + md;
    }
    const days = U.diffDays(next, today);
    const passed = U.diffDays(today, a.date);
    return { next: next, days: days, passed: passed };
  }

  /* 两个日期之间差几年几个月，按日历逐月退，不用 365/30 硬除 */
  function spanYMD(from, to) {
    const a = new Date(from + "T00:00:00");
    const b = new Date(to + "T00:00:00");
    if (!(a < b)) return { y: 0, m: 0, d: 0 };
    let y = b.getFullYear() - a.getFullYear();
    let m = b.getMonth() - a.getMonth();
    let d = b.getDate() - a.getDate();
    if (d < 0) {
      m -= 1;
      d += new Date(b.getFullYear(), b.getMonth(), 0).getDate();
    }
    if (m < 0) { y -= 1; m += 12; }
    return { y: y, m: m, d: d };
  }

  /* 每年循环的条目补上「第 N 年」：起点年份取自记录里的 date，
     起点如果就是下一次（新录入的节日），N 会算成 1，也就等于「第 1 次」 */
  function annivYearTag(a, next) {
    if (!a.yearly) return "";
    const L = window.Lunar;
    if (a.lunar && L && L.toLunar) {
      const s0 = L.toLunar(a.date), s1 = L.toLunar(next);
      if (s0 && s1 && s1.year >= s0.year) return " · 第 " + (s1.year - s0.year + 1) + " 年";
      return "";
    }
    const sy = Number(String(a.date || "").slice(0, 4));
    const ny = Number(String(next || "").slice(0, 4));
    if (!sy || !ny || ny < sy) return "";
    return " · 第 " + (ny - sy + 1) + " 年";
  }

  function annivText(a) {
    const info = annivInfo(a);
    const today = U.todayStr();
    if (a.mode === "up") {
      const n = info.passed;
      const sub = a.yearly ? "距下次 " + info.days + " 天" : U.cnDate(a.date);
      if (n < 0) return { big: Math.abs(n), unit: "天后开始", sub: sub };
      /* 累计型过了一年就按「几年几个月」说，位数太长读不出来 */
      const s = spanYMD(a.date, today);
      if (s.y >= 1) return { big: s.y, unit: "年" + (s.m ? " " + s.m + " 个月" : ""), sub: sub };
      if (n >= 31) return { big: s.m, unit: "个月" + (s.d ? " " + s.d + " 天" : ""), sub: sub };
      return { big: n, unit: "天", sub: sub };
    }
    const tag = annivYearTag(a, info.next);
    if (info.days === 0) return { big: "今天", unit: "", sub: U.cnDate(info.next) + tag };
    // 不按年循环且日期已过：显示「已过多少天」，不再出现负数
    if (info.days < 0) return { big: Math.abs(info.days), unit: "天前", sub: U.cnDate(a.date) + tag };
    if (info.days === 1) return { big: "明天", unit: "", sub: U.cnDate(info.next) + tag };
    const s = spanYMD(today, info.next);
    const tail = U.cnDate(info.next) + tag;
    if (s.y >= 1) return { big: s.y, unit: "年" + (s.m ? " " + s.m + " 个月" : ""), sub: tail };
    if (info.days > 30) return { big: s.m, unit: "个月" + (s.d ? " " + s.d + " 天" : ""), sub: tail };
    return { big: info.days, unit: "天后", sub: tail };
  }

  /* 色条不再靠手选：累计型用鸢尾紫，生日用莓果粉，其余倒计时用主题绿。
     accent / cat-accent 都是历史默认值，一并交给类型配色；用户挑过别的颜色才算自定义 */
  function annivTone(a) {
    const c = String(a.color || "");
    if (c && c !== "accent" && c !== "cat-accent") return "var(--" + c + ")";
    if ((a.mode || "down") === "up") return "var(--d-iris)";
    if (/生日/.test(a.title || "")) return "var(--d-berry)";
    return "var(--accent)";
  }

  /* 展示位置：没设过的老记录一律全显示；设过就只出现在勾选的位置。
     清单里的单品不看自己的 show，由清单本身决定 */
  function shownIn(rec, where) {
    const s = rec && rec.show;
    if (!Array.isArray(s) || !s.length) return true;
    return s.indexOf(where) >= 0;
  }

  /* 统计口径：show 里没勾「统计」，或单独标了 countStats:false，都不进统计图表与均值。
     老记录没有这两个字段，一律照旧算进去 */
  function inStats(rec) {
    if (rec && rec.countStats === false) return false;
    return shownIn(rec, "stats");
  }

  function tasksOn(dateStr) {
    return Store.list("tasks")
      .filter((t) => (t.date || "") === dateStr && (taskListId(t) || shownIn(t, "cal")))
      .sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));
  }

  function annivOn(dateStr) {
    return Store.list("anniv").filter((a) => {
      if (a.yearly) return String(a.date).slice(5) === dateStr.slice(5);
      return a.date === dateStr;
    });
  }

  /* ---------- 课程表 ---------- */
  function weekdayNo(dateStr) {
    const d = U.parseYMD(dateStr) || new Date();
    return ((d.getDay() + 6) % 7) + 1;
  }

  function weekOf(dateStr) {
    const start = Store.settings.termStart || U.todayStr();
    const diff = U.diffDays(dateStr, start);
    return Math.floor(diff / 7) + 1;
  }

  function courseInWeek(c, week) {
    const from = c.fromWeek || 1;
    const to = c.toWeek || Store.settings.totalWeeks || 20;
    if (week < from || week > to) return false;
    if (c.weekType === "odd") return week % 2 === 1;
    if (c.weekType === "even") return week % 2 === 0;
    return true;
  }

  function periodOf(n) {
    const ps = Store.settings.periods || [];
    return ps.find((p) => p.n === n) || { n: n, start: "", end: "" };
  }

  /* 节次文字：作息里给了名字就用名字（如「课后服务」），否则「第 N 节」 */
  function periodLabel(n) {
    const p = periodOf(n);
    return p.name ? U.esc(p.name) : "第 " + n + " 节";
  }

  function weekTypeText(c) {
    if (c.weekType === "odd") return "单周";
    if (c.weekType === "even") return "双周";
    return "每周";
  }

  /* 单双周与起止周压成一小行字，只在不是「每周、整学期」时才出现 */
  function sheetWeekTag(c, total) {
    const from = c.fromWeek || 1;
    const to = c.toWeek || total;
    const parts = [];
    if (c.weekType === "odd") parts.push("单周");
    else if (c.weekType === "even") parts.push("双周");
    if (from > 1 || to < total) parts.push(from + "–" + to + "周");
    return parts.join(" ");
  }

  /* 打印用整张课表：一张纸说清整个学期，横版 1200px 宽，外层等比缩放 */
  function courseSheetHtml() {
    const total = Store.settings.totalWeeks || 20;
    const curWeek = U.clamp(weekOf(U.todayStr()), 1, total);
    const start = Store.settings.termStart || U.todayStr();
    const end = U.addDays(start, total * 7 - 1);
    const periods = Store.settings.periods || [];
    const courses = Store.list("courses");

    /* 只印真正排了课的星期，省出来的宽度给课程名 */
    let wds = [];
    for (let wd = 1; wd <= 7; wd++) {
      if (courses.some(function (c) { return c.weekday === wd; })) wds.push(wd);
    }
    if (!wds.length) wds = [1, 2, 3, 4, 5];

    let h = '<div class="sh-top">';
    h += "<h1>课 表</h1>";
    h += '<span class="wk">第 ' + curWeek + " 周 · " + (curWeek % 2 ? "单周" : "双周") + "</span>";
    h += '<span class="meta">学期 ' + U.shortDate(start) + " 至 " + U.shortDate(end) +
      " · 共 " + total + " 周<br>共 " + courses.length + " 门课 · 生成于 " + U.todayStr() + "</span>";
    h += "</div>";

    const cols = "86px " + wds.map(function () { return "1fr"; }).join(" ");
    h += '<div class="sh-grid" style="grid-template-columns:' + cols + '">';
    h += '<div class="sh-g"><b>节次</b></div>';
    wds.forEach(function (wd) {
      h += '<div class="sh-g"><b>' + U.WEEK[wd % 7] + "</b></div>";
    });

    periods.forEach(function (p) {
      h += '<div class="sh-t"><b>' + (p.name ? U.esc(p.name) : "第 " + p.n + " 节") + "</b>" +
        "<span>" + U.esc(p.start) + "</span><span>" + U.esc(p.end) + "</span></div>";
      wds.forEach(function (wd) {
        h += '<div class="sh-cell">';
        courses
          .filter(function (c) { return c.weekday === wd && c.period === p.n; })
          .forEach(function (c) {
            const meta = [];
            if (c.teacher) meta.push(U.esc(c.teacher));
            if (c.room) meta.push(U.esc(c.room));
            const tag = sheetWeekTag(c, total);
            let t = c.customStart ? U.esc(c.customStart + "–" + c.customEnd) : "";
            if (tag) t = t ? t + " · " + tag : tag;
            h += '<div class="sh-cc bg-' + (c.color || "cat-accent") + '">';
            h += "<b>" + U.esc(c.name) + "</b>";
            if (meta.length) h += "<i>" + meta.join(" · ") + "</i>";
            if (t) h += "<i>" + t + "</i>";
            h += "</div>";
          });
        h += "</div>";
      });
    });
    h += "</div>";

    /* 图例只列实际用到的科目 */
    const seen = {};
    const legend = [];
    courses.forEach(function (c) {
      const key = (c.color || "cat-accent") + "|" + c.name;
      if (seen[key]) return;
      seen[key] = true;
      legend.push({ name: c.name, color: c.color || "cat-accent" });
    });
    h += '<div class="sh-foot"><div class="sh-lg">';
    legend.forEach(function (o) {
      h += '<span><i class="bg-' + o.color + '"></i>' + U.esc(o.name) + "</span>";
    });
    h += "</div>";
    h += '<div class="sh-note">单周 / 双周、起止周已标在格子里<br>周次按学期起始日 ' + U.shortDate(start) + " 推算</div>";
    h += "</div>";
    return h;
  }

  /* 取课程块实际色值：和屏幕上 .sh-cc.bg-* 用的是同一组变量 */
  function sheetColor(key) {
    const k = key === "cat-accent" ? "accent" : key;
    const v = getComputedStyle(document.documentElement).getPropertyValue("--d-" + k).trim();
    return v || "#586D7F";
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* 中文按字折行，供 canvas 里画课程名用 */
  function wrapLines(ctx, text, maxW, maxLines) {
    const chars = String(text).split("");
    const lines = [];
    let cur = "";
    for (let i = 0; i < chars.length; i++) {
      const t = cur + chars[i];
      if (cur && ctx.measureText(t).width > maxW) {
        lines.push(cur);
        cur = chars[i];
        if (lines.length >= maxLines) { cur = ""; break; }
      } else {
        cur = t;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines) {
      const joined = lines.join("");
      if (joined.length < String(text).length) lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
    }
    return lines;
  }

  /* 整张课表导出为 PNG（dataURL）：给「打印」按钮存进相册用。
     版面按 1200 逻辑宽 × 2 倍分辨率绘制，比屏幕截图更清晰。 */
  function sheetPng() {
    const total = Store.settings.totalWeeks || 20;
    const curWeek = U.clamp(weekOf(U.todayStr()), 1, total);
    const start = Store.settings.termStart || U.todayStr();
    const end = U.addDays(start, total * 7 - 1);
    const periods = Store.settings.periods || [];
    const courses = Store.list("courses");
    if (!courses.length) return "";

    let wds = [];
    for (let wd = 1; wd <= 7; wd++) {
      if (courses.some(function (c) { return c.weekday === wd; })) wds.push(wd);
    }
    if (!wds.length) wds = [1, 2, 3, 4, 5];

    const seen = {};
    const legend = [];
    courses.forEach(function (c) {
      const key = (c.color || "cat-accent") + "|" + c.name;
      if (seen[key]) return;
      seen[key] = 1;
      legend.push({ name: c.name, color: c.color || "cat-accent" });
    });

    const DPR = 2;
    const W = 1200;
    const PADL = 17, PADR = 17, PADT = 15;
    const LW = 86, GH = 28, RH = 47, HEAD = 64;
    const gridW = W - PADL - PADR;
    const colW = (gridW - LW) / wds.length;
    const FONT = '"PingFang SC","Microsoft YaHei",system-ui,-apple-system,sans-serif';

    /* 先量图例占几行 */
    const probe = document.createElement("canvas").getContext("2d");
    probe.font = "13px " + FONT;
    let lx = 0, lgRows = 1;
    legend.forEach(function (o) {
      const w = 9 + 5 + probe.measureText(o.name).width + 16;
      if (lx > 0 && lx + w > gridW) { lgRows++; lx = 0; }
      lx += w;
    });

    const tableTop = PADT + HEAD;
    const tableH = GH + periods.length * RH;
    const lgTop = tableTop + tableH + 12;
    const H = lgTop + lgRows * 18 + 26;

    const cv = document.createElement("canvas");
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    const ctx = cv.getContext("2d");
    ctx.scale(DPR, DPR);

    /* 纸底 */
    ctx.fillStyle = "#FFFDF8";
    ctx.fillRect(0, 0, W, H);

    /* 标题区 */
    ctx.fillStyle = "#2C2A26";
    ctx.font = "600 26px " + FONT;
    ctx.textBaseline = "alphabetic";
    ctx.fillText("课 表", PADL, PADT + 26);
    ctx.font = "600 15px " + FONT;
    ctx.fillStyle = "#57524A";
    ctx.fillText("第 " + curWeek + " 周 · " + (curWeek % 2 ? "单周" : "双周"), PADL + 86, PADT + 25);

    ctx.font = "11.5px " + FONT;
    ctx.fillStyle = "#57524A";
    ctx.textAlign = "right";
    ctx.fillText("学期 " + U.shortDate(start) + " 至 " + U.shortDate(end) + " · 共 " + total + " 周", W - PADR, PADT + 13);
    ctx.fillText("共 " + courses.length + " 门课 · 生成于 " + U.todayStr(), W - PADR, PADT + 31);
    ctx.textAlign = "left";

    /* 表格线 */
    const tableR = PADL + gridW;
    ctx.strokeStyle = "#E4DDCD";
    ctx.lineWidth = 1;
    for (let r = 0; r <= periods.length + 1; r++) {
      const y = tableTop + GH + (r - 1) * RH + (r === 0 ? 0 : 0);
      const yy = r === 0 ? tableTop : tableTop + GH + (r - 1) * RH;
      ctx.beginPath();
      ctx.moveTo(PADL, Math.round(yy) + 0.5);
      ctx.lineTo(tableR, Math.round(yy) + 0.5);
      ctx.stroke();
    }
    for (let c = 0; c <= wds.length + 1; c++) {
      const x = c === 0 ? PADL : PADL + LW + (c - 1) * colW;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, tableTop);
      ctx.lineTo(Math.round(x) + 0.5, tableTop + tableH);
      ctx.stroke();
    }

    /* 星期表头 */
    ctx.font = "600 13px " + FONT;
    ctx.fillStyle = "#2C2A26";
    ctx.textAlign = "center";
    ctx.fillText("节次", PADL + LW / 2, tableTop + 19);
    wds.forEach(function (wd, i) {
      ctx.fillText(U.WEEK[wd % 7], PADL + LW + colW * (i + 0.5), tableTop + 19);
    });
    ctx.textAlign = "left";

    /* 逐行画节次与课程块 */
    periods.forEach(function (p, ri) {
      const rowTop = tableTop + GH + ri * RH;
      ctx.textAlign = "center";
      ctx.fillStyle = "#2C2A26";
      ctx.font = "600 12px " + FONT;
      ctx.fillText(p.name ? p.name : "第 " + p.n + " 节", PADL + LW / 2, rowTop + 19);
      ctx.fillStyle = "#8B8478";
      ctx.font = "10px " + FONT;
      ctx.fillText(p.start, PADL + LW / 2, rowTop + 33);
      ctx.fillText(p.end, PADL + LW / 2, rowTop + 44);
      ctx.textAlign = "left";

      wds.forEach(function (wd, ci) {
        const list = courses.filter(function (c) { return c.weekday === wd && c.period === p.n; });
        if (!list.length) return;
        const cellX = PADL + LW + ci * colW;
        const bh = (RH - 4) / list.length;
        list.forEach(function (c, k) {
          const bx = cellX + 2;
          const by = rowTop + 2 + k * bh;
          const bw = colW - 4;
          ctx.fillStyle = sheetColor(c.color || "cat-accent");
          roundRect(ctx, bx, by, bw, bh - 1, 7);
          ctx.fill();

          const innerW = bw - 10;
          ctx.save();
          ctx.beginPath();
          ctx.rect(bx + 3, by, innerW + 4, bh);
          ctx.clip();

          let ty = by + 13;
          ctx.fillStyle = "#FFFFFF";
          ctx.font = "600 11.5px " + FONT;
          wrapLines(ctx, c.name, innerW, 2).forEach(function (ln) {
            ctx.fillText(ln, bx + 5, ty);
            ty += 13;
          });
          const meta = [];
          if (c.teacher) meta.push(c.teacher);
          if (c.room) meta.push(c.room);
          if (meta.length) {
            ctx.fillStyle = "rgba(255,255,255,.80)";
            ctx.font = "9px " + FONT;
            ctx.fillText(meta.join(" · "), bx + 5, ty);
            ty += 11;
          }
          const tag = sheetWeekTag(c, total);
          let t = c.customStart ? c.customStart + "–" + c.customEnd : "";
          if (tag) t = t ? t + " · " + tag : tag;
          if (t) {
            ctx.fillStyle = "rgba(255,255,255,.80)";
            ctx.font = "9px " + FONT;
            ctx.fillText(t, bx + 5, ty);
          }
          ctx.restore();
        });
      });
    });

    /* 图例 */
    let gx = PADL, gy = lgTop;
    ctx.font = "13px " + FONT;
    legend.forEach(function (o) {
      const tw = ctx.measureText(o.name).width;
      const w = 9 + 5 + tw + 16;
      if (gx > PADL && gx - PADL + w > gridW) { gx = PADL; gy += 18; }
      ctx.fillStyle = sheetColor(o.color);
      roundRect(ctx, gx, gy - 8, 9, 9, 2);
      ctx.fill();
      ctx.fillStyle = "#57524A";
      ctx.fillText(o.name, gx + 14, gy);
      gx += w;
    });

    /* 右下角说明 */
    ctx.textAlign = "right";
    ctx.fillStyle = "#8B8478";
    ctx.font = "10px " + FONT;
    ctx.fillText("单周 / 双周、起止周已标在格子里 · 周次按学期起始日 " + U.shortDate(start) + " 推算", W - PADR, H - 8);
    ctx.textAlign = "left";

    return cv.toDataURL("image/png");
  }

  function coursesOn(dateStr) {
    const wd = weekdayNo(dateStr);
    const wk = weekOf(dateStr);
    return Store.list("courses").filter(function (x) {
      return x.weekday === wd && courseInWeek(x, wk);
    });
  }

  /* 当日账本流水 */
  function txnsOn(dateStr) {
    return Store.list("txns").filter((x) => x.date === dateStr)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  /* 当日记事：按更新/创建时间戳归属到当天 */
  function notesOn(dateStr) {
    return Store.list("notes").filter((n) => {
      const ts = n.updatedAt || n.createdAt || 0;
      if (!ts) return false;
      return U.fmtDate(new Date(ts)) === dateStr;
    });
  }

  /* 当日待办按是否归属清单拆分 */
  function plainTasksOn(dateStr) {
    return tasksOn(dateStr).filter((t) => !taskListId(t));
  }
  function listTasksOn(dateStr) {
    return tasksOn(dateStr).filter((t) => !!taskListId(t));
  }

  function checkEl(id, kind) {
    const done = !!Store.find(kind, id) && !!Store.find(kind, id).done;
    return '<button class="check' + (done ? " on" : "") + '" data-act="toggle-task" data-id="' + id + '">✓</button>';
  }

  /* ---------- 看板 / 甘特图 公共 ---------- */
  const BOARD_COLS = [
    { v: "todo", t: "待处理", c: "blue" },
    { v: "doing", t: "进行中", c: "gold" },
    { v: "done", t: "已完成", c: "green" },
  ];

  function taskStatus(t) {
    if (t.status === "todo" || t.status === "doing" || t.status === "done") return t.status;
    return t.done ? "done" : "todo";
  }

  function taskEnd(t) {
    if (t.endDate && t.date && t.endDate >= t.date) return t.endDate;
    return t.date || "";
  }


  /* ================= 日历 ================= */
  function calAnimClass() {
    const d = V.state.calDir;
    if (d === "next") return "cal-anim cal-dir-next";
    if (d === "prev") return "cal-anim cal-dir-prev";
    if (d === "fade") return "cal-anim";
    return "";
  }

  /* 顶部栏：年份标题（点开翻月菜单）+ 年/月/周/日标签 + 搜索 */
  function calTopbar() {
    const mode = V.state.calMode || "month";
    const opts = [["year", "年"], ["month", "月"], ["week", "周"], ["day", "日"]];
    const tabs = opts.map(function (o) {
      return '<button class="' + (mode === o[0] ? "on" : "") + '" data-act="cal-mode" data-v="' + o[0] + '">' + o[1] + "</button>";
    }).join("");
    let html = '<div class="cal-topbar">';
    html += '<div class="title-tabs">';
    html += '<button class="cal-title" data-act="cal-pick">' + V.state.calY + "年</button>";
    html += '<div class="cal-tabs">' + tabs + "</div>";
    html += '<div class="drop pick-drop" id="pickDrop" hidden>' +
      '<button data-act="cal-prev">上一月</button>' +
      '<button data-act="cal-next">下一月</button>' +
      '<button data-act="cal-today">回到今天</button></div>';
    html += "</div>";
    html += '<div class="cal-top-actions">';
    html += '<button class="icon-btn" data-act="cal-search" title="搜索">🔍</button>';
    html += "</div>";
    html += "</div>";
    return html;
  }

  V.calendar = function () {
    const m = V.state.calMode || "month";
    if (m === "month") return calTopbar() + monthView();
    if (m === "week") return calTopbar() + weekView();
    if (m === "year") return calTopbar() + yearView();
    if (m === "day" || m === "agenda") return calTopbar() + V.plan();
    const body = m === "tasks" ? V.tasks()
      : m === "notes" ? V.notes()
      : m === "anniv" ? V.anniv()
      : m === "ledger" ? V.ledger()
      : m === "lists" ? V.lists()
      : m === "timetable" ? courseTimetable()
      : monthView();
    /* 待办 / 记事 / 纪念日 / 账本 / 课表不是日历视图，不挂「年 月 周 日」那条横条 */
    return body;
  };

  /* 当天该在日历里出现的打卡：勾了「展示在 日历」且当天属于它的周期 */
  function habitsOnCal(date) {
    if (!V.habitShownIn) return [];
    const checks = Store.list("habitChecks");
    return Store.list("habits")
      .filter(function (h) { return V.habitShownIn(h, "cal") && V.habitDueOn(h, date); })
      .map(function (h) {
        const rec = checks.filter(function (c) { return c.habitId === h.id && c.date === date; })[0];
        const val = V.habitCheckVal ? V.habitCheckVal(rec) : null;
        return {
          h: h,
          on: !!rec,
          val: val,
          ok: V.habitGoalOk ? V.habitGoalOk(h, val) : false,
          mode: V.habitModeOf ? V.habitModeOf(h) : "check",
        };
      });
  }

  /* 当日条目：待办 / 清单 / 记事 / 课表 / 账本 / 纪念日，按月历摘要分组展示 */
  function dayDetailItems(date) {
    const plain = plainTasksOn(date);
    const lists = listTasksOn(date);
    const notes = notesOn(date);
    const cs = coursesOn(date).slice().sort(function (x, y) { return (x.period || 0) - (y.period || 0); });
    const txns = txnsOn(date);
    const as = annivOn(date);
    let html = "";

    const group = function (title, body) {
      if (!body) return "";
      return '<div class="ds-group"><div class="dg-title">' + title + "</div>" + body + "</div>";
    };

    /* 待办行：单行，勾选框 + 标题 + 右端「改 / 删」，行高压到一行文字的高度 */
    let pt = "";
    plain.forEach(function (t) {
      pt += '<div class="todo-line' + (t.done ? " done" : "") + '">' + checkEl(t.id, "tasks") + '<div class="t"><div class="ti">' + U.esc(t.title) + "</div>";
      if (t.time) pt += '<div class="meta">' + U.esc(t.time) + (t.endTime ? "–" + U.esc(t.endTime) : "") +
        (t.place ? " · " + U.esc(t.place) : "") + "</div>";
      pt += "</div>";
      pt += '<div class="acts"><button class="btn btn-sm btn-ghost" data-act="edit-task" data-id="' + t.id + '">改</button>';
      pt += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-task" data-id="' + t.id + '">删</button></div></div>';
    });
    html += group("待办", pt);

    /* 打卡：只列勾了「展示在 日历」的习惯；日/次周期每天都出现，月/年在当期第一天出现；
       记数值型显示数值与达标，点一下弹数字表单 */
    let ht = "";
    habitsOnCal(date).forEach(function (x) {
      const isVal = x.mode === "value";
      const good = isVal ? x.ok : x.on;
      const unit = V.habitTargetUnit ? V.habitTargetUnit(x.h) : "";
      const meta = isVal
        ? (x.val == null
          ? "未记录" + (unit ? "（" + U.esc(unit) + "）" : "")
          : V.habitNumText(x.val) + " " + U.esc(unit) + (x.ok ? " · 达标" : " · 未达标"))
        : U.esc(V.habitCycleLabel ? V.habitCycleLabel(x.h) : "") + " · 打卡";
      ht += '<div class="todo-line hb-line' + (good ? " done" : "") + '">' +
        '<button class="check' + (good ? " on" : "") + '" data-act="' + (isVal ? "edit-check" : "toggle-check") + '" data-id="' + x.h.id +
        '" data-date="' + date + '" aria-label="' + (isVal ? "填数值" : (x.on ? "取消打卡" : "打卡")) + '">' +
        (isVal && x.val == null ? "记" : "✓") + '</button>' +
        '<div class="t"><div class="ti">' + U.esc(x.h.name) + "</div>" +
        '<div class="meta">' + meta + "</div></div></div>";
    });
    html += group("打卡", ht);

    /* 清单行：一行代表一张清单本身，不再逐条列清单里的单品；
       勾选等于把这张清单全部标记完成，改动的是清单名与完成度 */
    let lt = "";
    const doneList = {};
    lists.forEach(function (t) {
      const lid = taskListId(t);
      if (!lid || doneList[lid]) return;
      doneList[lid] = true;
      const l = listById(lid);
      if (!shownIn(l, "cal")) return;
      const lname = l ? (l.name || l.title || "清单") : "清单";
      const own = Store.list("tasks").filter(function (x) { return x.listId === lid && !x.deleted; });
      const fin = own.filter(function (x) { return x.done; }).length;
      const all = own.length;
      lt += '<div class="todo-line list-line' + (all && fin >= all ? " done" : "") + '">';
      lt += '<button class="check' + (all && fin >= all ? " on" : "") + '" data-act="complete-list" data-l="' + lid + '">✓</button>';
      lt += '<div class="t"><div class="ti">' + U.esc(lname) + "</div>";
      lt += '<div class="meta">' + fin + "/" + all + " 项已完成</div></div>";
      lt += '<div class="acts"><button class="btn btn-sm btn-ghost" data-act="edit-list" data-id="' + lid + '">改</button>';
      lt += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-list" data-l="' + lid + '">删</button></div></div>';
    });
    html += group("清单", lt);

    let nt = "";
    notes.forEach(function (n) {
      nt += '<div class="note-line" data-act="edit-note" data-id="' + n.id + '"><div class="ti">' + U.esc(n.title || "无标题") + "</div>";
      if (n.content) nt += '<div class="meta">' + U.esc(n.content) + "</div>";
      nt += "</div>";
    });
    html += group("记事", nt);

    let ct = "";
    cs.forEach(function (c) {
      const pp = c.customStart ? { start: c.customStart, end: c.customEnd } : periodOf(c.period);
      ct += '<div class="agenda-item"><div class="agenda-time">' + U.esc(pp.start || "") + "<br>" + U.esc(pp.end || "") + "</div>";
      ct += '<div class="agenda-body" style="border-color:var(--' + (c.color || "cat-accent") + ')"><div class="ti">' + U.esc(c.name) + "</div>";
      const s = [];
      if (c.room) s.push(U.esc(c.room));
      if (c.teacher) s.push(U.esc(c.teacher));
      if (c.weekType && c.weekType !== "all") s.push(weekTypeText(c));
      if (s.length) ct += '<div class="sub">' + s.join(" · ") + "</div>";
      ct += '</div><button class="btn btn-sm btn-ghost" data-act="edit-course" data-id="' + c.id + '">改</button></div>';
    });
    html += group("课表", ct);

    let bt = "";
    txns.forEach(function (x) {
      const inc = x.dir === "income";
      const amt = (inc ? "+" : "-") + fmtMoney(x.amount);
      bt += '<div class="agenda-item"><div class="agenda-time ' + (inc ? "money-inc" : "money-exp") + '">' + amt + "</div>";
      bt += '<div class="agenda-body"><div class="ti">' + U.esc(x.category || (inc ? "收入" : "支出")) + "</div>";
      if (x.note) bt += '<div class="sub">' + U.esc(x.note) + "</div>";
      bt += '</div><button class="btn btn-sm btn-ghost" data-act="edit-txn" data-id="' + x.id + '">改</button></div>';
    });
    html += group("账本", bt);

    let at = "";
    as.forEach(function (a) {
      at += '<div class="focus-item"><span>' + U.esc(a.title) + "</span><b>" + (a.yearly ? "每年" : "") + "</b></div>";
    });
    html += group("纪念日", at);

    return html;
  }

  function dayHasAny(date) {
    return !!(plainTasksOn(date).length || listTasksOn(date).length || notesOn(date).length ||
      coursesOn(date).length || txnsOn(date).length || annivOn(date).length || habitsOnCal(date).length);
  }

  function inlineLunar(dateStr) {
    if (!window.Lunar || !dateStr) return "";
    const l = Lunar.toLunar(dateStr);
    return l ? l.label : "";
  }

  function monthView() {
    const y = V.state.calY;
    const m = V.state.calM;
    const first = new Date(y, m, 1);
    const startOffset = U.weekOff(y + "-" + U.pad(m + 1) + "-01");
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    const today = U.todayStr();
    const sel = V.state.calSel;

    let html = '<div class="cal-wrap ' + calAnimClass() + '">';
    html += '<div class="week-head"><span class="wh-label">周</span>' + U.weekHeads().map(function (w) { return "<span>" + w + "</span>"; }).join("") + "</div>";
    html += '<div class="cal-grid">';

    const cells = [];
    for (let i = 0; i < startOffset; i++) {
      const dd = prevDays - startOffset + 1 + i;
      const dt = new Date(y, m - 1, dd);
      cells.push({ d: dd, other: true, date: "", ymd: U.fmtDate(dt) });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = y + "-" + U.pad(m + 1) + "-" + U.pad(d);
      cells.push({ d: d, other: false, date: ds, ymd: ds });
    }
    let tail = 1;
    while (cells.length % 7 !== 0) {
      const dt = new Date(y, m + 1, tail++);
      cells.push({ d: tail - 1, other: true, date: "", ymd: U.fmtDate(dt) });
    }

    const rows = Math.ceil(cells.length / 7);
    for (let r = 0; r < rows; r++) {
      const rowCells = cells.slice(r * 7, r * 7 + 7);
      // 周号按 ISO-8601（周一定义），所以取这一行里的周一那天；周日开头时行首是周日，不能直接用行首
      const monCell = rowCells.filter(function (c) { return (U.parseYMD(c.ymd) || new Date()).getDay() === 1; })[0];
      const weekNo = U.isoWeek(monCell ? monCell.ymd : rowCells[0].ymd);
      const rowToday = rowCells.some(function (c) { return c.date === today; });
      html += '<div class="week-no' + (rowToday ? " today" : "") + '"><b>' + weekNo + "</b></div>";
      rowCells.forEach(function (c) {
        const isToday = c.date === today;
        const isSel = c.date === sel;
        const cls = ["day-cell"];
        if (c.other) cls.push("other");
        if (isToday) cls.push("today");
        if (isSel && !isToday) cls.push("sel");
        html += '<button class="' + cls.join(" ") + '"' + (c.date ? ' data-act="cal-sel" data-date="' + c.date + '"' : "") + ">";
        html += '<div class="dn">' + c.d + "</div>";
        const ll = inlineLunar(c.date);
        if (ll) html += '<div class="lunar">' + ll + "</div>";
        const dm = dayMark(c.date);
        if (dm.label) html += '<div class="mark mark-' + dm.type + '">' + dm.label + "</div>";
        if (c.date) {
          const t = tasksOn(c.date).filter((x) => !x.done);
          const a = annivOn(c.date);
          const cs = coursesOn(c.date);
          const hbs = Store.list("habitChecks").filter((x) => x.date === c.date);
          let dots = "";
          if (t.length) dots += '<i style="background:var(--blue)"></i>';
          if (a.length) dots += '<i style="background:var(--gold)"></i>';
          if (cs.length) dots += '<i style="background:var(--green)"></i>';
          if (hbs.length) {
            const hh = Store.find("habits", hbs[0].habitId);
            dots += '<i style="background:var(--' + ((hh && hh.color) || "accent") + ')"></i>';
          }
          if (dots) html += '<div class="day-dots">' + dots + "</div>";
        }
        html += "</button>";
      });
    }
    html += "</div>";

    /* 当日摘要 */
    const selDate = sel || today;
    html += '<div class="day-summary">';
    if (dayHasAny(selDate)) {
      html += '<div class="ds-items">' + dayDetailItems(selDate) + "</div>";
    } else {
      html += '<div class="ds-empty">这一天还没有安排</div>';
    }
    html += "</div>";
    html += "</div>";
    return html;
  };

  function historyPanel() {
    if (!V.state.showHistory) return "";
    return '<div class="card history-card" id="history-panel">' +
      '<div class="card-title"><h3>历史上的今天</h3><span class="sub" id="history-date"></span></div>' +
      '<div class="hp-body" id="history-body">加载中…</div></div>';
  }

  function lunarLabel(dateStr) {
    if (!V.state.showLunar || !window.Lunar || !dateStr) return "";
    const l = Lunar.toLunar(dateStr);
    return l ? l.label : "";
  }

  function dayMark(dateStr) {
    if (!window.CalData || !dateStr) return { label: "", type: "" };
    return CalData.dayInfo(dateStr);
  }

  function dayMarks(dateStr) {
    const t = tasksOn(dateStr).filter((x) => !x.done);
    const a = annivOn(dateStr);
    const cs = coursesOn(dateStr);
    let dots = "";
    if (t.length) dots += '<i style="background:var(--blue)"></i>';
    if (a.length) dots += '<i style="background:var(--gold)"></i>';
    if (cs.length) dots += '<i style="background:var(--green)"></i>';
    const mini = t.length ? U.esc(t[0].title) : "";
    return { dots: dots, mini: mini };
  }

  function weekBeginOf(dateStr, offsetWeeks) {
    const base = U.addDays(dateStr, offsetWeeks * 7);
    return U.addDays(base, -U.weekOff(base));
  }

  /* 周历：本周 7 天网格 */
  function weekView() {
    const today = U.todayStr();
    const off = V.state.weekOffset || 0;
    const monday = weekBeginOf(today, off);
    const days = [];
    for (let i = 0; i < 7; i++) days.push(U.addDays(monday, i));
    const wnames = U.weekHeads();

    /* 一周七行竖排：每行左半「周X + 日号」，右半农历/节日/标记点 + 当天前几条安排。
       行高由 flex 均分，七行铺满一屏，不滚动 */
    let html = '<div class="card week-card">';
    html += '<div class="cal-head"><button class="btn btn-sm" data-act="week-prev">‹</button>';
    html += '<span class="m">' + U.shortDate(monday) + " 起" + (off === 0 ? " · 当前周" : "") + "</span>";
    html += '<button class="btn btn-sm" data-act="week-next">›</button><div style="flex:1"></div>';
    html += '<button class="btn btn-sm btn-ghost" data-act="week-today">回到本周</button></div>';
    html += '<div class="week-grid">';
    days.forEach(function (d, i) {
      const marks = dayMarks(d);
      const cls = ["week-cell"];
      if (d === today) cls.push("today");
      if (d === V.state.calSel) cls.push("sel");
      if (i >= 5) cls.push("wk-end");
      html += '<div class="' + cls.join(" ") + '" data-act="cal-sel" data-date="' + d + '">';
      html += '<div class="wc-head"><span class="wd">周' + wnames[i] + '</span><span class="dn">' + Number(d.slice(8)) + "</span></div>";
      html += '<div class="wc-body"><div class="wc-line">';
      const wl = lunarLabel(d);
      if (wl) html += '<span class="lunar">' + wl + "</span>";
      const wm = dayMark(d);
      if (wm.label) html += '<span class="mark mark-' + wm.type + '">' + wm.label + "</span>";
      if (marks.dots) html += '<span class="day-dots">' + marks.dots + "</span>";
      html += "</div>";
      /* 当天的安排：纪念日挂最前，其余按时间排，只列前三条，多的收成「还有 N 项」 */
      const rows = [];
      annivOn(d).forEach(function (a) {
        rows.push({ ts: -1, dot: "var(--gold)", tm: "", tx: "🎂 " + a.title });
      });
      tasksOn(d).filter(function (t) { return !t.done; }).forEach(function (t) {
        rows.push({ ts: t.time ? U.hmToMin(t.time) : 24 * 60 + 2, dot: "var(--blue)", tm: t.time || "", tx: t.title });
      });
      rows.sort(function (a, b) { return a.ts - b.ts; });
      const MAX = 3;
      if (rows.length) {
        html += '<div class="wc-items">';
        rows.slice(0, MAX).forEach(function (r) {
          html += '<div class="wc-item"><i style="background:' + r.dot + '"></i>' +
            (r.tm ? '<span class="tm">' + U.esc(r.tm) + "</span>" : "") +
            '<span class="tx">' + U.esc(r.tx) + "</span></div>";
        });
        if (rows.length > MAX) html += '<div class="wc-item wc-more">还有 ' + (rows.length - MAX) + " 项</div>";
        html += "</div>";
      } else if (marks.mini) {
        html += '<div class="mini">' + marks.mini + "</div>";
      }
      html += "</div></div>";
    });
    html += "</div>";
    html += "</div>";
    return html;
  }

  /* 年历：12 个月概览 */
  function yearView() {
    const y = V.state.calY;
    const today = U.todayStr();
    const weekLabels = U.weekHeads();
    let html = '<div class="card year-card ' + calAnimClass() + '">';
    html += '<div class="cal-head"><button class="btn btn-sm" data-act="year-prev">‹</button>';
    html += '<span class="m">' + y + " 年</span><button class=\"btn btn-sm\" data-act=\"year-next\">›</button><div style=\"flex:1\"></div>";
    html += '<button class="btn btn-sm btn-ghost" data-act="year-today">回到今年</button></div>';
    html += '<div class="year-grid">';
    for (let m = 0; m < 12; m++) {
      const dim = new Date(y, m + 1, 0).getDate();
      const firstOff = U.weekOff(y + "-" + U.pad(m + 1) + "-01");
      html += '<div class="year-month"><div class="ym-title">' + (m + 1) + " 月</div>";
      html += '<div class="ym-week">' + weekLabels.map(function (w) { return "<span>" + w + "</span>"; }).join("") + "</div><div class=\"year-days\">";
      for (let k = 0; k < firstOff; k++) html += "<span>&nbsp;</span>";
      for (let d = 1; d <= dim; d++) {
        const ds = y + "-" + U.pad(m + 1) + "-" + U.pad(d);
        const marks = dayMarks(ds);
        const cls = ["yd"];
        if (ds === today) cls.push("today");
        html += '<span class="' + cls.join(" ") + '" data-act="year-open" data-date="' + ds + '">' + d + (marks.dots ? "<i></i>" : "") + "</span>";
      }
      html += "</div></div>";
    }
    html += "</div></div>";
    return html;
  }

  /* ================= 待办 ================= */
  function listById(id) {
    if (!id) return null;
    const arr = Store.list("lists");
    for (let i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function taskListId(t) {
    return listById(t.listId) ? t.listId : "";
  }

  /* 小票：列名与汇总名可自定义，单价/数量从待办的栏位里按名字取 */
  const RC_DEF = { head: "", c1: "品名", c2: "单价", c3: "数量", c4: "小计", f1: "数量", f2: "件数", f3: "合计", pf: "单价", qf: "数量" };
  function rcOf(l) {
    const rc = (l && l.rc) || {};
    const out = {};
    Object.keys(RC_DEF).forEach(function (k) {
      const v = rc[k];
      out[k] = v != null && String(v).trim() !== "" ? String(v).trim() : RC_DEF[k];
    });
    out.head = out.head || (l ? l.name : "全部待办");
    out.cols = Array.isArray(rc.cols)
      ? rc.cols
          .filter(function (c) { return c && String(c.name == null ? "" : c.name).trim(); })
          .map(function (c) {
            const name = String(c.name).trim();
            return { name: name, src: String(c.src == null ? "" : c.src).trim() || name };
          })
      : [];
    out.hl = Array.isArray(rc.hl)
      ? rc.hl
          .map(function (s) { return String(s == null ? "" : s).trim(); })
          .filter(function (s) { return s; })
      : [];
    return out;
  }
  function extraVal(t, names) {
    const arr = t.extras || [];
    const want = names.filter(function (n) { return n && String(n).trim(); });
    /* 先精确同名，再按包含关系找（包含关系只用两字以上的词，避免「斤价」被「斤」误吃） */
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (!x || !x.label) continue;
      if (want.some(function (n) { return String(x.label).trim() === String(n).trim(); })) return x.val == null ? "" : String(x.val);
    }
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (!x || !x.label || String(x.label).length < 2) continue;
      if (want.some(function (n) { return String(n).length >= 2 && String(x.label).indexOf(String(n)) >= 0; })) return x.val == null ? "" : String(x.val);
    }
    return "";
  }
  function numOf(s) {
    const m = String(s == null ? "" : s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  function fmt2(n) {
    return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) : "";
  }
  function receiptHtml(lf, curList, rows) {
    const rc = rcOf(curList);
    const title = curList ? rc.head : lf === "none" ? "未归类" : "全部待办";
    const lines = rows.map(function (t) {
      const pv = extraVal(t, [rc.pf, "单价", "价格", "售价"]);
      const qv = extraVal(t, [rc.qf, "数量", "重量", "净重", "份量"]);
      const p = numOf(pv);
      const q = numOf(qv);
      let sub = null;
      if (p != null) sub = p * (q == null ? 1 : q);
      return { t: t, pv: pv, qv: qv, p: p, q: q, sub: sub };
    });
    let sumQty = 0;
    let hasQty = false;
    let sumSub = 0;
    let hasSub = false;
    lines.forEach(function (x) {
      if (x.q != null) { sumQty += x.q; hasQty = true; }
      if (x.sub != null) { sumSub += x.sub; hasSub = true; }
    });

    let html = '<div class="rcpt-wrap"><div class="rcpt">';
    html += '<div class="rcpt-title">' + U.esc(title) + "</div>";
    (rc.hl || []).forEach(function (line) {
      html += '<div class="rcpt-sub">' + U.esc(line) + "</div>";
    });
    html += '<div class="rcpt-meta">' + U.cnDate(U.todayStr()) + " " + U.weekdayFull(U.todayStr()) + " · " + lines.length + " 条</div>";
    html += '<div class="rcpt-rule"></div>';

    /* 自定义列：清单里点了「＋ 增加」就按这些列出票，否则用默认四列 */
    const cols = rc.cols || [];
    if (cols.length) {
      function isIdx(c) { return c.src === "idx" || c.name === "序号"; }
      function isTitle(c) { return c.src === "title" || c.name === "品名" || c.name === "名称"; }
      function isSub(c) { return c.src === "sub" || c.name === "小计"; }
      function isNum(c) { return isIdx(c) || isSub(c) || /[价数量额重计费]/.test(c.name); }
      const tpl = cols.map(function (c) {
        if (isIdx(c)) return "38px";
        if (isTitle(c)) return "minmax(0, 1.6fr)";
        return "78px";
      }).join(" ");
      html += '<div class="rcpt-tbl"><div class="rt-head cols" style="grid-template-columns:' + tpl + '">';
      cols.forEach(function (c) {
        html += '<span class="' + (isNum(c) ? "num" : "") + '">' + U.esc(c.name) + "</span>";
      });
      html += "</div>";
      if (!lines.length) html += '<div class="rt-empty">这一格还没有条目</div>';
      lines.forEach(function (x, i) {
        html += '<div class="rt-row cols' + (x.t.done ? " done" : "") + '" style="grid-template-columns:' + tpl + '">';
        cols.forEach(function (c) {
          if (isTitle(c)) {
            html += '<span class="c1"><button class="rt-name" data-act="edit-task" data-id="' + x.t.id + '">' + U.esc(x.t.title) + "</button></span>";
            return;
          }
          let v;
          if (isIdx(c)) v = String(i + 1);
          else if (isSub(c)) v = x.sub == null ? "—" : fmt2(x.sub);
          else v = String(extraVal(x.t, [c.src, c.name]) || "—");
          html += '<span class="' + (isNum(c) ? "num" : "") + '">' + U.esc(v) + "</span>";
        });
        html += "</div>";
      });
      html += "</div>";
    } else {
      html += '<div class="rcpt-tbl"><div class="rt-head"><span class="c1">' + U.esc(rc.c1) + '</span><span class="c2">' + U.esc(rc.c2) + '</span><span class="c3">' + U.esc(rc.c3) + '</span><span class="c4">' + U.esc(rc.c4) + "</span></div>";
      if (!lines.length) html += '<div class="rt-empty">这一格还没有条目</div>';
      lines.forEach(function (x) {
        html += '<div class="rt-row' + (x.t.done ? " done" : "") + '">';
        html += '<span class="c1"><button class="rt-name" data-act="edit-task" data-id="' + x.t.id + '">' + U.esc(x.t.title) + "</button></span>";
        html += '<span class="c2">' + U.esc(x.pv) + "</span>";
        html += '<span class="c3">' + U.esc(x.qv) + "</span>";
        html += '<span class="c4">' + (x.sub == null ? "—" : fmt2(x.sub)) + "</span>";
        html += "</div>";
      });
      html += "</div>";
    }
    html += '<div class="rcpt-rule"></div>';
    html += '<div class="rcpt-sum"><span>' + U.esc(rc.f1) + "：" + (hasQty ? fmt2(sumQty) : "—") + "　" + U.esc(rc.f2) + "：" + fmt2(lines.length) + "</span>";
    html += '<span><b>' + U.esc(rc.f3) + "：" + (hasSub ? fmt2(sumSub) : "—") + "</b></span></div>";
    html += '<div class="rcpt-foot">时光簿 · 谢谢惠顾</div>';
    html += "</div></div>";
    return html;
  }

  /* 待办行：待办板块和清单板块共用同一套渲染 */
  function taskRowHtml(t, noChip) {
    /* 动作层压在卡片底下：手机上 .acts 只在 hover 显形，左滑才摸得到「明天 / 删除」 */
    let html = '<div class="sw-row" data-id="' + t.id + '"><div class="sw-acts">';
    html += t.done
      ? '<button class="sw-act sw-undo" data-act="sw-undo" data-id="' + t.id + '">恢复</button>'
      : '<button class="sw-act sw-morrow" data-act="sw-morrow" data-id="' + t.id + '">明天</button>';
    html += '<button class="sw-act sw-del" data-act="sw-del" data-id="' + t.id + '">删除</button>';
    html += "</div>";
    html += '<div class="task-row' + (t.done ? " done" : "") + '">';
    html += checkEl(t.id, "tasks");
    if (!t.done) html += '<div class="pri p' + (t.pri || 0) + '"></div>';
    html += '<div style="flex:1;min-width:0"><div class="ti">' + U.esc(t.title) + "</div>";
    const meta = [];
    const ln = taskListId(t);
    if (ln && !noChip) {
      const L = listById(ln);
      meta.push('<span class="chip">' + U.esc(L ? L.name : "") + "</span>");
    }
    if (t.date) meta.push(U.shortDate(t.date) + " " + (t.time || ""));
    if (taskStatus(t) === "doing") meta.push("进行中");
    if (t.pri) meta.push(["", "低", "中", "高"][t.pri] + "优先");
    if (t.note) meta.push(U.esc(t.note));
    if (meta.length) html += '<div class="meta">' + meta.join(" · ") + "</div>";
    const exs = (t.extras || []).filter(function (x) {
      return x && x.label && String(x.val == null ? "" : x.val).trim();
    });
    if (exs.length) {
      html += '<div class="receipt">';
      exs.forEach(function (x) {
        html += '<div class="rrow"><span class="rk">' + U.esc(x.label) + '</span><span class="rlead"></span><span class="rv">' + U.esc(String(x.val).trim()) + "</span></div>";
      });
      html += "</div>";
    }
    html += '</div><div class="acts">';
    html += '<button class="btn btn-sm btn-ghost" data-act="edit-task" data-id="' + t.id + '">编辑</button>';
    html += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-task" data-id="' + t.id + '">删除</button>';
    html += "</div></div></div>";
    return html;
  }

  function sortTaskList(list) {
    list.sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const da = a.date || "9999";
      const db = b.date || "9999";
      if (da !== db) return da.localeCompare(db);
      return (b.pri || 0) - (a.pri || 0);
    });
    return list;
  }

  function taskGroups(list, today, weekEnd) {
    const groups = {};
    list.forEach(function (t) {
      let key = "未安排日期";
      if (t.date === today) key = "今天";
      else if (t.date === U.addDays(today, 1)) key = "明天";
      else if (t.date && t.date > today && t.date <= weekEnd) key = "本周稍后";
      else if (t.date && t.date < today) key = "已过期";
      else if (t.date) key = U.shortDate(t.date);
      if (t.done) key = "已完成";
      (groups[key] = groups[key] || []).push(t);
    });
    return groups;
  }

  function taskCtx() {
    const today = U.todayStr();
    const weekEnd = U.addDays(U.weekBegin(today), 6);
    const all = Store.list("tasks");
    const lists = Store.list("lists").slice().sort(function (a, b) {
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    const f = V.state.taskFilter;
    const plain = all.filter((t) => !taskListId(t));
    const tagged = all.filter((t) => taskListId(t));
    function byStatus(arr) {
      let s = arr.slice();
      if (f === "today") s = s.filter((t) => !t.done && (t.date === today || (!t.date)));
      if (f === "week") s = s.filter((t) => !t.done && t.date && t.date >= today && t.date <= weekEnd);
      if (f === "open") s = s.filter((t) => !t.done);
      if (f === "done") s = s.filter((t) => t.done);
      return sortTaskList(s);
    }
    return { today: today, weekEnd: weekEnd, all: all, lists: lists, f: f, plain: plain, tagged: tagged, byStatus: byStatus };
  }

  function taskFilterSeg(f) {
    let h = '<div class="row" style="margin-bottom:16px"><div class="seg">';
    [
      ["today", "今天"],
      ["week", "本周"],
      ["open", "全部未完成"],
      ["done", "已完成"],
      ["all", "全部"],
    ].forEach(function (x) {
      h += '<button class="' + (f === x[0] ? "on" : "") + '" data-act="task-filter" data-f="' + x[0] + '">' + x[1] + "</button>";
    });
    h += "</div></div>";
    return h;
  }

  /* 清单进度：待办页顶部只用一行文字交代完成度，点这行才进清单 */
  function listPseudoRows(c) {
    const rows = [];
    c.lists.forEach(function (l) {
      const own = c.tagged.filter((t) => taskListId(t) === l.id);
      const done = own.filter((t) => t.done).length;
      rows.push({
        l: l,
        total: own.length,
        done: done,
        left: own.length - done,
        pct: own.length ? Math.round(done / own.length * 100) : 0
      });
    });
    return rows;
  }

  function listTaskRowHtml(x) {
    const l = x.l;
    const allDone = x.total > 0 && x.left === 0;
    let html = '<div class="task-row list-task" data-act="open-list" data-l="' + l.id + '">';
    html += '<button class="check' + (allDone ? " on" : "") + '" data-act="complete-list" data-l="' + l.id + '">✓</button>';
    html += '<div class="pri" style="background:var(--' + (l.color || "cat-accent") + ')"></div>';
    html += '<div style="flex:1;min-width:0">';
    html += '<div class="ti">' + U.esc(l.name) + "</div>";
    if (x.total) {
      html += '<div class="meta"><span>已完成 ' + x.done + "/" + x.total + " 条</span><span>" + x.left + " 条未完成</span><span><b>" + x.pct + "%</b></span></div>";
      html += '<div class="lprog"><i style="width:' + x.pct + '%"></i></div>';
    } else {
      html += '<div class="meta"><span>还没有条目</span></div>';
    }
    html += "</div>";
    html += '<span class="lt-go">›</span>';
    html += "</div>";
    return html;
  }

  V.tasks = function () {
    const c = taskCtx();
    const openCount = c.plain.filter((t) => !t.done).length;
    const showLists = c.f === "open" || c.f === "all";
    const pseudo = showLists ? listPseudoRows(c) : [];
    let html = "";
    html += '<div class="page-head">';
    html += '<span class="sub">' + openCount + " 项未完成</span><div class=\"spacer\"></div>";
    html += '<button class="btn btn-primary" data-act="new-task" data-l="">+ 新建待办</button></div>';
    html += taskFilterSeg(c.f);
    html += '<input type="file" id="import-list-file" accept=".json,.txt,.md,application/json,text/plain" style="display:none">';

    const list = c.byStatus(c.plain);
    if (!list.length && !pseudo.length) {
      html += '<div class="empty"><span class="big">✅</span>这里没有普通待办，清清爽爽</div>';
      return html;
    }
    if (pseudo.length) {
      html += '<div class="task-group"><h4>进行中的清单 · ' + pseudo.length + "</h4>";
      pseudo.forEach(function (x) {
        html += listTaskRowHtml(x);
      });
      html += "</div>";
    }
    const groups = taskGroups(list, c.today, c.weekEnd);
    Object.keys(groups).forEach(function (k) {
      html += '<div class="task-group"><h4>' + U.esc(k) + " · " + groups[k].length + "</h4>";
      groups[k].forEach(function (t) {
        html += taskRowHtml(t);
      });
      html += "</div>";
    });
    return html;
  };

  V.lists = function () {
    const c = taskCtx();
    const curList = V.state.taskList ? listById(V.state.taskList) : null;
    const openCount = c.plain.filter((t) => !t.done).length;
    /* 当前筛选下的全部待办：清单任务和独立待办一起排 */
    const rows = c.byStatus(c.all);
    let html = "";
    html += '<div class="page-head"><h2>待办</h2><span class="sub">' + openCount + " 项未完成</span><div class=\"spacer\"></div>";
    html += '<button class="btn" data-act="import-list">导入清单</button>';
    html += '<button class="btn btn-primary" data-act="new-task" data-l="">+ 添加待办</button></div>';
    html += taskFilterSeg(c.f);
    html += '<input type="file" id="import-list-file" accept=".json,.txt,.md,application/json,text/plain" style="display:none">';

    /* 小票视图 */
    if (V.state.receipt && curList) {
      html += '<div class="row" style="margin-bottom:12px"><button class="btn btn-sm btn-ghost" data-act="task-view">‹ 返回清单</button></div>';
      html += receiptHtml(curList.id, curList, c.byStatus(c.tagged.filter((t) => taskListId(t) === curList.id)));
      return html;
    }

    if (!c.lists.length && !rows.length) {
      html += '<div class="empty"><span class="big">📋</span>还没有待办。点右上角「+ 添加待办」写一条，或者先建一张清单把同类的事收在一起。</div>';
      return html;
    }

    /* 打开某张清单：只看这一个清单的条目 */
    const openL = V.state.taskOpenList ? listById(V.state.taskOpenList) : null;
    if (openL) {
      const own = c.tagged.filter((t) => taskListId(t) === openL.id);
      const rows = c.byStatus(own);
      const flds = (Array.isArray(openL.fields) ? openL.fields : [])
        .map(function (x) { return String(x == null ? "" : x).trim(); })
        .filter(function (x) { return !!x; })
        .slice(0, 6);
      html += '<div class="row" style="margin-bottom:12px"><button class="btn btn-sm btn-ghost" data-act="close-list">‹ 返回清单</button></div>';
      html += '<div class="lsect">';
      html += '<div class="ls-head">';
      html += '<i class="dot" style="background:var(--' + (openL.color || "cat-accent") + ')"></i>';
      html += "<b>" + U.esc(openL.name) + "</b>";
      html += '<span class="ls-meta">' + own.length + " 条 · 未完成 " + own.filter((t) => !t.done).length + " 条</span>";
      html += '<span class="spacer"></span>';
      html += '<button class="btn btn-sm btn-ghost" data-act="receipt-list" data-l="' + openL.id + '">小票</button>';
      html += '<button class="btn btn-sm btn-ghost" data-act="export-one" data-l="' + openL.id + '">导出</button>';
      html += '<button class="btn btn-sm btn-ghost" data-act="edit-list" data-id="' + openL.id + '">编辑</button>';
      if (openL.tmpl) html += '<button class="btn btn-sm btn-ghost" data-act="use-tmpl" data-id="' + openL.id + '">用模版新建</button>';
      html += '<button class="btn btn-sm" data-act="new-task" data-l="' + openL.id + '">＋ 加一条</button>';
      html += "</div>";

      /* 表头：品名 + 这个清单的栏位名（在编辑清单里改名） */
      html += '<div class="lt-head">';
      html += '<span class="lc0">' + (flds.length ? "品名" : "品名 / 备注") + "</span>";
      if (flds.length) {
        flds.forEach(function (fd) {
          html += '<span class="lcx">' + U.esc(fd) + "</span>";
        });
        html += '<span class="lcend"></span>';
      }
      html += "</div>";

      if (!rows.length) {
        html += '<div class="ls-empty">这个筛选下没有条目</div>';
      } else if (!flds.length) {
        rows.forEach(function (t) {
          html += taskRowHtml(t, true);
        });
      } else {
        rows.forEach(function (t) {
          html += '<div class="lt-row' + (t.done ? " done" : "") + '">';
          html += '<span class="lc0">' + checkEl(t.id, "tasks") + '<b>' + U.esc(t.title) + "</b>" +
            '<em>' + (t.date ? U.shortDate(t.date) + (t.time ? " " + t.time : "") : "未安排日期") + "</em></span>";
          flds.forEach(function (fd) {
            const v = String(extraVal(t, [fd]) == null ? "" : extraVal(t, [fd])).trim();
            html += '<span class="lcx">' + (v ? U.esc(v) : "—") + "</span>";
          });
          html += '<span class="lcend">';
          html += '<button class="btn btn-sm btn-ghost" data-act="edit-task" data-id="' + t.id + '">编辑</button>';
          html += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-task" data-id="' + t.id + '">删除</button>';
          html += "</span></div>";
        });
      }
      html += "</div>";
      return html;
    }

    /* 待办列表：清单只在最上面留一行进度，其余只列没进清单的普通待办 */
    const pseudo = listPseudoRows(c);
    const allRows = c.byStatus(c.plain);
    if (pseudo.length || allRows.length) {
      const t0 = U.todayStr();
      const order = ["已逾期", "今天", "明天", "本周接下来", "以后", "未安排日期", "已完成"];
      const group = {};
      allRows.forEach(function (t) {
        let k;
        if (t.done) k = "已完成";
        else if (!t.date) k = "未安排日期";
        else if (t.date < t0) k = "已逾期";
        else if (t.date === t0) k = "今天";
        else if (t.date === U.addDays(t0, 1)) k = "明天";
        else if (t.date <= U.addDays(t0, 7)) k = "本周接下来";
        else k = "以后";
        (group[k] = group[k] || []).push(t);
      });
      html += '<div class="lsect">';
      html += '<div class="ls-sum">' +
        (pseudo.length ? pseudo.length + " 张清单" : "") +
        (pseudo.length && allRows.length ? '<i class="ls-dotsep">·</i>' : "") +
        (allRows.length ? allRows.length + " 条普通待办" : "") + "</div>";
      if (pseudo.length) {
        pseudo.forEach(function (x) {
          html += listTaskRowHtml(x);
        });
      }
      if (allRows.length) {
        html += '<div class="td-group-h">普通待办</div>';
        order.forEach(function (k) {
          const arr = group[k];
          if (!arr || !arr.length) return;
          html += '<div class="td-sub-h">' + k + " · " + arr.length + "</div>";
          arr.forEach(function (t) { html += taskRowHtml(t, true); });
        });
      } else {
        html += '<div class="ls-empty">没有不归清单的待办</div>';
      }
      html += "</div>";
    } else {
      html += '<div class="ls-empty" style="margin-bottom:14px">这个筛选下没有待办</div>';
    }
    return html;
  };

  /* ================= 记事 ================= */
  V.notes = function () {
    const notes = Store.list("notes").slice();
    notes.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    let html = "";
    html += '<div class="page-head"><span class="sub">' + notes.length + " 条</span><div class=\"spacer\"></div>";
    html += '<input type="text" id="note-search" placeholder="搜索标题、内容或标签" style="width:200px" value="' + U.esc(V.state.noteSearch || "") + '">';
    html += '<button class="btn btn-primary" data-act="new-note">+ 写一条</button></div>';

    if (!notes.length) {
      html += '<div class="empty"><span class="big">📝</span>还没有记事，写下第一个想法</div>';
      return html;
    }

    html += '<div class="note-grid" id="note-grid">';
    notes.forEach(function (n) {
      const search = (n.title + " " + n.content + " " + (n.tags || []).join(" ")).toLowerCase();
      html += '<div class="note-card' + (n.pinned ? " pinned" : "") + '" data-act="edit-note" data-id="' + n.id + '" data-text="' + U.esc(search) + '">';
      html += '<div class="nt">' + U.esc(n.title || "无标题") + "</div>";
      html += '<div class="nc">' + U.esc(n.content || "") + "</div>";
      html += '<div class="nf">';
      (n.tags || []).forEach(function (t) {
        html += '<span class="chip">#' + U.esc(t) + "</span>";
      });
      html += "<span>" + U.relTime(n.updatedAt) + "</span>";
      html += "</div></div>";
    });
    html += "</div>";
    return html;
  };

  /* ================= 时间规划 ================= */
  V.plan = function () {
    const date = V.state.planDate;
    const today = U.todayStr();
    /* 一天的画面只有三种来源：待办（可选开始/结束时间）、当天的课、当天的打卡与纪念日。
       时间块作为独立实体已取消，它独有的「结束时间 / 地点」并进了待办 */
    const dayTasks = Store.list("tasks").filter((t) => t.date === date);
    const dayCourses = coursesOn(date).slice().sort(function (x, y) {
      return (Number(x.period) || 0) - (Number(y.period) || 0);
    });
    const dayAnn = annivOn(date);
    const dayHabits = habitsOnCal(date);
    const periods = (Store.settings && Store.settings.periods) || [];
    const totalMin = 24 * 60;
    const hourMark = {};
    /* 轴上的条：待办填了开始时间才上轴，填了结束时间就画成一段，只填开始时间按 30 分钟占位；
       课按节次起止上轴（在课表里填了自定义起止就用自定义的） */
    const marks = [];
    dayTasks.forEach(function (t) {
      if (!t.time) return;
      const s = U.hmToMin(t.time);
      if (isNaN(s)) return;
      let e = t.endTime ? U.hmToMin(t.endTime) : s + 30;
      if (isNaN(e) || e <= s) e = s + 30;
      marks.push({
        k: "task", id: t.id, s: U.clamp(s, 0, totalMin), e: U.clamp(e, 0, totalMin),
        title: t.title, time: t.time, endTime: t.endTime || "", place: t.place || "",
        done: !!t.done, act: "edit-task",
      });
      if (t.done) return;
      const h = parseInt(String(t.time).slice(0, 2), 10);
      if (!isNaN(h)) hourMark[h] = (hourMark[h] || 0) + 1;
    });
    dayCourses.forEach(function (c) {
      let s;
      let e;
      let ts;
      let te;
      if (c.customStart && c.customEnd) {
        s = U.hmToMin(c.customStart); e = U.hmToMin(c.customEnd); ts = c.customStart; te = c.customEnd;
      } else {
        const p = periods.filter(function (x) { return Number(x.n) === Number(c.period); })[0];
        if (!p || !p.start || !p.end) return;
        s = U.hmToMin(p.start); e = U.hmToMin(p.end); ts = p.start; te = p.end;
      }
      if (isNaN(s) || isNaN(e) || e <= s) return;
      marks.push({
        k: "course", id: c.id, s: U.clamp(s, 0, totalMin), e: U.clamp(e, 0, totalMin),
        title: c.name || "课程", time: ts, endTime: te, place: c.room || "", done: false, act: "edit-course",
      });
    });
    /* 单列铺满 24 小时：0 点到 24 点一条直线排下来，页面自己滚，不再压进一屏。
       轴高 1px 对应 1 分钟（24 小时 = 1440px），35 分钟的课有 35px，条里放得下标题与时间 */
    const winS = 0;
    const winE = totalMin;
    const spanMin = winE - winS;
    const hmLabel = function (t) {
      if (t >= 1440) return "24:00";
      return U.pad(Math.floor(t / 60) % 24) + ":" + U.pad(t % 60);
    };

    let html = '<div class="plan-page">';
    /* 页头只留一行：标题 + 两个小入口 + 「今天」+「+ 待办」。
       全天打卡签、没排时间的、专注计时这三块原来各占 40–88px，全挪出日视图：
       打卡看打卡页与月历小圆点，没排时间的与番茄钟收进页头两个按钮，高度全给时间轴 */
    const untimedEarly = dayTasks.filter(function (t) { return !t.time; }).length + dayAnn.length;
    const pEarly = (window.App && App.pomo) || { mode: "focus", left: 25 * 60, total: 25 * 60, running: false };
    html += '<div class="page-head plan-head"><h2>这一天</h2><div class="spacer"></div>';
    if (untimedEarly) {
      html += '<button class="btn btn-sm pm-entry" data-act="plan-untimed">未排 ' + untimedEarly + "</button>";
    }
    html += '<button class="btn btn-sm pm-entry" data-act="plan-pomo"><span id="pm-time">' +
      U.pad(Math.floor(pEarly.left / 60)) + ":" + U.pad(pEarly.left % 60) + "</span></button>";
    html += '<button class="btn btn-sm" data-act="plan-today">今天</button>';
    html += '<button class="btn btn-primary btn-sm" data-act="new-task" data-date="' + date + '">+ 待办</button></div>';

    html += '<div class="plan-wrap"><div class="card plan-card plan-day">';
    html += '<div class="card-title day-title">';
    html += '<button class="day-step" data-act="plan-prev" aria-label="前一天">‹</button>';
    html += "<h3>" + U.shortDate(date) + " " + U.weekday(date) + "</h3>";
    html += '<button class="day-step" data-act="plan-next" aria-label="后一天">›</button>';
    html += '<div class="spacer"></div><span class="more">' +
      (marks.length ? hmLabel(winS) + "–" + hmLabel(winE) + " · " : "") + marks.length + " 条 · " +
      dayCourses.length + " 节课</span></div>";
    marks.sort((a, b) => a.s - b.s);
    const nowMin = (function () { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })();
    /* 进来先落到该看的地方，不让人先划两屏空白：今天落在此刻往前一小时，
       别的日子落在当天第一条内容上（条前留半小时余量）。日期交给 app.js 去做滚动 */
    let tlStart = 0;
    if (date === today) {
      tlStart = Math.max(0, nowMin - 60);
    } else if (marks.length) {
      tlStart = Math.max(0, marks[0].s - 30);
    }
    html += '<div class="timeline tl-day" id="timeline" data-tls="' + tlStart + '"><div class="tl-col">';
    (function () {
      /* 刻度只画窗口内的整点；窗口两端若不是整点，各补一条边界刻度 */
      const ticks = [];
      for (let t = Math.ceil(winS / 60) * 60; t < winE; t += 60) ticks.push(t);
      if (!ticks.length || ticks[0] !== winS) ticks.unshift(winS);
      if (ticks[ticks.length - 1] !== winE) ticks.push(winE);
      ticks.forEach(function (t) {
        const top = (t - winS) / spanMin * 100;
        const mk = hourMark[Math.floor(t / 60) % 24] || 0;
        html += '<div class="tl-hour' + (t % 60 === 0 && mk ? " has-task" : "") + '" style="top:' + top.toFixed(3) + '%"' +
          (mk ? ' title="这个时段有 ' + mk + " 条待办\"" : "") + '><span>' + hmLabel(t) + "</span></div>";
      });
      /* 时间重叠的块并排分宽度，一块都不丢 */
      const segs = [];
      marks.forEach(function (m) {
        const s = Math.max(m.s, winS);
        const e = Math.min(m.e, winE);
        if (e <= s) return;
        segs.push({ b: m, s: s, e: e });
      });
      segs.sort(function (x, y) { return x.s - y.s || y.e - x.e; });
      /* 分道：同一条道上时间不重叠就能共用。先把每块塞进最早空出来的那条道，
         再让每块往右吃掉「这段时间里空着」的邻道——一条长任务不该把整簇都挤成四分之一宽 */
      const lanes = [];
      segs.forEach(function (it) {
        let k = 0;
        while (lanes[k] && lanes[k].some(function (o) { return it.s < o.e && o.s < it.e; })) k++;
        if (!lanes[k]) lanes[k] = [];
        lanes[k].push(it);
        it.lane = k;
      });
      const laneCount = Math.max(1, lanes.length);
      segs.forEach(function (it) {
        let span = 1;
        for (let k = it.lane + 1; k < laneCount; k++) {
          if (lanes[k].some(function (o) { return it.s < o.e && o.s < it.e; })) break;
          span++;
        }
        it.span = span;
        it.lanes = laneCount;
      });
      segs.forEach(function (it, si) {
        const b = it.b;
        const len = it.e - it.s;
        const top = (it.s - winS) / spanMin * 100;
        const hgt = Math.max(2.2, len / spanMin * 100);
        const label = U.esc(b.time) + (b.endTime ? " – " + U.esc(b.endTime) : "") +
          (b.place ? " · " + U.esc(b.place) : "");
        let pos;
        if (it.lanes > 1) {
          /* 并排：按道平分「去掉 34px 刻度栏」之后的宽度，占几道就宽几份，各留 4px 间隔 */
          pos = "left:calc(34px + (100% - 36px) * " + (it.lane / it.lanes).toFixed(3) +
            ");width:calc((100% - 36px) * " + (it.span / it.lanes).toFixed(3) + " - 4px)";
        } else {
          pos = "left:34px;right:0";
        }
        const tiny = len < 20;
        /* 只占一条窄道的条放不下两行，只留标题；宽度够的才排第二行 */
        const narrow = it.lanes > 1 && it.span === 1;
        const cls = (b.k === "course" ? "tl-block tl-course" : "tl-block tl-taskblk" + (b.done ? " is-done" : "")) +
          (tiny ? " tiny" : "");
        html += '<div class="' + cls + '" style="top:' + top.toFixed(3) + "%;height:" + hgt.toFixed(3) +
          "%;" + pos + ";animation-delay:" + (si * 26) + 'ms" data-act="' + b.act + '" data-id="' + b.id + '">';
        /* 三档：窄道和不足 20 分钟的条只留标题；55 分钟以上两行，标题在上、时刻在下；
           中间的挤一行，标题和时间并排 */
        if (narrow || tiny) {
          html += '<div class="bt one"><span class="tt">' + U.esc(b.title) + "</span></div>";
        } else if (len >= 55) {
          html += '<div class="bt">' + U.esc(b.title) + "</div>";
          html += '<div class="bs">' + label + "</div>";
        } else {
          html += '<div class="bt one"><span class="tt">' + U.esc(b.title) + '</span><span class="bs-in">' + label + "</span></div>";
        }
        html += "</div>";
      });
      if (date === today && nowMin >= winS && nowMin < winE) {
        html += '<div class="tl-now" style="top:' + ((nowMin - winS) / spanMin * 100).toFixed(3) + '%"></div>';
      }
    })();
    html += "</div></div></div></div>";

    if (!marks.length && !dayAnn.length && !untimedEarly) {
      html += '<p class="small muted plan-empty">这一天还没安排。点右上角「+ 待办」，给它填个时间就会落到时间轴上。</p>';
    }
    html += "</div></div>";
    html += "</div>";
    return html;
  };

  /* 日视图页头「未排」按钮的内容：这天没有具体时刻的待办与纪念日，原来占一张 88px 的折页卡 */
  V.planUntimedList = function () {
    const date = V.state.planDate;
    const dayTasks = Store.list("tasks").filter((t) => t.date === date && !t.time);
    const dayAnn = annivOn(date);
    let html = "";
    dayAnn.forEach(function (a) {
      html += '<div class="focus-item" data-act="edit-anniv" data-id="' + a.id + '"><span>🎂 ' + U.esc(a.title) +
        '</span><span class="chip gold">纪念日</span></div>';
    });
    dayTasks
      .sort(function (x, y) { return (x.done ? 1 : 0) - (y.done ? 1 : 0); })
      .forEach(function (t) {
        const ln = taskListId(t);
        const L = ln ? listById(ln) : null;
        const tail = L ? U.esc(L.name) : (t.done ? "已完成" : "待办");
        html += '<div class="focus-item" data-act="edit-task" data-id="' + t.id + '"><span>' +
          (t.done ? "✓ " : "") + U.esc(t.title) +
          (t.place ? '<span class="small muted"> · ' + U.esc(t.place) + "</span>" : "") +
          '</span><span class="chip ' + (L ? "green" : "") + '">' + tail + "</span></div>";
      });
    if (!html) html = '<p class="small muted">这一天没有未排时间的内容。</p>';
    return html;
  };

  /* 日视图页头「计时」按钮的弹层内容：番茄钟本体 + 今日专注记录 */
  V.pomoPanel = function () {
    const p = (window.App && App.pomo) || { mode: "focus", left: 25 * 60, total: 25 * 60, running: false };
    const mm = Math.floor(p.left / 60);
    const ss = p.left % 60;
    const today = U.todayStr();
    const focusList = Store.list("focus").filter((f) => U.fmtDate(new Date(f.startTs)) === today);
    let html = "";
    html += '<div class="pomo"><div class="pomo-mode">' + (p.mode === "focus" ? "FOCUS" : "BREAK") + "</div>";
    html += '<div class="pomo-time mono" id="pomo-time">' + U.pad(mm) + ":" + U.pad(ss) + "</div>";
    html += '<div class="pomo-bar"><i id="pomo-bar" style="width:' + ((p.total - p.left) / p.total * 100).toFixed(1) + '%"></i></div>';
    html += '<div class="pomo-acts">';
    html += '<button class="btn btn-primary" data-act="pomo-toggle">' + (p.running ? "暂停" : "开始") + "</button>";
    html += '<button class="btn" data-act="pomo-reset">重置</button>';
    html += '<button class="btn" data-act="pomo-mode">切到' + (p.mode === "focus" ? "休息" : "专注") + "</button>";
    html += "</div></div>";
    if (!focusList.length) {
      html += '<p class="small muted">今天还没有专注记录</p>';
    } else {
      focusList
        .sort((a, b) => b.startTs - a.startTs)
        .forEach(function (f) {
          const t = new Date(f.startTs);
          html += '<div class="focus-item"><span>' + U.pad(t.getHours()) + ":" + U.pad(t.getMinutes()) + " " + U.esc(f.label || "专注") + "</span><b>" + f.min + " 分钟</b></div>";
        });
    }
    return html;
  };

  /* ================= 课程表（并入日历） ================= */
  function courseTimetable() {
    const totalWeeks = Store.settings.totalWeeks || 20;
    const curWeek = weekOf(U.todayStr());
    const week = U.clamp(curWeek + (V.state.courseOffset || 0), 1, totalWeeks);
    const start = Store.settings.termStart || U.todayStr();
    const weekStart = U.addDays(start, (week - 1) * 7);
    const periods = Store.settings.periods || [];
    const todayWd = weekdayNo(U.todayStr());
    const isCur = week === curWeek;
    const weekCourses = Store.list("courses").filter((c) => courseInWeek(c, week));

    let html = '<div class="card course-card">';
    html += '<div class="course-head"><span class="m">第 ' + week + " 周 · " + (week % 2 ? "单周" : "双周") + " · " + U.shortDate(weekStart) + " 起</span>";
    html += '<div class="course-acts">';
    html += '<button class="btn btn-sm" data-act="print-course">打印</button>';
    html += '<button class="btn btn-sm" data-act="course-tmpls">模版</button>';
    html += '<button class="btn btn-sm btn-primary" data-act="new-course">添加</button>';
    html += "</div></div>";
    html += '<div class="cal-head"><button class="btn btn-sm" data-act="course-prev">‹ 上一周</button>';
    html += '<div style="flex:1"></div>';
    html += '<button class="btn btn-sm btn-ghost" data-act="course-this">本周</button>';
    html += '<button class="btn btn-sm" data-act="course-next">下一周 ›</button></div>';
    html += '<div class="course-hint">← 左右滑动可以看周一到周日 →</div>';
    html += '<div class="course-wrap"><div class="course-grid">';
    html += '<div class="cc-head cc-timehead">节次</div>';
    for (let wd = 1; wd <= 7; wd++) {
      const dstr = U.addDays(weekStart, wd - 1);
      const hot = wd === todayWd && isCur;
      html += '<div class="cc-head' + (hot ? " cc-today" : "") + '">' + U.WEEK[wd % 7] + "<span>" + U.shortDate(dstr) + "</span></div>";
    }

    periods.forEach(function (p) {
      html += '<div class="cc-time"><b>' + (p.name ? U.esc(p.name) : "第 " + p.n + " 节") + "</b><span>" + U.esc(p.start) + "</span><span>" + U.esc(p.end) + "</span></div>";
      for (let wd = 1; wd <= 7; wd++) {
        const hot = wd === todayWd && isCur;
        html += '<div class="cc-cell' + (hot ? " cc-cell-today" : "") + '" data-act="new-course" data-wd="' + wd + '" data-pd="' + p.n + '">';
        Store.list("courses")
          .filter((c) => c.weekday === wd && c.period === p.n && courseInWeek(c, week))
          .forEach(function (c) {
            html += '<div class="course-chip c-' + (c.color || "cat-accent") + '" data-act="edit-course" data-id="' + c.id + '">';
            html += "<b>" + U.esc(c.name) + "</b>";
            const meta = [];
            if (c.customStart) meta.push(U.esc(c.customStart + "–" + c.customEnd));
            if (c.room) meta.push(U.esc(c.room));
            if (c.weekType !== "all") meta.push(weekTypeText(c));
            if (meta.length) html += "<span>" + meta.join(" · ") + "</span>";
            html += "</div>";
          });
        html += "</div>";
      }
    });
    html += "</div></div>";
    html += '<p class="small muted" style="margin-top:6px">点空格子加课，点课程可编辑</p>';
    html += "</div>";

    html += '<div class="grid grid-2" style="margin-top:16px">';
    html += '<div class="card"><div class="card-title"><h3>本周课程清单</h3><span class="more">' + weekCourses.length + " 节</span></div>";
    if (!weekCourses.length) {
      html += '<p class="small muted">这一周还没有排课</p>';
    } else {
      weekCourses
        .slice()
        .sort(function (a, b) {
          return a.weekday - b.weekday || a.period - b.period;
        })
        .forEach(function (c) {
          html += '<div class="focus-item"><span>' + U.WEEK[c.weekday % 7] + " " +
            (c.customStart ? U.esc(c.customStart + "–" + c.customEnd) : periodLabel(c.period)) + " · " + U.esc(c.name) + "</span>";
          html += '<span class="chip ' + (c.color || "") + '">' + U.esc(c.room || weekTypeText(c)) + "</span></div>";
        });
    }
    html += "</div>";

    const progress = Math.round(week / totalWeeks * 100);
    html += '<div class="card"><div class="card-title"><h3>学期进度</h3><button class="btn btn-sm btn-ghost" data-act="go-term">修改设置</button></div>';
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">学期第 1 周周一</span><span class="v" style="font-size:15px">' + U.cnDate(start) + "</span></div>";
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">当前</span><span class="v" style="font-size:15px">第 ' + curWeek + " 周 / 共 " + totalWeeks + " 周</span></div>";
    html += '<div class="pomo-bar" style="margin:10px 0 6px"><i style="width:' + U.clamp(progress, 0, 100) + '%"></i></div>';
    html += '<div class="small muted">已走过 ' + progress + "% 的学期</div>";
    html += "</div></div></div>";
    return html;
  };

  /* ================= 看板 ================= */
  function boardCard(t, st) {
    const idx = BOARD_COLS.findIndex(function (c) {
      return c.v === st;
    });
    const prev = idx > 0 ? BOARD_COLS[idx - 1] : null;
    const next = idx >= 0 && idx < BOARD_COLS.length - 1 ? BOARD_COLS[idx + 1] : null;
    let html = '<div class="board-card' + (st === "done" ? " is-done" : "") + '" draggable="false"';
    html += ' data-act="edit-task" data-id="' + t.id + '" data-st="' + st + '">';
    html += '<div class="brow"><div class="bct">' + U.esc(t.title) + "</div>";
    html += '<div class="bmove">';
    if (prev) {
      html += '<button class="mbtn" data-act="board-move" data-id="' + t.id + '" data-to="' + prev.v + '" title="移到' + prev.t + '">‹</button>';
    }
    if (next) {
      html += '<button class="mbtn" data-act="board-move" data-id="' + t.id + '" data-to="' + next.v + '" title="移到' + next.t + '">›</button>';
    }
    html += "</div></div>";
    const meta = [];
    const ln = taskListId(t);
    if (ln) meta.push(listById(ln).name);
    if (t.date) meta.push(U.shortDate(t.date) + (taskEnd(t) !== t.date ? " – " + U.shortDate(taskEnd(t)) : ""));
    if (t.time) meta.push(t.time);
    if (t.pri) meta.push(["", "低", "中", "高"][t.pri] + "优先");
    (t.extras || []).forEach(function (x) {
      if (x && x.label && String(x.val == null ? "" : x.val).trim())
        meta.push(U.esc(x.label) + " " + U.esc(String(x.val).trim()));
    });
    if (t.note) meta.push(U.esc(t.note));
    if (meta.length) html += '<div class="bcmeta">' + meta.join(" · ") + "</div>";
    if (t.pri) html += '<i class="bpri p' + t.pri + '"></i>';
    html += "</div>";
    return html;
  }

  function boardView() {
    /* 清单里的单品属于那张清单，不在看板上单独成卡 */
    const tasks = Store.list("tasks").filter(function (t) { return !taskListId(t) && shownIn(t, "board"); });
    const open = tasks.filter(function (t) {
      return taskStatus(t) !== "done";
    }).length;

    let html = "";
    html += '<div class="page-head"><h2>看板</h2>';
    html += '<span class="sub">' + open + " 项未完成 · 共 " + tasks.length + ' 项</span><div class="spacer"></div>';
    html += '<button class="btn btn-primary" data-act="new-task">+ 新建卡片</button></div>';

    if (!tasks.length) {
      html += '<div class="empty" style="margin-bottom:14px"><span class="big">🗂️</span>还没有卡片，新建一条就会出现在「待处理」列</div>';
    }

    /* 勾了「展示在 看板」的打卡：在看板顶部排成一行今日打卡块 */
    const hbBoard = V.habitShownIn
      ? Store.list("habits").filter(function (h) { return V.habitShownIn(h, "board"); })
      : [];
    if (hbBoard.length) {
      const hbChecks = Store.list("habitChecks");
      const todayStr = U.todayStr();
      const onN = hbBoard.filter(function (h) {
        return hbChecks.some(function (c) { return c.habitId === h.id && c.date === todayStr; });
      }).length;
      html += '<div class="card hb-board"><div class="card-title"><h3>今日打卡</h3>' +
        '<span class="more">' + onN + "/" + hbBoard.length + ' 已完成</span></div><div class="hb-bchips">';
      hbBoard.forEach(function (h) {
        const on = hbChecks.some(function (c) { return c.habitId === h.id && c.date === todayStr; });
        html += '<button class="hb-bchip' + (on ? " on " + (h.color || "blue") : "") +
          '" data-act="toggle-check" data-id="' + h.id + '" data-date="' + todayStr + '">' +
          '<i class="hb-dot ' + (h.color || "blue") + '"></i>' + U.esc(h.name) +
          (on ? '<b>✓</b>' : "") + "</button>";
      });
      html += "</div></div>";
    }

    html += '<div class="board">';
    BOARD_COLS.forEach(function (col) {
      const list = tasks.filter(function (t) {
        return taskStatus(t) === col.v;
      });
      list.sort(function (a, b) {
        return (b.pri || 0) - (a.pri || 0) || (a.date || "9999").localeCompare(b.date || "9999");
      });
      html += '<div class="board-col" data-st="' + col.v + '">';
      html += '<div class="bc-head"><i class="bd" style="background:var(--' + col.c + ')"></i><b>' + col.t + "</b>";
      html += '<span class="n">' + list.length + "</span><div class=\"spacer\"></div>";
      html += '<button class="btn btn-sm btn-ghost" data-act="new-task-col" data-st="' + col.v + '" title="新建到' + col.t + '">＋</button></div>';
      html += '<div class="bc-body">';
      if (!list.length) html += '<div class="bc-empty">这一列还是空的</div>';
      list.forEach(function (t) {
        html += boardCard(t, col.v);
      });
      html += "</div></div>";
    });
    html += "</div>";
    html += '<p class="small muted" style="margin-top:12px">按住卡片拖到别的列就能换列；在电脑上也可以点卡片右上角的箭头移列，点卡片本身可以编辑。</p>';
    return html;
  };

  /* ================= 甘特图 ================= */
  function ganttView() {
    const today = U.todayStr();
    const span = V.state.ganttSpan === 28 ? 28 : 14;
    if (!V.state.ganttStart) V.state.ganttStart = U.addDays(today, -3);
    const start = V.state.ganttStart;
    const end = U.addDays(start, span - 1);
    /* 手机上把列宽收窄，两周能多看到几天，少滑几次；
       条宽不足时不再塞文字，免得只剩"交…"这种一个半字 */
    const narrow = (window.innerWidth || 360) <= 600;
    const colW = span === 28 ? (narrow ? 22 : 30) : (narrow ? 26 : 48);

    const rows = [];
    Store.list("tasks").forEach(function (t) {
      /* 清单里的单品归清单，不单独占一条甘特横条 */
      if (!t.date || taskListId(t) || !shownIn(t, "gantt")) return;
      rows.push({ k: "task", id: t.id, title: t.title, s: t.date, e: taskEnd(t), pri: t.pri || 0, done: taskStatus(t) === "done", act: "edit-task" });
    });
    /* 勾了「展示在 甘特」的打卡：把这一段里打过卡的日期画成方块，没记录就不占一条 */
    if (V.habitShownIn) {
      Store.list("habits").forEach(function (h) {
        if (!V.habitShownIn(h, "gantt")) return;
        const marks = Store.list("habitChecks")
          .filter(function (c) { return c.habitId === h.id; })
          .map(function (c) { return c.date; })
          .filter(function (d) { return U.diffDays(d, start) >= 0 && U.diffDays(d, end) <= 0; })
          .sort();
        if (!marks.length) return;
        rows.push({
          k: "habit", id: h.id, title: h.name,
          s: marks[0], e: marks[marks.length - 1], marks: marks,
          color: h.color || "blue", pri: 0, done: false, act: "go-habit",
        });
      });
    }

    const visible = rows.filter(function (r) {
      return U.diffDays(r.e, start) >= 0 && U.diffDays(r.s, end) <= 0;
    });
    visible.sort(function (a, b) {
      if (a.s !== b.s) return a.s.localeCompare(b.s);
      if (a.k !== b.k) {
        const rank = { habit: 1, task: 2 };
        return (rank[a.k] || 3) - (rank[b.k] || 3);
      }
      return String(a.title).localeCompare(String(b.title));
    });

    const todayIdx = U.diffDays(today, start);

    let html = "";
    /* 副标题用 M/D 短格式：四周模式下原文太长，会把 [两周|四周] 挤到第二行 */
    const md = function (s) { return Number(s.slice(5, 7)) + "/" + Number(s.slice(8, 10)); };
    const yr = (start.slice(0, 4) !== end.slice(0, 4)) ? "次年" : "";
    html += '<div class="page-head gantt-head"><h2>甘特</h2>';
    html += '<span class="sub">' + md(start) + " – " + yr + md(end) + " · " + visible.length + ' 项</span>';
    html += '<div class="spacer"></div>';
    html += '<div class="seg">';
    [
      [14, "两周"],
      [28, "四周"],
    ].forEach(function (x) {
      html += '<button class="' + (span === x[0] ? "on" : "") + '" data-act="gantt-span" data-span="' + x[0] + '">' + x[1] + "</button>";
    });
    html += "</div>";
    html += '<div class="g-nav">';
    html += '<button class="btn" data-act="gantt-prev">‹ 上一段</button>';
    html += '<button class="btn" data-act="gantt-today">今天</button>';
    html += '<button class="btn" data-act="gantt-next">下一段 ›</button>';
    html += '<button class="btn btn-primary" data-act="new-task">+ 新建任务</button></div></div>';

    html += '<div class="card gantt-card">';
    if (!visible.length) {
      html += '<div class="empty"><span class="big">📊</span>这一段没有任何任务或日程，换个时间段看看</div>';
    } else {
      html += '<div class="gantt-wrap"><div class="gantt" style="--colw:' + colW + "px;--cols:" + span + '">';
      html += '<div class="g-corner">任务 / 日期</div><div class="g-head">';
      for (let i = 0; i < span; i++) {
        const dstr = U.addDays(start, i);
        const wd = (U.parseYMD(dstr) || new Date()).getDay();
        const we = wd === 0 || wd === 6;
        const isToday = dstr === today;
        html += '<div class="gh' + (we ? " we" : "") + (isToday ? " now" : "") + '"><b>' + Number(dstr.slice(8)) + "</b><span>" + U.WEEK[wd].slice(1) + "</span></div>";
      }
      html += "</div>";

      const rowHtml = function (r) {
        const si = U.clamp(U.diffDays(r.s, start), 0, span);
        const ei = U.clamp(U.diffDays(r.e, start) + 1, 0, span);
        const left = si * colW;
        const w = Math.max(colW - 4, (ei - si) * colW - 4);
        const tip = r.title + "：" + r.s + (r.e !== r.s ? " ~ " + r.e : "");
        let s = "";
        s += '<div class="g-name" data-act="' + r.act + '" data-id="' + r.id + '" title="' + U.esc(tip) + '">';
        s += '<i class="gk ' + (r.k === "event" ? "ev" : r.k === "habit" ? "hb" : "tk p" + r.pri) + '"></i><span>' + U.esc(r.title) + "</span></div>";
        s += '<div class="g-track" style="background-image:repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px ' + colW + 'px)">';
        if (todayIdx >= 0 && todayIdx < span) {
          s += '<div class="g-now" style="left:' + (todayIdx * colW + colW / 2) + 'px"></div>';
        }
        /* 打卡行：这段里打过卡的日期各画一个小方块，块间留出空隙，
           否则连着两天打卡会连成一条，看着像一次跨两天的记录 */
        if (r.k === "habit") {
          const bw = Math.max(10, Math.min(14, colW - 12));
          (r.marks || []).forEach(function (d) {
            const i = U.diffDays(d, start);
            if (i < 0 || i >= span) return;
            s += '<div class="g-hbm" style="left:' + Math.round(i * colW + (colW - bw) / 2) + "px;width:" + bw + "px;background:var(--" + (r.color || "cat-accent") + ')" title="' + U.esc(d) + '"></div>';
          });
          s += "</div>";
          return s;
        }
        s += '<div class="g-bar ' + (r.k === "event" ? "ev" : "p" + r.pri) + (r.done ? " dn" : "") + '" ';
        s += 'style="left:' + left + "px;width:" + w + 'px" ';
        s += 'data-act="' + r.act + '" data-id="' + r.id + '" title="' + U.esc(tip) + '">';
        /* 条宽太窄就不塞字：手机上只剩"交…"这种半个字，不如纯色块配左列名字 */
        if (w >= 64) s += "<span>" + U.esc(r.title) + "</span>";
        s += "</div></div>";
        return s;
      };

      /* 条目多时按状态分三节，已完成默认收起，免得一屏全是打过勾的旧任务 */
      if (visible.length >= 6) {
        const cf = V.state.ganttCollapsed || (V.state.ganttCollapsed = { done: true });
        const gTodo = [], gDone = [], gHabit = [];
        visible.forEach(function (r) {
          if (r.k === "habit") gHabit.push(r);
          else if (r.done) gDone.push(r);
          else gTodo.push(r);
        });
        [
          ["todo", "进行中", gTodo],
          ["habit", "打卡", gHabit],
          ["done", "已完成", gDone],
        ].forEach(function (sec) {
          if (!sec[2].length) return;
          const key = sec[0];
          const isC = !!cf[key];
          html += '<div class="g-sec' + (isC ? " is-c" : "") + '" data-act="gantt-sec" data-sec="' + key + '">';
          html += "<b>" + sec[1] + '</b><span class="n">' + sec[2].length + '</span><span class="ar"></span></div>';
          if (!isC) sec[2].forEach(function (r) { html += rowHtml(r); });
        });
      } else {
        visible.forEach(function (r) { html += rowHtml(r); });
      }
      html += "</div></div>";
      html += '<div class="legend" style="margin-top:12px">';
      html += '<span><i style="background:var(--cat-accent)"></i>无优先级</span>';
      html += '<span><i style="background:var(--blue)"></i>低</span>';
      html += '<span><i style="background:var(--gold)"></i>中</span>';
      html += '<span><i style="background:var(--danger)"></i>高</span>';
      html += '<span><i style="background:var(--accent);opacity:.5;width:2px;height:12px"></i>今天</span>';
      html += '<span><i style="background:var(--cat-accent);border-radius:3px"></i>打卡</span></div>';
      html += '<p class="small muted" style="margin-top:8px">一条横条从开始日期画到结束日期；只有一天的任务就是一个小方块。左右滑动能看后面的日期，点横条可以改日期或状态。</p>';
    }
    html += "</div>";
    return html;
  };

  /* ================= 纪念日 ================= */
  const ANNIV_FOLD = 0;
  V.annivInfo = annivInfo;
  V.anniv = function () {
    const all = Store.list("anniv").map(function (a) {
      return { a: a, info: annivInfo(a), t: annivText(a) };
    });
    /* 三堆：还要等的（含已过期）、已经走过的。已过期的非循环项不再混在等待组里 */
    const soon = all.filter(function (x) { return (x.a.mode || "down") !== "up" && x.info.days >= 0; })
      .sort(function (x, y) { return x.info.days - y.info.days; });
    const expired = all.filter(function (x) { return (x.a.mode || "down") !== "up" && x.info.days < 0; })
      .sort(function (x, y) { return y.info.days - x.info.days; });
    /* 累计组按「离下次周年还有几天」排，比按起始日排更贴近「哪天真要到」 */
    const upList = all.filter(function (x) { return (x.a.mode || "down") === "up"; })
      .sort(function (x, y) {
        const kx = x.a.yearly ? x.info.days : 9999;
        const ky = y.a.yearly ? y.info.days : 9999;
        if (kx !== ky) return kx - ky;
        return x.info.passed - y.info.passed;
      });
    const past = upList.concat(expired);

    let html = "";
    html += '<div class="page-head"><h2>纪念日</h2><span class="sub">' + all.length + " 个日子</span><div class=\"spacer\"></div>";
    html += '<button class="btn btn-primary" data-act="new-anniv">+ 添加纪念日</button></div>';

    if (!all.length) {
      html += '<div class="empty"><span class="big">🎂</span>把重要的日子记下来，让时间有刻度</div>';
      return html;
    }

    function row(x, isPast) {
      const t = x.t;
      const down = (x.a.mode || "down") !== "up";
      const cls = "anniv-card" +
        (down && x.info.days === 0 ? " is-today" : (down && x.info.days > 0 && x.info.days <= 7 ? " is-soon" : "")) +
        (isPast && x.info.days < 0 ? " is-past" : "");
      return '<div class="' + cls + '" data-act="edit-anniv" data-id="' + x.a.id + '">' +
        '<div class="ac" style="background:' + annivTone(x.a) + '"></div>' +
        '<div class="an">' + U.esc(x.a.title) + (x.a.lunar && x.a.yearly ? '<i class="tag-lunar">农</i>' : "") + "</div>" +
        '<div class="abig">' + t.big + (t.unit ? "<small>" + t.unit + "</small>" : "") + "</div>" +
        '<div class="ad">' + U.esc(t.sub) + "</div>" +
        '<button class="an-del" data-act="anniv-menu" data-id="' + x.a.id + '" aria-label="更多操作">⋯</button>' +
        "</div>";
    }
    function section(title, list, fold) {
      if (!list.length) return "";
      const open = !!V.state.annivPastAll;
      const vis = fold && !open ? list.slice(0, ANNIV_FOLD) : list;
      /* 展开/收起放在组标题右侧，不再单独占一行 */
      const btn = fold && list.length > ANNIV_FOLD
        ? '<button class="anniv-more" data-act="anniv-past-all">' + (open ? "收起" : "展开全部 " + list.length + " 条") + "</button>"
        : "";
      let h = '<div class="anniv-sec"><b>' + title + "</b><span>" + list.length + " 条</span>" + btn + "</div>";
      h += vis.length ? '<div class="anniv-grid">' + vis.map(function (x) { return row(x, fold); }).join("") + "</div>" : "";
      return h;
    }

    html += section("还有多少天", soon, false);
    html += section("已经走过", past, true);
    return html;
  };

  /* ================= 统计 ================= */
  V.stats = function () {
    const today = U.todayStr();
    const tasks = Store.list("tasks").filter(inStats);
    const doneAll = tasks.filter((t) => t.done);
    const weekStart = U.weekBegin(today);
    const doneWeek = doneAll.filter((t) => t.doneAt && U.fmtDate(new Date(t.doneAt)) >= weekStart);
    const focusList = Store.list("focus");
    const focusTotal = focusList.reduce((s, f) => s + (f.min || 0), 0);
    const notes = Store.list("notes");
    const annivs = Store.list("anniv");
    const planMin = tasks.filter((t) => t.date === today && t.endTime && t.time)
      .reduce((s, t) => s + U.blockMin(t.time, t.endTime), 0);
    const rate = tasks.length ? Math.round(doneAll.length / tasks.length * 100) : 0;

    /* 账本 / 课程 / 人情 / 投资 / 账户口径 */
    const txns = Store.list("txns").filter(inStats);
    const courses = Store.list("courses");
    const gifts = Store.list("gifts");
    const invests = Store.list("invests");
    const accounts = Store.list("accounts");
    const nowMonth = today.slice(0, 7);
    let mInc = 0, mExp = 0, allInc = 0, allExp = 0;
    txns.forEach((t) => {
      const a = Number(t.amount) || 0;
      if (t.dir === "income") { allInc += a; if (mKey(t.date) === nowMonth) mInc += a; }
      else { allExp += a; if (mKey(t.date) === nowMonth) mExp += a; }
    });
    const giveG = gifts.filter((g) => g.dir === "give");
    const recvG = gifts.filter((g) => g.dir === "receive");
    const giveAmt = giveG.reduce((s, g) => s + Number(g.amount || 0), 0);
    const recvAmt = recvG.reduce((s, g) => s + Number(g.amount || 0), 0);
    const buyInv = invests.filter((i) => i.side === "buy");
    const sellInv = invests.filter((i) => i.side === "sell");
    const invNames = {};
    invests.forEach((i) => { if (i.name) invNames[i.name] = 1; });
    const weekDays = {};
    courses.forEach((c) => { if (c.weekday) weekDays[c.weekday] = 1; });
    const teachers = {};
    courses.forEach((c) => { if (c.teacher) teachers[c.teacher] = 1; });

    let html = "";
    html += '<div class="page-head"><h2>统计</h2><span class="sub">你的时间账本</span></div>';
    const fWeek = V.foldHead("stats-week", "本周概览");
    html += fWeek.open;
    html += '<div class="grid grid-4 stats-kpi" style="margin-bottom:16px">';
    html += '<div class="card kpi"><span class="k">本周完成待办</span><span class="v">' + doneWeek.length + "<small>项</small></span></div>";
    html += '<div class="card kpi"><span class="k">累计专注</span><span class="v">' + (focusTotal >= 60 ? (focusTotal / 60).toFixed(1) : focusTotal) + "<small>" + (focusTotal >= 60 ? "小时" : "分钟") + "</small></span></div>";
    html += '<div class="card kpi"><span class="k">待办完成率</span><span class="v">' + rate + "<small>%</small></span></div>";
    html += '<div class="card kpi"><span class="k">今日已规划</span><span class="v">' + planMin + "<small>分钟</small></span></div>";
    html += "</div>";
    html += fWeek.close;

    /* 月度趋势：记数值型打卡（体重、睡眠、喝水量这类填数字的习惯）。
       数据直接来自 habitChecks，不再读已经停用的 weights / sleeps。 */
    const sm = V.statsMonth();
    const valRows = hbValueSeries(sm);
    const fTrend = V.foldHead("stats-trend", "月度趋势");
    html += fTrend.open;
    html += '<div class="card ms-card">';
    html += '<div class="ms-nav" style="justify-content:flex-end;margin-bottom:6px">';
    html += '<button class="ms-btn" data-act="stats-month-prev" aria-label="上个月">‹</button>';
    html += '<span class="ms-label">' + monthLabel(sm) + "</span>";
    html += '<button class="ms-btn" data-act="stats-month-next" aria-label="下个月"' + (sm >= nowMonth ? " disabled" : "") + ">›</button>";
    html += "</div>";
    if (!valRows.length) {
      html += '<div class="ms-empty">还没有「记数值」的打卡，新建一条就能在这里看趋势</div>';
    } else {
      valRows.forEach(function (r, i) {
        html += '<div class="ms-row"><div class="ms-title"><b>' + U.esc(r.name) + "</b><span>" + r.text + "</span></div>";
        html += r.nums.length
          ? '<canvas id="chart-hbv-' + i + '" height="104"></canvas>'
          : '<div class="ms-empty">这个月还没有记录</div>';
        html += "</div>";
      });
    }
    html += "</div>";
    html += fTrend.close;

    /* 勾了「展示在 统计」的打卡：这里给一份周期完成度一览 */
    const hbStats = V.habitShownIn
      ? Store.list("habits").filter(function (h) { return V.habitShownIn(h, "stats"); })
      : [];
    if (hbStats.length) {
      const allChecks = Store.list("habitChecks");
      const fHabitS = V.foldHead("stats-habit", "打卡", '<span class="sub">' + hbStats.length + " 个</span>");
      html += fHabitS.open;
      html += '<div class="card">';
      hbStats.forEach(function (h) {
        const mine = allChecks.filter(function (c) { return c.habitId === h.id; });
        const nodes = V.habitGrid ? V.habitGrid(h) : [];
        const onN = nodes.filter(function (n) { return n.on; }).length;
        const cyc = V.habitCycleOf ? V.habitCycleOf(h) : "day";
        const unit = cyc === "month" ? "个月" : cyc === "year" ? "年" : "天";
        const mN = mine.filter(function (c) { return c.date.slice(0, 7) === nowMonth; }).length;
        /* 记数值型：报本月最后一次的数值与达标格数，不报次数 */
        const isVal = V.habitModeOf && V.habitModeOf(h) === "value";
        const okN = nodes.filter(function (n) { return n.ok; }).length;
        const mVal = isVal
          ? mine
            .filter(function (c) { return c.date.slice(0, 7) === nowMonth && V.habitCheckVal(c) != null; })
            .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })
          : [];
        const tail = isVal
          ? (mVal.length
            ? "本月 " + V.habitNumText(V.habitCheckVal(mVal[mVal.length - 1])) + " " + U.esc(V.habitTargetUnit(h)) + " · 达标 " + okN + "/7"
            : "本月还没记 · 达标 " + okN + "/7")
          : onN + "/7 " + unit + " · 本月 " + mN + " 次";
        html += '<div class="kv" style="margin-bottom:8px"><span><i class="hb-dot ' + (h.color || "blue") + '"></i>' +
          U.esc(h.name) + " · " + U.esc(V.habitCycleLabel ? V.habitCycleLabel(h) : "") + "</span><b>" +
          tail + "</b></div>";
      });
      /* 这一块只放勾了「展示在 统计」的习惯，界面上得说清楚，否则用户会以为少了几条 */
      const allHabits = Store.list("habits");
      const hiddenN = allHabits.length - hbStats.length;
      html += '<div class="small muted" style="margin-top:2px">只显示勾了「展示」里统计的习惯 · ' +
        hbStats.length + " / " + allHabits.length + " 个" +
        (hiddenN > 0 ? "，剩下 " + hiddenN + " 个可在编辑打卡里勾上" : "") + "</div>";
      html += "</div>";
      html += fHabitS.close;
    } else if (Store.list("habits").length) {
      const fHabitS = V.foldHead("stats-habit", "打卡");
      html += fHabitS.open;
      html += '<div class="card">';
      html += '<div class="ms-empty">还没有打卡勾了「展示在 统计」，在编辑打卡的「展示」里勾一下就会列在这里</div>';
      html += "</div>";
      html += fHabitS.close;
    }

    const fLedger = V.foldHead("stats-ledger", "收支与课程");
    html += fLedger.open;
    html += '<div class="grid grid-4 stats-kpi" style="margin-bottom:16px">';
    html += '<div class="card kpi"><span class="k">本月支出</span><span class="v" style="font-size:18px">' + fmtMoney(mExp) + "</span></div>";
    html += '<div class="card kpi"><span class="k">本月收入</span><span class="v" style="font-size:18px">' + fmtMoney(mInc) + "</span></div>";
    html += '<div class="card kpi"><span class="k">课程门数</span><span class="v">' + courses.length + "<small>门</small></span></div>";
    html += '<div class="card kpi"><span class="k">人情往来</span><span class="v">' + gifts.length + "<small>笔</small></span></div>";
    html += "</div>";
    html += fLedger.close;

    const fWeek7 = V.foldHead("stats-week7", "近 7 天趋势");
    html += fWeek7.open;
    html += '<div class="stats-grid">';
    html += '<div class="card"><div class="card-title"><h3>近 7 天专注时长（分钟）</h3></div><canvas id="chart-focus" height="200"></canvas></div>';
    html += '<div class="card"><div class="card-title"><h3>近 7 天完成待办（项）</h3></div><canvas id="chart-task" height="200"></canvas></div>';
    html += '<div class="card"><div class="card-title"><h3>近 7 天支出（元）</h3></div><canvas id="chart-expense" height="200"></canvas></div>';
    html += '<div class="card"><div class="card-title"><h3>内容分布</h3></div><canvas id="chart-mix" height="180"></canvas>';
    html += '<div class="legend"><span><i style="background:var(--blue)"></i>待办 ' + tasks.length + "</span>";
    html += '<span><i style="background:var(--gold)"></i>纪念日 ' + annivs.length + "</span>";
    html += '<span><i style="background:var(--purple)"></i>课程 ' + courses.length + "</span>";
    html += '<span><i style="background:var(--olive)"></i>流水 ' + txns.length + "</span></div></div>";
    html += "</div>";
    html += fWeek7.close;

    const fMisc = V.foldHead("stats-misc", "明细汇总");
    html += fMisc.open;
    html += '<div class="card"><div class="card-title"><h3>数据概览</h3></div>';
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">最早记录</span><span class="v" style="font-size:15px">' + earliestDate(notes, tasks, annivs) + "</span></div>";
    const annivDown = annivs.filter((a) => (a.mode || "down") !== "up")
      .map((a) => ({ a: a, d: V.annivInfo(a).days }))
      .filter((x) => x.d >= 0).sort((x, y) => x.d - y.d);
    if (annivDown.length) {
      html += '<div class="kpi" style="margin-bottom:10px"><span class="k">最近的日子</span><span class="v" style="font-size:13px">' +
        annivDown.slice(0, 3).map((x) => U.esc(x.a.title) + " " + (x.d === 0 ? "今天" : x.d + " 天")).join("　") + "</span></div>";
    }
    const toYearEnd = U.diffDays(today.slice(0, 4) + "-12-31", today);
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">今年还剩</span><span class="v" style="font-size:15px">' +
      annivDown.filter((x) => x.d <= toYearEnd).length + " 个日子</span></div>";
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">最近同步</span><span class="v" style="font-size:15px">' + U.esc(Store.lastSyncText()) + "</span></div>";
    const totalRec = notes.length + tasks.length + annivs.length + focusList.length + txns.length + gifts.length + invests.length + courses.length + accounts.length;
    html += '<div class="kpi"><span class="k">记录总数</span><span class="v" style="font-size:15px">' + totalRec + " 条</span></div>";
    html += "</div>";

    html += '<div class="card"><div class="card-title"><h3>收支 · 人情 · 投资</h3></div>';
    html += '<div class="kv" style="margin-bottom:8px"><span>累计收入</span><b>' + fmtMoney(allInc) + "</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>累计支出</span><b>' + fmtMoney(allExp) + "</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>累计结余</span><b>' + fmtMoney(allInc - allExp) + "</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>人情送出</span><b>' + giveG.length + " 笔 · " + fmtMoney(giveAmt) + "</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>人情收到</span><b>' + recvG.length + " 笔 · " + fmtMoney(recvAmt) + "</b></div>";
    html += '<div class="kv"><span>投资买卖</span><b>买入 ' + buyInv.length + " 笔 / 卖出 " + sellInv.length + " 笔 · 品种 " + Object.keys(invNames).length + "</b></div>";
    html += "</div>";

    html += '<div class="card"><div class="card-title"><h3>课程与账户</h3></div>';
    html += '<div class="kv" style="margin-bottom:8px"><span>本周节次</span><b>' + courses.filter((c) => courseInWeek(c, weekOf(today))).length + " 节</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>覆盖星期</span><b>' + Object.keys(weekDays).length + " 天</b></div>";
    html += '<div class="kv" style="margin-bottom:8px"><span>任课老师</span><b>' + Object.keys(teachers).length + " 位</b></div>";
    html += '<div class="kv"><span>资金账户</span><b>' + accounts.length + " 个</b></div>";
    html += "</div>";
    html += fMisc.close;
    return html;
  };

  function earliestDate(notes, tasks, annivs) {
    const stamps = [];
    notes.forEach((n) => n.createdAt && stamps.push(n.createdAt));
    tasks.forEach((n) => n.createdAt && stamps.push(n.createdAt));
    const min = stamps.length ? Math.min.apply(null, stamps) : 0;
    if (!min) return "暂无";
    const d = new Date(min);
    return d.getFullYear() + "-" + U.pad(d.getMonth() + 1) + "-" + U.pad(d.getDate());
  }

  /* ================= 设置 ================= */
  function expireStatus(expire) {
    if (!expire) return { cls: "green", text: "长期有效" };
    const today = U.todayStr();
    if (today > expire) return { cls: "rose", text: "已过期" };
    if (today > U.addDays(expire, -90)) return { cls: "gold", text: "临近到期" };
    return { cls: "green", text: "有效" };
  }

  function historyStatus() {
    const m = Store.meta;
    if (!m.historyFetchAt) return { cls: "gold", text: "未抓取", time: "尚未抓取过" };
    const timeText = U.relTime(m.historyFetchAt) + "（" + m.historyFetchDate + "）";
    if (!m.historyOk) return { cls: "rose", text: "上次失败", time: timeText };
    if (m.historyFetchDate !== U.todayStr()) return { cls: "gold", text: "跨天未更新", time: timeText };
    return { cls: "green", text: "今日已更新", time: timeText };
  }

  function dataSourceItem(meta) {
    const st = expireStatus(meta.expire);
    let html = '<div class="data-item">';
    html += '<div class="di-head"><b>' + U.esc(meta.name) + '</b><span class="chip ' + st.cls + '">' + st.text + "</span></div>";
    html += '<div class="di-meta">覆盖范围：' + U.esc(meta.range) + "</div>";
    html += '<div class="di-meta">来源：' + U.esc(meta.source) + "</div>";
    html += '<div class="di-meta">内置日期：' + U.esc(meta.builtAt) + (meta.expire ? "｜到期：" + U.esc(meta.expire) : "") + "</div>";
    if (meta.reference) {
      html += '<div class="di-meta">参考：<a class="di-link" href="' + U.esc(meta.reference) + '" target="_blank" rel="noopener">' + U.esc(meta.reference) + "</a></div>";
    }
    html += "</div>";
    return html;
  }

  /* 回收站：只列已经打了删除标记的记录，可以还原或彻底抹掉 */
  V.trash = function () {
    const list = typeof Store.trash === "function" ? Store.trash() : [];
    let html = "";
    html += '<div class="trash-wrap">';
    html += '<div class="page-head"><h2>回收站</h2><span class="sub">删除的记录还留在本机</span></div>';
    html += '<div class="row" style="margin-bottom:12px">';
    html += '<button class="btn btn-sm" data-act="trash-back">← 返回设置</button><span style="flex:1"></span>';
    if (list.length) html += '<button class="btn btn-sm btn-danger" data-act="trash-clear">全部清空</button>';
    html += "</div>";
    if (!list.length) {
      html += '<p class="small muted">回收站是空的。删除待办、日记、收支这类记录后会先来这里，随时能还原。</p>';
      html += "</div>";
      return html;
    }
    html += '<p class="small muted" style="margin-bottom:10px">共 ' + list.length + " 条。还原后记录回到原来的页面；彻底删除只抹掉这台机器上的副本，对端若还有会同步回来。</p>";
    html += '<div class="trash-list">';
    list.slice(0, 200).forEach(function (t) {
      html += '<div class="trash-row">';
      html += '<div class="tr-body"><b>' + U.esc(t.title) + "</b>";
      html += '<span class="tr-meta">' + U.esc(t.kindLabel) + "｜删除于 " + U.esc(U.relTime(t.at)) + "</span></div>";
      html += '<div class="tr-acts">';
      html += '<button class="btn btn-sm" data-act="trash-restore" data-kind="' + t.kind + '" data-id="' + t.id + '">还原</button>';
      html += '<button class="btn btn-sm btn-ghost" data-act="trash-purge" data-kind="' + t.kind + '" data-id="' + t.id + '">彻底删</button>';
      html += "</div></div>";
    });
    if (list.length > 200) html += '<p class="small muted">只显示最近 200 条，更早的请先清空再处理。</p>';
    html += "</div>";
    html += "</div>";
    return html;
  };

  /* 时间选择：24 小时制自己排，避开原生 time 控件按系统地区显示成「下午 10:00」 */
  function hOpts(cur) {
    const c = U.pad(Math.min(23, Math.max(0, +cur || 0)));
    let o = "";
    for (let i = 0; i < 24; i++) {
      const v = U.pad(i);
      o += '<option value="' + v + '"' + (v === c ? " selected" : "") + ">" + v + "</option>";
    }
    return o;
  }
  function mOpts(cur) {
    let c = String(cur == null ? "" : cur);
    if (c.length === 1) c = "0" + c;
    const okMin = /^[0-5][0-9]$/.test(c);
    let o = "";
    /* 存进来的分钟不是 5 的倍数（手工改过数据）时补一项，避免下拉显示空白 */
    if (okMin && +c % 5 !== 0) o += '<option value="' + c + '" selected>' + c + "</option>";
    for (let i = 0; i < 60; i += 5) {
      const v = U.pad(i);
      o += '<option value="' + v + '"' + (v === c ? " selected" : "") + ">" + v + "</option>";
    }
    return o;
  }
  function timeSel(prefix, hm, attrs) {
    const p = String(hm || "00:00").split(":");
    const a = attrs || "";
    return '<select id="' + prefix + '-h" ' + a + ">" + hOpts(p[0]) + "</select>" +
      '<select id="' + prefix + '-m" ' + a + ">" + mOpts(p[1]) + "</select>";
  }

  /* 备份块「存到手机」那行说明：改份数后要原地刷新，所以单独抽出来 */
  V.backupSizeText = function (bytes) {
    const b = +bytes || 0;
    if (b < 1048576) return Math.max(1, Math.round(b / 1024)) + " KB";
    return (b / 1048576).toFixed(1) + " MB";
  };

  V.backupStoreSub = function (bi) {
    const info = bi || ((window.App && App.backupInfo) ? App.backupInfo() : { count: 0, latest: null });
    if (!info.latest) return "还没有存过";
    const dt = new Date(info.latest.at);
    return "最近一份 " + (dt.getMonth() + 1) + "月" + dt.getDate() + "日 " +
      ("0" + dt.getHours()).slice(-2) + ":" + ("0" + dt.getMinutes()).slice(-2) +
      " · " + V.backupSizeText(info.latest.size) + " · 共 " + info.count + " 份";
  };

  V.settings = function () {
    if (V.state.trashOpen) return V.trash();
    const s = Store.settings;
    const theme = s.theme;
    const tauriOk = !!(window.__TAURI__ && window.__TAURI__.core);

    let html = "";
    html += '<div class="page-head"><h2>设置</h2><span class="sub">外观、同步与数据</span></div>';

    const secHead = function (sec, title, right) {
      const collapsed = V.state.secCollapse[sec] ? " sec-collapsed" : "";
      let h = '<div class="card-title sec-head" data-act="toggle-sec" data-sec="' + sec + '">';
      h += '<span class="sec-arrow"></span><h3>' + title + "</h3><span style=\"flex:1\"></span>";
      if (right) h += right;
      h += "</div>";
      return '<div class="card sec' + collapsed + '" data-sec="' + sec + '" style="margin-bottom:16px">' + h + '<div class="card-body">';
    };

    html += secHead("appearance", "外观与偏好");
    html += '<div class="settings-row"><div class="sl"><b>明暗</b><span>浅色纸感 / 深色夜读</span></div><div class="seg">';
    html += '<button class="' + (theme !== "dark" ? "on" : "") + '" data-act="set-theme" data-v="light">浅色</button>';
    html += '<button class="' + (theme === "dark" ? "on" : "") + '" data-act="set-theme" data-v="dark">深色</button></div></div>';
    const tone = toneOf(s.tone);
    html += '<div class="settings-row"><div class="sl"><b>主题色</b><span>换一套纸色和强调色，浅色与深色各有一套</span></div>';
    html += '<div class="tones">';
    TONES.forEach(function (t) {
      html += '<button class="tonebtn' + (t.v === tone ? " on" : "") + '" data-act="set-tone" data-v="' + t.v + '">';
      html += '<i style="background:' + t.c + '"></i>' + t.t + "</button>";
    });
    html += "</div></div>";
    const bg = s.bg || "spring";
    html += '<div class="settings-row"><div class="sl"><b>背景</b><span>选择季节背景；自定义可上传本地图片，建议 16:9、不超过 2MB</span></div>';
    html += '<div class="bg-btns"><div class="seg">';
    [["spring", "春"], ["summer", "夏"], ["autumn", "秋"], ["winter", "冬"]].forEach(function (b) {
      html += '<button class="' + (bg === b[0] ? "on" : "") + '" data-act="set-bg" data-v="' + b[0] + '">' + b[1] + "</button>";
    });
    html += '</div><button class="btn btn-sm" data-act="pick-custom-bg">自定义</button>';
    html += '<input type="file" id="set-bg-file" accept="image/*" hidden></div></div>';
    const wk = s.weekStart === "sun" ? "sun" : "mon";
    html += '<div class="settings-row"><div class="sl"><b>周起始</b><span>日历的一周从哪天算起，也会改变「本周」统计的口径</span></div><div class="seg">';
    html += '<button class="' + (wk === "mon" ? "on" : "") + '" data-act="set-wkstart" data-v="mon">周一</button>';
    html += '<button class="' + (wk === "sun" ? "on" : "") + '" data-act="set-wkstart" data-v="sun">周日</button></div></div>';
    /* 首屏默认视图：决定每次打开 App 先落在哪个页面 */
    const hv = String(s.homeView || "calendar");
    html += '<div class="settings-row stack"><div class="sl"><b>首屏默认视图</b><span>每次打开 App 先落到哪个页面</span></div><div class="seg seg-5">';
    [["record", "手账"], ["calendar", "日历"], ["board", "看板"], ["gantt", "甘特"], ["stats", "统计"]].forEach(function (it) {
      html += '<button class="' + (hv === it[0] ? "on" : "") + '" data-act="set-homeview" data-v="' + it[0] + '">' + it[1] + "</button>";
    });
    html += "</div></div>";
    const dn = s.density === "compact" ? "compact" : "normal";
    html += '<div class="settings-row"><div class="sl"><b>界面密度</b><span>紧凑模式压小行高和间距，一屏能多看几条</span></div><div class="seg">';
    html += '<button class="' + (dn === "normal" ? "on" : "") + '" data-act="set-density" data-v="normal">标准</button>';
    html += '<button class="' + (dn === "compact" ? "on" : "") + '" data-act="set-density" data-v="compact">紧凑</button></div></div>';
    html += '<div class="settings-row"><div class="sl"><b>减少动效</b><span>关掉翻页和进场动画，老机型更跟手</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-reduce-motion" ' + (s.reduceMotion ? "checked" : "") + "></label></div>";
    /* 免打扰：命中的提醒照常进通知栏，只是走静默渠道，不响不震 */
    html += '<div class="settings-row"><div class="sl"><b>免打扰时段</b><span>这段时间的提醒只静默出现在通知栏，不响铃不震动</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-dnd" ' + (s.dndOn === true ? "checked" : "") + "></label></div>";
    html += '<div class="settings-row stack"><div class="sl"><b>免打扰起止</b><span>24 小时制，可以跨午夜，例如 22:00 到次日 07:00</span></div><div class="dnd-range">';
    html += '<div class="dnd-line"><span>从</span>' + timeSel("set-dnd-from", s.dndFrom || "22:00", 'data-dnd="from"') + "</div>";
    html += '<div class="dnd-line"><span>到</span>' + timeSel("set-dnd-to", s.dndTo || "07:00", 'data-dnd="to"') + "</div>";
    html += "</div></div>";
    /* 每日收尾：到点汇总当天还剩几件，配合免打扰一起用不会吵 */
    html += '<div class="settings-row"><div class="sl"><b>每日收尾提醒</b><span>到点汇总今天还剩几件没做完</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-daily-review" ' + (s.dailyReview === true ? "checked" : "") + "></label></div>";
    if (s.dailyReview === true) {
      html += '<div class="settings-row stack"><div class="sl"><b>收尾时间</b><span>每天这个点提醒一次，改完立刻生效</span></div>';
      html += '<div class="dnd-line">' + timeSel("set-daily", s.dailyReviewAt || "21:30", 'data-daily="1"') + "</div></div>";
    }
    html += '<div class="settings-row"><div class="sl"><b>系统通知</b><span>到点由系统通知栏提醒，App 没打开或被杀也会响</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-sys-remind" ' + (s.sysRemind !== false ? "checked" : "") + "></label></div>";
    /* 提醒链路自检：这几项只有原生知道，拿不到桥就整块不出现 */
    const st = (window.App && typeof App.remindStatus === "function") ? App.remindStatus() : null;
    if (st) {
      const impText = st.imp >= 4 ? "横幅 + 声音" : st.imp === 3 ? "有声音" : st.imp === 2 ? "不发声" : st.imp < 0 ? "渠道缺失" : "静音";
      const notifOk = st.notif !== false;
      const bgOk = st.bg === true;
      html += '<div class="remind-check">';
      html += '<div class="rc-row"><span class="rc-k">通知权限</span><span class="chip ' + (notifOk ? "green" : "rose") + '">' + (notifOk ? "已开" : "已关") + "</span>";
      if (!notifOk) html += '<button class="btn btn-sm" data-act="open-notif-settings">去开启</button>';
      html += "</div>";
      html += '<div class="rc-row"><span class="rc-k">响铃级别</span><span class="chip ' + (st.imp >= 4 ? "green" : "gold") + '">' + impText + "</span>";
      html += '<span class="rc-hint">' + (st.imp >= 4 ? "" : "被系统压低了，横幅可能不弹") + "</span></div>";
      html += '<div class="rc-row"><span class="rc-k">后台运行</span><span class="chip ' + (bgOk ? "green" : "gold") + '">' + (bgOk ? "已豁免" : "未豁免") + "</span>";
      if (!bgOk) html += '<button class="btn btn-sm" data-act="open-battery-settings">去设置</button>';
      html += "</div>";
      html += '<div class="rc-row"><span class="rc-k">精确闹钟</span><span class="chip ' + (st.exact ? "green" : "gold") + '">' + (st.exact ? "已授权" : "降级宽松") + "</span></div>";
      html += '<div class="rc-row"><span class="rc-k">已排提醒</span><span class="chip blue">' + (st.sched || 0) + " 条</span>";
      html += '<span style="flex:1"></span><button class="btn btn-sm" data-act="remind-reschedule">重排</button>';
      html += '<button class="btn btn-sm btn-ghost" data-act="remind-recheck">刷新</button></div>';
      html += "</div>";
    }
    html += '<div class="settings-row"><div class="sl"><b>提前响</b><span>比任务开始时间早多少响铃；只影响系统通知，应用内弹窗仍按准点</span></div><div class="seg">';
    const lead = Math.max(0, +s.leadMin || 0);
    [[0, "准点"], [5, "5 分钟"], [15, "15 分钟"], [30, "30 分钟"]].forEach(function (it) {
      html += '<button class="' + (lead === it[0] ? "on" : "") + '" data-act="set-lead" data-v="' + it[0] + '">' + it[1] + "</button>";
    });
    html += "</div></div>";
    html += '<div class="settings-row"><div class="sl"><b>声音与震动</b><span>关掉后提醒只在通知栏静默出现，不响铃不震动</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-sound" ' + (s.remindSound !== false ? "checked" : "") + "></label></div>";
    html += '<div class="settings-row"><div class="sl"><b>应用内弹窗</b><span>开着 App 时，对 10 分钟内到点的待办再弹一次</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-remind" ' + (s.remind ? "checked" : "") + "></label></div>";
    html += '<div class="settings-row"><div class="sl"><b>纪念日提醒</b><span>有纪念日快到了就弹一句，与上面的到点提醒互不影响</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-anniv-remind" ' + (s.annivRemind !== false ? "checked" : "") + "></label></div>";
    html += '<div class="settings-row"><div class="sl"><b>提前几天</b><span>纪念日进入这个天数范围才提醒</span></div><div class="seg">';
    [1, 3, 7, 30].forEach(function (n) {
      html += '<button class="' + ((+s.annivAhead || 7) === n ? "on" : "") + '" data-act="set-anniv-ahead" data-v="' + n + '">' + n + " 天</button>";
    });
    html += "</div></div>";
    html += '<div class="settings-row"><div class="sl"><b>专注时长</b><span>番茄钟单次专注与休息时长（分钟）</span></div>';
    html += '<div class="row"><input type="number" min="5" max="120" id="set-pomo" value="' + s.pomodoro + '" style="width:76px">';
    html += '<input type="number" min="1" max="60" id="set-rest" value="' + s.rest + '" style="width:76px">';
    html += '<button class="btn btn-sm" data-act="save-pomo">保存</button></div></div>';
    html += "</div></div>";

    /* 同步 */
    const syncChip = '<span class="chip ' + (window.App && App.syncInfo && App.syncInfo.running ? "green" : "") + '">' + (window.App && App.syncInfo && App.syncInfo.running ? "服务运行中" : "服务未运行") + "</span>";
    html += secHead("sync", "局域网同步", syncChip);
    html += '<p class="small muted" style="margin-bottom:12px">同一 WiFi 下，手机和电脑连到同一个同步地址，数据会按记录自动合并（以最后修改为准）。</p>';
    html += '<div class="form-grid">';
    html += '<div class="field"><label>本机被其他设备访问的地址（对方填这个）</label><div class="url-box" id="local-url">' + (window.App && App.syncInfo && App.syncInfo.url ? App.syncInfo.url : "服务未启动") + "</div></div>";
    html += '<div class="field"><label>本设备名称</label><input type="text" id="set-device" value="' + U.esc(s.device) + '"></div>';
    html += "</div>";
    html += '<div class="field" style="margin-top:12px"><label>要连接的对方设备地址（在下方设备列表选，或手动填）</label><div class="row">';
    html += '<input type="text" id="set-sync-url" value="' + U.esc(s.syncUrl) + '" placeholder="http://192.168.1.10:8770" style="flex:1">';
    html += '<button class="btn" data-act="save-sync">保存</button>';
    html += '<button class="btn" data-act="test-sync">测试</button>';
    html += "</div></div>";
    html += '<div class="field" style="margin-top:12px"><div class="row" style="justify-content:space-between"><label style="margin:0">局域网可用设备</label>';
    html += '<button class="btn" data-act="scan-sync">扫描设备</button></div>';
    html += '<div id="sync-device-list" class="device-list"><p class="small muted">点「扫描设备」自动查找同一 WiFi 下已开启同步服务的设备。</p></div></div>';
    html += '<div class="field" style="margin-top:12px"><label>同步共享口令（两台设备填同一个，局域网同步也需校验）</label><div class="row">';
    html += '<input type="password" id="set-sync-pass" value="' + U.esc(s.syncPass || "") + '" placeholder="例如：mybook2026" style="flex:1">';
    html += "</div></div>";
    html += '<div class="settings-row" style="margin-top:10px"><div class="sl"><b>自动同步</b><span>每 60 秒与服务器比对一次</span></div>';
    html += '<label class="switch"><input type="checkbox" id="set-autosync" ' + (s.autoSync ? "checked" : "") + "></label></div>";
    html += '<div class="row" style="margin-top:12px;justify-content:space-between;flex-wrap:wrap">';
    html += '<div class="kv"><span>上次同步</span><b id="sync-text">' + U.esc(Store.lastSyncText()) + "</b><span>｜记录</span><b>" + (window.App && App.syncInfo ? App.syncInfo.records : 0) + "</b></div>";
    html += '<div class="row"><button class="btn btn-primary" data-act="sync-now">立即同步</button>';
    if (tauriOk) html += '<button class="btn" data-act="sync-toggle">' + (window.App && App.syncInfo && App.syncInfo.running ? "停止服务" : "启动服务") + "</button>";
    html += "</div></div>";
    html += '<div class="sync-status" id="syncBadge"><span class="dot"></span><span id="sync-status-text"></span></div>';
    html += "</div></div>";

    /* 数据更新：联网来源与内置离线数据清单 */
    const hs = historyStatus();
    html += secHead("update", "数据更新", '<span class="sub">联网来源与内置离线数据</span>');

    html += '<div class="data-group"><b>联网调取（运行时请求）</b></div>';
    html += '<div class="data-item">';
    html += '<div class="di-head"><b>历史上的今天</b><span class="chip ' + hs.cls + '">' + hs.text + "</span></div>";
    html += '<div class="di-meta">接口地址：https://tmini.net/api/today?type=json</div>';
    html += '<div class="di-meta">最近抓取：' + U.esc(hs.time) + "</div>";
    html += '<div class="di-meta">更新规则：接口只返回当天事件；跨天后再次打开面板会自动重新抓取，同一天内复用本次缓存。</div>';
    html += '<div class="di-acts"><button class="btn btn-sm" data-act="refresh-history">立即重新抓取</button></div>';
    html += "</div>";
    html += '<div class="data-item">';
    html += '<div class="di-head"><b>局域网同步记录</b><span class="chip blue">用户服务器</span></div>';
    html += '<div class="di-meta">来源：你在「局域网同步」里填写的服务器地址，请求 /api/info 与 /api/sync；只在同一 WiFi 下与你自己的设备交换日程、待办等记录，不经过公共网站。</div>';
    html += "</div>";

    html += '<div class="data-group"><b>内置离线数据（随安装包打包，本机不联网更新）</b></div>';
    html += dataSourceItem(window.Lunar.meta);
    html += dataSourceItem(window.CalData.meta.terms);
    html += dataSourceItem(window.CalData.meta.fest);
    html += dataSourceItem(window.CalData.meta.assets);

    html += '<p class="small muted" style="margin-top:10px">内置表随软件版本更新；到期后请升级软件。在表内日期范围内，日历仍按原表显示节气与节假日标记。</p>';
    html += "</div></div>";

    /* 数据 */
    html += secHead("backup", "数据备份");
    /* 本机备份：安卓和桌面各有一套落地方式，前端只看 App.backupInfo() 的缓存 */
    const bi = (window.App && typeof App.backupInfo === "function") ? App.backupInfo() : { ok: false, kind: "", count: 0, latest: null };
    if (bi.ok) {
      const keepN = +Store.settings.backupKeep || 7;
      const onPhone = bi.kind === "android";
      html += '<div class="settings-row"><div class="sl"><b>每天自动备份</b><span id="backup-auto-sub">每次打开应用存一份，保留最近 ' + keepN + ' 份' + (onPhone ? "；卸载应用时一起清掉" : "") + '</span></div>';
      html += '<label class="switch"><input type="checkbox" id="set-auto-backup" ' + (Store.settings.autoBackup !== false ? "checked" : "") + "></label></div>";
      html += '<div class="settings-row"><div class="sl"><b>保留份数</b><span>超出的自动删最旧的</span></div>';
      html += '<select id="set-backup-keep">' + [3, 7, 14, 30].map(function (n) {
        return '<option value="' + n + '"' + (keepN === n ? " selected" : "") + ">" + n + " 份</option>";
      }).join("") + "</select></div>";
      html += '<div class="settings-row"><div class="sl"><b>' + (onPhone ? "存到手机" : "存到本机") + '</b><span id="backup-store-sub">' + U.esc(V.backupStoreSub(bi)) + "</span></div>";
      html += '<div class="row"><button class="btn btn-sm" data-act="backup-now">立即备份</button>';
      html += '<button class="btn btn-sm" data-act="backup-restore"' + (bi.count ? "" : " disabled") + ">恢复</button>";
      if (!onPhone) html += '<button class="btn btn-sm" data-act="backup-open">打开文件夹</button>';
      html += "</div></div>";
    }
    html += '<div class="settings-row"><div class="sl"><b>导出数据</b><span>生成 JSON 备份文件，可导入到任意设备</span></div>';
    html += '<button class="btn" data-act="export">导出 JSON</button></div>';
    html += '<div class="settings-row"><div class="sl"><b>导入数据</b><span>与现有记录按 id 合并，不会清空已有内容</span></div>';
    html += '<div class="row"><input type="file" id="import-file" accept=".json,application/json" style="display:none">';
    html += '<button class="btn" data-act="import">选择文件</button></div></div>';
    html += '<div class="settings-row"><div class="sl"><b>清空全部数据</b><span>不可恢复，建议先导出备份</span></div>';
    html += '<button class="btn btn-danger" data-act="clear">清空</button></div>';
    const trashN = typeof Store.trash === "function" ? Store.trash().length : 0;
    html += '<div class="settings-row"><div class="sl"><b>回收站</b><span>删掉的待办、日记、收支先放在这里，能还原</span></div>';
    html += '<button class="btn btn-sm" data-act="open-trash">' + (trashN ? "查看 " + trashN + " 条" : "空的") + "</button></div>";
    html += "</div></div>";

    html += secHead("about", "关于");
    const ver = (window.App && typeof App.appVersion === "function") ? App.appVersion() : "";
    html += '<div class="kv" style="margin-bottom:6px"><span>版本</span><b id="app-ver">' + U.esc(ver || "读取中") + "</b></div>";
    html += '<div class="kv" style="margin-bottom:6px"><span>数据文件</span><b>' + U.esc((window.App && App.syncInfo && App.syncInfo.dataPath) || "本地浏览器存储") + "</b></div>";
    html += '<p class="small muted" style="margin-top:8px">数据默认保存在本机，同步时才与服务器交换；服务器这台电脑不联网也能用，只要手机连上同一个 WiFi。</p>';
    html += "</div></div>";
    return html;
  };

  /* ================= 画图 ================= */
  function last7() {
    const arr = [];
    for (let i = 6; i >= 0; i--) arr.push(U.addDays(U.todayStr(), -i));
    return arr;
  }

  /* 统计页月度趋势：月份状态与数据口径 */
  V.statsMonth = function () {
    return V.state.statsMonth || U.todayStr().slice(0, 7);
  };

  V.statsShift = function (dir) {
    const cur = V.statsMonth();
    const d = new Date(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 1 + dir, 1);
    const next = d.getFullYear() + "-" + U.pad(d.getMonth() + 1);
    if (next > U.todayStr().slice(0, 7)) return false;
    V.state.statsMonth = next;
    return true;
  };

  function monthDays(month) {
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(5, 7));
    const n = new Date(y, m, 0).getDate();
    const arr = [];
    for (let i = 1; i <= n; i++) arr.push(month + "-" + U.pad(i));
    return arr;
  }

  function monthLabel(month) {
    return month.slice(0, 4) + " 年 " + Number(month.slice(5, 7)) + " 月";
  }

  /* 记数值型打卡的当月序列：一条习惯一行，返回 {name, color, nums[], text}。
     nums 与当月天数对齐，当天没填就是 null。 */
  function hbValueSeries(month) {
    const days = monthDays(month);
    const checks = Store.list("habitChecks");
    const out = [];
    Store.list("habits").forEach(function (h) {
      if (!V.habitModeOf || V.habitModeOf(h) !== "value") return;
      const byDay = {};
      checks.forEach(function (c) {
        if (c.habitId !== h.id) return;
        if (String(c.date).slice(0, 7) !== month) return;
        const v = V.habitCheckVal(c);
        if (v == null) return;
        byDay[c.date] = v;
      });
      const nums = days.map(function (d) { return byDay[d] == null ? null : byDay[d]; });
      const got = nums.filter(function (v) { return v != null; });
      const avg = got.length ? got.reduce(function (a, b) { return a + b; }, 0) / got.length : 0;
      const unit = V.habitTargetUnit ? V.habitTargetUnit(h) : "";
      out.push({
        name: h.name || "记数值",
        color: h.color || "blue",
        nums: nums,
        n: got.length,
        text: got.length
          ? "平均 " + (Math.round(avg * 10) / 10) + " " + U.esc(unit) + " · " + got.length + " 天"
          : "",
      });
    });
    return out;
  }

  /* 月度序列图：values 长度等于当月天数，null 表示当天没数据。
     kind 为 "line" 时纵轴贴合数据区间，为 "bar" 时从 0 起算。
     p 是 0~1 的绘制进度：柱子按比例长高、折线从左往右描出去。 */
  function drawMonthSeries(id, values, color, kind, p) {
    const canvas = U.$("#" + id);
    if (!canvas) return;
    const prog = p == null ? 1 : p;
    const n = values.length;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 320;
    const h = designH(canvas, 150);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    /* 每帧都从同一变换起步，避免 scale 反复累乘把图放大 */
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const nums = values.filter(function (v) { return v != null; });
    if (!nums.length) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "12px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("这个月还没有记录", w / 2, h / 2);
      return;
    }

    const padL = 32, padR = 8, padT = 12, padB = 20;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    let lo = Math.min.apply(null, nums);
    let hi = Math.max.apply(null, nums);
    if (kind === "bar") lo = 0;
    if (hi === lo) {
      hi = lo + (kind === "bar" ? 1 : 1);
      lo = kind === "bar" ? 0 : lo - 1;
    }
    const span = hi - lo;
    const yMax = kind === "bar" ? hi * 1.08 : hi + span * 0.12;
    const yMin = kind === "bar" ? 0 : lo - span * 0.12;
    const xOf = function (i) { return padL + (i + 0.5) * (plotW / n); };
    const yOf = function (v) { return padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH; };

    // 横向网格 + 刻度值
    ctx.strokeStyle = "rgba(0,0,0,.07)";
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "9px system-ui";
    ctx.textAlign = "right";
    for (let g = 0; g <= 2; g++) {
      const v = yMin + ((yMax - yMin) * g) / 2;
      const y = yOf(v);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      const txt = kind === "bar" ? String(Math.round(v)) : v.toFixed(1);
      ctx.fillText(txt, padL - 5, y + 3);
    }

    if (kind === "bar") {
      const bw = Math.max(3, plotW / n - 2.5);
      for (let i = 0; i < n; i++) {
        const v = values[i];
        if (v == null) continue;
        const y = yOf(v);
        const bh = Math.max(2, padT + plotH - y) * prog;
        ctx.fillStyle = color;
        roundRect(ctx, xOf(i) - bw / 2, padT + plotH - bh, bw, bh, 2);
        ctx.fill();
      }
    } else {
      // 只连接相邻两天的点，中间断档不连线，避免视觉上编造趋势
      const xLimit = padL + plotW * prog;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < n; i++) {
        const v = values[i];
        if (v == null) { pen = false; continue; }
        const x = xOf(i), y = yOf(v);
        if (x > xLimit) { pen = false; continue; }
        if (pen) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        pen = true;
      }
      ctx.stroke();
      for (let i = 0; i < n; i++) {
        const v = values[i];
        if (v == null || xOf(i) > xLimit) continue;
        ctx.beginPath();
        ctx.arc(xOf(i), yOf(v), 2.6, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }

    // 横轴只标 1、5、10 …… 免得 31 个数字挤在一起
    ctx.fillStyle = cssVar("--muted");
    ctx.font = "9px system-ui";
    ctx.textAlign = "center";
    for (let i = 0; i < n; i++) {
      if (i === 0 || (i + 1) % 5 === 0) ctx.fillText(String(i + 1), xOf(i), h - 6);
    }
  }

  function cssVar(name) {
    return getComputedStyle(document.body).getPropertyValue(name).trim();
  }

  /* canvas 的 height 属性会被上一次绘制改写（canvas.height = h * dpr），
     所以把设计高度单独记在 data-h 上，避免重复绘制时越画越高 */
  function designH(canvas, fallback) {
    let h = parseInt(canvas.getAttribute("data-h"), 10);
    if (!h) {
      h = parseInt(canvas.getAttribute("height"), 10) || fallback;
      canvas.setAttribute("data-h", h);
    }
    return h;
  }

  function drawBars(id, values, labels, color, p) {
    const canvas = U.$("#" + id);
    if (!canvas) return;
    const prog = p == null ? 1 : p;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 320;
    const h = designH(canvas, 200);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    /* 每帧都从同一变换起步，避免 scale 反复累乘把图放大 */
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const total = values.reduce((s, v) => s + (Number(v) || 0), 0);
    if (total === 0) {
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "13px system-ui";
      ctx.textAlign = "center";
      ctx.fillText("近 7 天还没有记录", w / 2, h / 2);
      return;
    }
    const pad = 26;
    const max = Math.max.apply(null, values.concat([1]));
    const n = values.length;
    const bw = (w - pad * 2) / n;
    ctx.strokeStyle = cssVar("--muted");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, h - 22);
    ctx.lineTo(w - 8, h - 22);
    ctx.stroke();
    for (let i = 0; i < n; i++) {
      const v = values[i];
      const bh = Math.max(2, (v / max) * (h - 46)) * prog;
      const x = pad + i * bw + 6;
      const w2 = Math.max(6, bw - 14);
      ctx.fillStyle = color;
      ctx.globalAlpha = v ? 1 : 0.18;
      roundRect(ctx, x, h - 22 - bh, w2, bh, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = cssVar("--muted");
      ctx.font = "10px system-ui";
      ctx.textAlign = "center";
      ctx.fillText(labels[i], x + w2 / 2, h - 7);
      /* 数字等柱子长到位再出现，中途跟着跳会显得乱 */
      if (v && prog > 0.985) {
        ctx.fillStyle = cssVar("--muted");
        ctx.font = "10px system-ui";
        ctx.fillText(String(v), x + w2 / 2, h - 26 - bh);
      }
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* p 是 0~1 的绘制进度。统计页每次进来都用 320ms 从 0 走到 1，
     柱子从底部长起来、折线从左往右描出去、饼图顺时针扫开。 */
  function drawChartsNow(p) {
    const prog = p == null ? 1 : p;
    const days = last7();
    const focusVals = days.map(function (d) {
      return Store.list("focus")
        .filter((f) => U.fmtDate(new Date(f.startTs)) === d)
        .reduce((s, f) => s + (f.min || 0), 0);
    });
    const taskVals = days.map(function (d) {
      return Store.list("tasks").filter((t) => t.done && t.doneAt && U.fmtDate(new Date(t.doneAt)) === d && inStats(t)).length;
    });
    const labels = days.map((d) => d.slice(5).replace("-", "/"));
    const cAccent = cssVar("--accent"), cBlue = cssVar("--blue"), cGold = cssVar("--gold");
    const cTeal = cssVar("--teal"), cPurple = cssVar("--purple");
    drawBars("chart-focus", focusVals, labels, cAccent, prog);
    drawBars("chart-task", taskVals, labels, cBlue, prog);
    const expVals = days.map(function (d) {
      return Math.round(Store.list("txns")
        .filter((t) => t.dir === "expense" && t.date === d && inStats(t))
        .reduce((s, t) => s + Number(t.amount || 0), 0) * 100) / 100;
    });
    drawBars("chart-expense", expVals, labels, cGold, prog);

    // 月度趋势：记数值型打卡各画一条
    const sm2 = V.statsMonth();
    hbValueSeries(sm2).forEach(function (r, i) {
      if (!r.nums.length || !r.n) return;
      drawMonthSeries("chart-hbv-" + i, r.nums, cssVar("--" + r.color) || cAccent, "line", prog);
    });

    const mix = U.$("#chart-mix");
    if (mix) {
      const counts = [
        Store.list("tasks").filter(inStats).length,
        Store.list("anniv").length,
        Store.list("courses").length,
        Store.list("txns").filter(inStats).length,
      ];
      const colors = [cBlue, cGold, cPurple, cssVar("--olive")];
      const total = counts.reduce((a, b) => a + b, 0) || 1;
      const dpr = window.devicePixelRatio || 1;
      const w = mix.clientWidth || 320;
      const h = 180;
      if (mix.width !== Math.round(w * dpr) || mix.height !== Math.round(h * dpr)) {
        mix.width = w * dpr;
        mix.height = h * dpr;
      }
      mix.style.height = h + "px";
      const ctx = mix.getContext("2d");
      /* 每帧都从同一变换起步，避免 scale 反复累乘把图放大 */
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let start = -Math.PI / 2;
      const cx = 92;
      const cy = h / 2;
      const r = 62;
      /* 扇形从 12 点方向顺时针扫出来，扫到哪画到哪 */
      const endAt = -Math.PI / 2 + Math.PI * 2 * prog;
      counts.forEach(function (c, i) {
        const ang = (c / total) * Math.PI * 2;
        if (start < endAt) {
          const a2 = Math.min(start + ang, endAt);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, r, start, a2);
          ctx.closePath();
          ctx.fillStyle = colors[i];
          ctx.globalAlpha = c ? 1 : 0.15;
          ctx.fill();
        }
        start += ang;
      });
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 40, 0, Math.PI * 2);
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
      ctx.fill();
      if (prog > 0.985) {
        ctx.fillStyle = cssVar("--ink");
        ctx.font = "600 18px system-ui";
        ctx.textAlign = "center";
        ctx.fillText(String(total), cx, cy + 2);
        ctx.font = "10px system-ui";
        ctx.fillText("条记录", cx, cy + 17);
      }
    }

    /* 真机 WebView 对"绘制时不在视口内"的 canvas 不上传纹理，滚到跟前还是空白；
       终帧读回 1 像素能强制同步一次，让内容真正显示 */
    if (prog > 0.999) {
      const cvs = document.querySelectorAll('canvas[id^="chart-"]');
      for (let i = 0; i < cvs.length; i++) {
        const cv = cvs[i];
        try {
          cv.getContext("2d").getImageData(0, 0, 1, 1);
        } catch (e) {
          /* 读回失败不影响绘制 */
        }
      }
    }
  }

  /* 真机 WebView 对"绘制时不在视口内"的 canvas 不会提交新纹理，
     滚到它面前时还是空白。这里在滚动停下后，把视口内还没补绘过的图重画一次终态。 */
  const CHART_IDS = ["chart-focus", "chart-task", "chart-expense", "chart-mix"];
  function paintWhenVisible() {
    const root = U.$(".main");
    if (!root || root.__tbScrollPaint) return;
    root.__tbScrollPaint = 1;
    let timer = 0;
    root.addEventListener(
      "scroll",
      function () {
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          timer = 0;
          if (!U.$("#chart-mix")) return; /* 已经离开统计页 */
          const base = root.getBoundingClientRect();
          let dirty = false;
          const ids = CHART_IDS.concat(
            Array.prototype.map.call(document.querySelectorAll('canvas[id^="chart-hbv-"]'), function (c) { return c.id; })
          );
          ids.forEach(function (id) {
            const c = U.$("#" + id);
            if (!c || c.__tbPainted) return;
            const b = c.getBoundingClientRect();
            if (b.bottom > base.top && b.top < base.bottom) {
              c.__tbPainted = 1;
              dirty = true;
            }
          });
          if (dirty) drawChartsNow(1);
        }, 140);
      },
      { passive: true }
    );
  }

  /* 进入统计页时把上面那套绘制从 0 推到 1；没有 rAF 就一次性画完 */
  V.drawCharts = function () {
    if (typeof requestAnimationFrame !== "function") {
      drawChartsNow(1);
      paintWhenVisible();
      return;
    }
    const DUR = 320;
    let t0 = 0;
    function step(ts) {
      if (!t0) t0 = ts;
      const k = Math.min(1, (ts - t0) / DUR);
      /* 缓出：起步快、收尾慢，柱子像被甩上去又停住 */
      drawChartsNow(1 - Math.pow(1 - k, 3));
      if (k < 1) requestAnimationFrame(step);
      else paintWhenVisible();
    }
    requestAnimationFrame(step);
  };

  /* ================= 账本 ================= */
  V.state.ledgerTab = "dash";
  V.state.ledgerMonth = "";
  V.state.ledgerDir = "";
  V.state.ledgerAccount = "";

  const TXN_CATS = {
    expense: ["餐饮", "购物", "居家", "交通", "通讯", "娱乐", "人情", "医疗", "教育", "旅行", "其他"],
    income: ["工资", "兼职", "红包", "退款", "投资收益", "其他"]
  };
  const ACCOUNT_TYPES = [
    { v: "cash", t: "现金" }, { v: "bank", t: "银行卡" }, { v: "alipay", t: "支付宝" },
    { v: "wechat", t: "微信" }, { v: "credit", t: "信用卡" }, { v: "invest", t: "投资账户" }, { v: "other", t: "其他" }
  ];
  const INVEST_TYPES = [
    { v: "stock", t: "股票" }, { v: "fund", t: "基金" }, { v: "crypto", t: "加密资产" }, { v: "other", t: "其他" }
  ];

  function mKey(d) { return String(d || "").slice(0, 7); }
  function curMonth() { return U.todayStr().slice(0, 7); }
  function fmtMoney(n) { return "¥" + Number(n || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function accountsAll() { return Store.list("accounts"); }
  function accountName(id) { const a = accountsAll().find(x => x.id === id); return a ? a.name : "未分配"; }
  function accountTypeText(v) { const t = ACCOUNT_TYPES.find(x => x.v === v); return t ? t.t : "其他"; }
  function accountBalance(id) {
    const acc = accountsAll().find(x => x.id === id);
    if (!acc) return 0;
    let bal = Number(acc.opening || 0);
    Store.list("txns").forEach(t => { if (t.accountId === id) bal += t.dir === "income" ? Number(t.amount) : -Number(t.amount); });
    Store.list("gifts").forEach(g => { if (g.accountId === id && !g.repaid) bal += g.dir === "receive" ? Number(g.amount) : -Number(g.amount); });
    return bal;
  }
  function monthFlow(month) {
    let inc = 0, exp = 0;
    Store.list("txns").forEach(t => {
      if (mKey(t.date) !== month) return;
      if (t.dir === "income") inc += Number(t.amount); else exp += Number(t.amount);
    });
    return { inc: inc, exp: exp, net: inc - exp };
  }
  function expenseByCat(month) {
    const map = {};
    Store.list("txns").forEach(t => {
      if (t.dir !== "expense" || mKey(t.date) !== month) return;
      const c = t.category || "其他";
      map[c] = (map[c] || 0) + Number(t.amount);
    });
    return Object.keys(map).map(k => ({ cat: k, amt: map[k] })).sort((a, b) => b.amt - a.amt);
  }
  function investHoldings() {
    const recs = (Store.list("invests") || []).slice().sort(function (a, b) {
      const d = String(a.date || "").localeCompare(String(b.date || ""));
      return d !== 0 ? d : (a.createdAt || 0) - (b.createdAt || 0);
    });
    const map = {};
    recs.forEach(r => {
      if (!map[r.name]) map[r.name] = { name: r.name, code: r.code || "", type: r.type || "other", buyShares: 0, sellShares: 0, buyAmt: 0, sellAmt: 0, lastPrice: Number(r.price || 0), fee: 0, hold: 0, avgW: 0, realized: 0 };
      const h = map[r.name];
      h.fee += Number(r.fee || 0);
      const sh = Number(r.shares || 0);
      const pr = Number(r.price || 0);
      const fee = Number(r.fee || 0);
      if (r.side === "buy") {
        h.buyShares += sh;
        h.buyAmt += sh * pr + fee;
        const newHold = h.hold + sh;
        h.avgW = newHold > 0 ? (h.hold * h.avgW + sh * pr + fee) / newHold : 0;
        h.hold = newHold;
        h.lastPrice = pr;
      } else {
        h.sellShares += sh;
        h.sellAmt += sh * pr;
        const close = Math.min(sh, h.hold);
        const carry = close * h.avgW;
        const netProceeds = sh * pr - fee;
        h.realized += netProceeds - carry;
        h.hold -= close;
        h.lastPrice = pr;
      }
    });
    return Object.keys(map).map(k => {
      const h = map[k];
      h.netShares = h.buyShares - h.sellShares;
      h.avgCost = h.buyShares > 0 ? h.buyAmt / h.buyShares : 0;
      h.value = h.netShares * h.lastPrice;
      h.pl = (h.lastPrice - h.avgCost) * h.netShares;
      return h;
    });
  }

  V.ledger = function () {
    const tab = V.state.ledgerTab || "dash";
    const tabs = [["dash", "看板"], ["txns", "流水"], ["budget", "预算"], ["gifts", "人情"], ["accounts", "账户"], ["invests", "投资"]];
    let html = '<div class="page-head"><span class="sub">收支、预算、人情与投资</span></div>';
    html += '<div class="seg ledger-seg">' + tabs.map(t =>
      '<button class="' + (tab === t[0] ? "on" : "") + '" data-act="ledger-tab" data-v="' + t[0] + '">' + t[1] + "</button>"
    ).join("") + "</div>";
    const panels = { dash: ledgerDash, txns: ledgerTxns, budget: ledgerBudget, gifts: ledgerGifts, accounts: ledgerAccounts, invests: ledgerInvests };
    html += (panels[tab] || ledgerDash)();
    return html;
  };

  /* 供手账里的「记账 / 人情本 / 投资本」直接取单个面板，不再套一层二级标签 */
  V.ledgerPanel = function (name) {
    const panels = { dash: ledgerDash, txns: ledgerTxns, budget: ledgerBudget, gifts: ledgerGifts, accounts: ledgerAccounts, invests: ledgerInvests };
    const fn = panels[name] || ledgerDash;
    try {
      return fn();
    } catch (e) {
      return '<div class="empty">这一页加载出错</div>';
    }
  };

  function ledgerDash() {
    const month = V.state.ledgerMonth || curMonth();
    const flow = monthFlow(month);
    const by = expenseByCat(month);
    const totalAccounts = accountsAll().reduce((s, a) => s + accountBalance(a.id), 0);
    const gifts = Store.list("gifts");
    const giftOut = gifts.filter(g => g.dir === "give" && !g.repaid).reduce((s, g) => s + Number(g.amount), 0);
    const giftIn = gifts.filter(g => g.dir === "receive" && !g.repaid).reduce((s, g) => s + Number(g.amount), 0);
    const holdings = investHoldings();
    const holdValue = holdings.reduce((s, h) => s + h.value, 0);
    const realizedTotal = holdings.reduce((s, h) => s + (h.realized || 0), 0);
    const recent = Store.list("txns").slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 8);

    let html = '<div class="grid grid-4" style="margin:14px 0">';
    html += '<div class="card kpi"><span class="k">本月收入</span><span class="v money-inc">' + fmtMoney(flow.inc) + "</span></div>";
    html += '<div class="card kpi"><span class="k">本月支出</span><span class="v money-exp">' + fmtMoney(flow.exp) + "</span></div>";
    html += '<div class="card kpi"><span class="k">本月结余</span><span class="v">' + fmtMoney(flow.net) + "</span></div>";
    html += '<div class="card kpi"><span class="k">账户总额</span><span class="v">' + fmtMoney(totalAccounts) + "</span></div>";
    html += "</div>";

    html += '<div class="stats-grid">';
    html += '<div class="card"><div class="card-title"><h3>本月支出分类</h3></div>';
    if (!by.length) html += '<div class="empty">本月还没有支出记录</div>';
    else {
      const max = by[0].amt || 1;
      by.slice(0, 6).forEach(b => {
        html += '<div class="cat-row"><span class="cat-n">' + U.esc(b.cat) + "</span>";
        html += '<div class="prog"><i style="width:' + Math.round(b.amt / max * 100) + '%"></i></div>';
        html += '<span class="cat-v">' + fmtMoney(b.amt) + "</span></div>";
      });
    }
    html += "</div>";

    html += '<div class="card"><div class="card-title"><h3>最近流水</h3><button class="btn btn-sm" data-act="ledger-tab" data-v="txns">全部</button></div>';
    if (!recent.length) html += '<div class="empty">记一笔收支，从这里开始</div>';
    else recent.forEach(t => html += txnRow(t));
    html += "</div>";

    html += '<div class="card"><div class="card-title"><h3>人情与投资概览</h3></div>';
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">待回礼送出</span><span class="v money-exp">' + fmtMoney(giftOut) + "</span></div>";
    html += '<div class="kpi" style="margin-bottom:10px"><span class="k">待归还收到</span><span class="v money-inc">' + fmtMoney(giftIn) + "</span></div>";
    html += '<div class="kpi"><span class="k">投资持仓市值</span><span class="v">' + fmtMoney(holdValue) + " <small>" + holdings.filter(h => h.netShares > 0).length + " 种</small></span></div>";
    html += '<div class="kpi" style="margin-top:10px"><span class="k">累计已实现盈亏</span><span class="v ' + (realizedTotal >= 0 ? "money-inc" : "money-exp") + '">' + (realizedTotal >= 0 ? "+" : "") + fmtMoney(realizedTotal) + "</span></div>";
    html += "</div></div>";
    return html;
  }

  function txnRow(t) {
    const inc = t.dir === "income";
    const amt = (inc ? "+" : "-") + fmtMoney(t.amount);
    let html = '<div class="ledger-row" data-id="' + t.id + '">';
    html += '<div class="lr-main"><b>' + U.esc(t.category || (inc ? "收入" : "支出")) + "</b>";
    html += "<span>" + U.esc([t.note, accountName(t.accountId)].filter(Boolean).join(" · ")) + "</span></div>";
    html += '<div class="lr-date">' + U.esc(U.shortDate(t.date)) + "</div>";
    html += '<div class="lr-amt ' + (inc ? "money-inc" : "money-exp") + '">' + amt + "</div>";
    html += '<div class="lr-acts"><button class="btn btn-sm" data-act="edit-txn" data-id="' + t.id + '">改</button>';
    html += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-txn" data-id="' + t.id + '">删</button></div>';
    html += "</div>";
    return html;
  }

  function ledgerTxns() {
    const month = V.state.ledgerMonth || curMonth();
    const dir = V.state.ledgerDir;
    const accId = V.state.ledgerAccount;
    let rows = Store.list("txns").slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
    if (month) rows = rows.filter(t => mKey(t.date) === month);
    if (dir) rows = rows.filter(t => t.dir === dir);
    if (accId) rows = rows.filter(t => t.accountId === accId);

    let html = '<div class="page-head"><h2>流水账</h2><span class="sub">' + rows.length + " 笔</span><div class='spacer'></div>";
    html += '<button class="btn btn-primary" data-act="new-txn">+ 记一笔</button></div>';

    html += '<div class="filter-row form-grid">';
    html += '<div class="field"><label>月份</label><input type="month" id="lf-month" value="' + month + '" data-act="ledger-month"></div>';
    html += '<div class="field"><label>类型</label><select id="lf-dir" data-act="ledger-dir">' +
      '<option value="">全部</option><option value="expense"' + (dir === "expense" ? " selected" : "") + ">支出</option>" +
      '<option value="income"' + (dir === "income" ? " selected" : "") + '">收入</option></select></div>';
    html += '<div class="field"><label>账户</label><select id="lf-account" data-act="ledger-account"><option value="">全部账户</option>' +
      accountsAll().map(a => '<option value="' + a.id + '"' + (accId === a.id ? " selected" : "") + ">" + U.esc(a.name) + "</option>").join("") +
      "</select></div></div>";

    if (!rows.length) html += '<div class="empty"><span class="big">🧾</span>没有符合条件的流水</div>';
    else { html += '<div class="card">'; rows.forEach(t => html += txnRow(t)); html += "</div>"; }
    return html;
  }

  function ledgerBudget() {
    const month = V.state.ledgerMonth || curMonth();
    const flow = monthFlow(month);
    const by = expenseByCat(month);
    const budgets = Store.list("budgets").filter(b => b.month === month);
    const cats = TXN_CATS.expense;
    const rows = cats.map(c => {
      const actual = (by.find(b => b.cat === c) || {}).amt || 0;
      const limit = (budgets.find(b => b.category === c) || {}).limit || 0;
      return { cat: c, actual: actual, limit: limit };
    }).filter(r => r.actual > 0 || r.limit > 0);
    const totalLimit = budgets.reduce((s, b) => s + Number(b.limit || 0), 0);

    let html = '<div class="page-head"><h2>预算控制</h2><span class="sub">' + month + "</span></div>";
    html += '<div class="filter-row form-grid"><div class="field"><label>月份</label><input type="month" id="bf-month" value="' + month + '" data-act="ledger-month"></div></div>';

    html += '<div class="grid grid-4" style="margin:14px 0">';
    html += '<div class="card kpi"><span class="k">本月支出</span><span class="v money-exp">' + fmtMoney(flow.exp) + "</span></div>";
    html += '<div class="card kpi"><span class="k">预算总额</span><span class="v">' + (totalLimit > 0 ? fmtMoney(totalLimit) : "未设") + "</span></div>";
    html += '<div class="card kpi"><span class="k">预算结余</span><span class="v">' + (totalLimit > 0 ? fmtMoney(totalLimit - flow.exp) : "—") + "</span></div>";
    html += '<div class="card kpi"><span class="k">已用比例</span><span class="v">' + (totalLimit > 0 ? Math.round(flow.exp / totalLimit * 100) + "<small>%</small>" : "—") + "</span></div>";
    html += "</div>";

    if (!rows.length) html += '<div class="empty">本月还没有支出，先在分类里设预算或记一笔</div>';
    else {
      html += '<div class="card">';
      rows.forEach(r => {
        const pct = r.limit > 0 ? Math.min(100, Math.round(r.actual / r.limit * 100)) : 0;
        const over = r.limit > 0 && r.actual > r.limit;
        html += '<div class="budget-row">';
        html += '<div class="bg-head"><b>' + U.esc(r.cat) + "</b><span class='" + (over ? "money-exp" : "") + "'>" + fmtMoney(r.actual) + (r.limit > 0 ? " / " + fmtMoney(r.limit) : " / 未设预算") + "</span></div>";
        html += '<div class="prog"><i class="' + (over ? "over" : "") + '" style="width:' + pct + '%"></i></div>';
        html += '<div class="bg-acts"><button class="btn btn-sm" data-act="edit-budget" data-cat="' + U.esc(r.cat) + '">设置预算</button></div>';
        html += "</div>";
      });
      html += "</div>";
    }
    return html;
  }

  function giftRow(g) {
    const out = g.dir === "give";
    let html = '<div class="ledger-row">';
    html += '<div class="lr-main"><b>' + U.esc(g.person) + "</b><span>" + U.esc([g.occasion, g.note, accountName(g.accountId)].filter(Boolean).join(" · ")) + "</span></div>";
    html += '<div class="lr-date">' + U.esc(U.shortDate(g.date)) + "</div>";
    html += '<div class="lr-amt ' + (out ? "money-exp" : "money-inc") + '">' + (out ? "-" : "+") + fmtMoney(g.amount) + "</div>";
    html += '<div class="lr-acts">';
    html += '<button class="btn btn-sm' + (g.repaid ? " on" : "") + '" data-act="gift-repaid" data-id="' + g.id + '">' + (g.repaid ? "已清" : "标记结清") + "</button>";
    html += '<button class="btn btn-sm" data-act="edit-gift" data-id="' + g.id + '">改</button>';
    html += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-gift" data-id="' + g.id + '">删</button>';
    html += "</div></div>";
    return html;
  }

  function ledgerGifts() {
    const gifts = Store.list("gifts").slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
    const give = gifts.filter(g => g.dir === "give");
    const receive = gifts.filter(g => g.dir === "receive");
    let html = '<div class="page-head"><h2>人情往来</h2><span class="sub">随礼、借款与归还</span><div class="spacer"></div>';
    html += '<button class="btn btn-primary" data-act="new-gift">+ 记人情</button></div>';

    html += '<div class="stats-grid">';
    html += '<div class="card"><div class="card-title"><h3>送出（待回礼）</h3></div>';
    if (!give.length) html += '<div class="empty">没有送出记录</div>';
    else give.forEach(g => html += giftRow(g));
    html += "</div>";
    html += '<div class="card"><div class="card-title"><h3>收到（待归还）</h3></div>';
    if (!receive.length) html += '<div class="empty">没有收到记录</div>';
    else receive.forEach(g => html += giftRow(g));
    html += "</div></div>";
    return html;
  }

  function ledgerAccounts() {
    const accs = accountsAll();
    let html = '<div class="page-head"><h2>账户管理</h2><span class="sub">' + accs.length + " 个账户</span><div class='spacer'></div>";
    html += '<button class="btn btn-primary" data-act="new-account">+ 新账户</button></div>';
    if (!accs.length) html += '<div class="empty"><span class="big">💳</span>先建一个现金、银行卡或电子钱包账户</div>';
    else {
      html += '<div class="acc-grid">';
      accs.forEach(a => {
        const bal = accountBalance(a.id);
        html += '<div class="card acc-card">';
        html += '<div class="acc-top"><b>' + U.esc(a.name) + "</b><span class='chip'>" + accountTypeText(a.type) + "</span></div>";
        html += '<div class="acc-bal ' + (bal < 0 ? "money-exp" : "") + '">' + fmtMoney(bal) + "</div>";
        html += '<div class="acc-meta">期初 ' + fmtMoney(a.opening || 0) + (a.note ? " · " + U.esc(a.note) : "") + "</div>";
        html += '<div class="lr-acts"><button class="btn btn-sm" data-act="edit-account" data-id="' + a.id + '">改</button>';
        html += '<button class="btn btn-sm btn-ghost btn-danger" data-act="del-account" data-id="' + a.id + '">删</button></div>';
        html += "</div>";
      });
      html += "</div>";
    }
    return html;
  }

  function ledgerInvests() {
    const holdings = investHoldings();
    const recs = Store.list("invests").slice().sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt)).slice(0, 30);
    let html = '<div class="page-head"><h2>投资管理</h2><span class="sub">持仓成本与买卖记录</span><div class="spacer"></div>';
    html += '<button class="btn btn-primary" data-act="new-invest">+ 记买卖</button></div>';

    html += '<div class="card" style="margin-bottom:16px"><div class="card-title"><h3>持仓</h3><span class="sub">成本含买入手续费，最近价取最近成交价；已实现为卖出落袋盈亏</span></div>';
    const openHoldings = holdings.filter(h => h.netShares > 0);
    const realizedTotal = holdings.reduce((s, h) => s + (h.realized || 0), 0);
    if (!holdings.length) html += '<div class="empty">还没有投资记录</div>';
    else {
      html += '<div class="hold-table"><div class="hold-row hold-head"><span>品种</span><span>份额</span><span>成本价</span><span>最近价</span><span>市值</span><span>浮动盈亏</span><span>已实现</span></div>';
      openHoldings.forEach(h => {
        html += '<div class="hold-row"><span>' + U.esc(h.name) + (h.code ? " <small>" + U.esc(h.code) + "</small>" : "") + "</span>";
        html += "<span>" + h.netShares + "</span><span>" + fmtMoney(h.avgCost) + "</span><span>" + fmtMoney(h.lastPrice) + "</span>";
        html += "<span>" + fmtMoney(h.value) + '</span><span class="' + (h.pl >= 0 ? "money-inc" : "money-exp") + '">' + (h.pl >= 0 ? "+" : "") + fmtMoney(h.pl) + "</span>";
        html += '<span class="' + (h.realized >= 0 ? "money-inc" : "money-exp") + '">' + (h.realized >= 0 ? "+" : "") + fmtMoney(h.realized) + "</span></div>";
      });
      html += "</div>";
      html += '<div class="sub" style="margin-top:10px">累计已实现盈亏：<span class="' + (realizedTotal >= 0 ? "money-inc" : "money-exp") + '">' + (realizedTotal >= 0 ? "+" : "") + fmtMoney(realizedTotal) + "</span></div>";
    }
    html += "</div>";

    html += '<div class="card"><div class="card-title"><h3>买卖记录</h3></div>';
    if (!recs.length) html += '<div class="empty">没有交易记录</div>';
    else recs.forEach(r => {
      const side = r.side === "buy" ? "买入" : "卖出";
      html += '<div class="ledger-row"><div class="lr-main"><b>' + U.esc(r.name) + "</b><span>" + side + " · " + accountName(r.accountId) + (r.note ? " · " + U.esc(r.note) : "") + "</span></div>";
      html += '<div class="lr-date">' + U.esc(U.shortDate(r.date)) + "</div>";
      html += '<div class="lr-amt">' + side + " " + r.shares + " @ " + fmtMoney(r.price) + "</div>";
      html += '<div class="lr-acts"><button class="btn btn-sm btn-ghost" data-act="edit-invest" data-id="' + r.id + '">改</button><button class="btn btn-sm btn-ghost btn-danger" data-act="del-invest" data-id="' + r.id + '">删</button></div></div>';
    });
    html += "</div>";
    return html;
  }

  V.taskStatus = taskStatus;
  V.BOARD_COLS = BOARD_COLS;
  V.TONES = TONES;
  V.toneOf = toneOf;
  V.listById = listById;
  V.taskListId = taskListId;
  V.courses = courseTimetable;
  V.courseSheetHtml = courseSheetHtml;
  V.sheetPng = sheetPng;
  V.board = boardView;
  V.gantt = ganttView;
  window.V = V;
})();