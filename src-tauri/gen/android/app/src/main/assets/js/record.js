/* record.js —— 手账：体重 / 睡眠 / 便签 / 打卡 / 日记 */
(function () {
  const V = window.V;
  if (!V) return;
  const R = {};

  /* 打卡盘：记住"刚点的是哪个习惯的哪一天"，重绘后给该节点补一次弹跳光圈。
     数据一写 Store 就广播重绘，DOM 会被整块替换，所以动画类只能在重绘时补上。 */
  let hbPopKey = "";
  let hbPopTimer = null;
  function markHabitPop(habitId, date) {
    hbPopKey = habitId + "|" + date;
    if (hbPopTimer) clearTimeout(hbPopTimer);
    hbPopTimer = setTimeout(function () { hbPopKey = ""; hbPopTimer = null; }, 600);
  }

  /* 打完卡的收尾：整张卡描一圈边再落回，勾上是强调色、取消是中性灰。
     格子只会自己弹一下，卡片本身不给回应时，人不知道自己改的是哪张卡。 */
  let hbFlashKey = "";
  let hbFlashTimer = null;
  function markHabitFlash(habitId, on) {
    hbFlashKey = habitId + "|" + (on ? "on" : "off");
    if (hbFlashTimer) clearTimeout(hbFlashTimer);
    hbFlashTimer = setTimeout(function () { hbFlashKey = ""; hbFlashTimer = null; }, 700);
  }

  /* 点打卡方块时从指头位置冒一圈光晕。方块本身只做填充与弹跳，
     涟漪单独挂在 body 上，重绘换掉格子也不会把动画打断。 */
  document.addEventListener("pointerdown", function (e) {
    const node = e.target && e.target.closest ? e.target.closest(".hb-node") : null;
    if (!node) return;
    const r = node.getBoundingClientRect();
    if (!r.width) return;
    const cs = getComputedStyle(node);
    let color = cs.backgroundColor;
    /* 没点亮或没记过的格子底色就是纸色，浅色涟漪在浅底上看不见；
       算一下亮度，太亮就换主题色，保证按下去有回应 */
    const m = String(color).match(/\d+(\.\d+)?/g);
    const lum = m && m.length >= 3 ? (Number(m[0]) * 0.299 + Number(m[1]) * 0.587 + Number(m[2]) * 0.114) / 255 : 1;
    if (!color || color === "rgba(0, 0, 0, 0)" || color === "transparent" || lum > 0.8) {
      color = getComputedStyle(document.documentElement).getPropertyValue("--accent") || "currentColor";
    }
    const span = Math.max(r.width, r.height) * 1.05;
    const el = document.createElement("i");
    el.className = "tap-rip";
    el.style.setProperty("--tx", e.clientX + "px");
    el.style.setProperty("--ty", e.clientY + "px");
    el.style.setProperty("--rs", span.toFixed(1) + "px");
    el.style.setProperty("--rc", String(color).trim());
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 460);
  }, { passive: true, capture: true });

  /* 顺序：总览(含搜索) → 日记 → 待办 → 记账 → 纪念日/课表/便签/打卡(含体重睡眠)/照片
     一天的时间安排统一由日历·日来查看，手账里不再单列日程本 */
  const TABS = [
    { v: "home", t: "总览", g: "rec" },
    { v: "diary", t: "日记", g: "rec" },
    { v: "todo", t: "待办", g: "task" },
    { v: "ledger", t: "记账", g: "money" },
    { v: "anniv", t: "纪念日", g: "life" },
    { v: "courses", t: "课表", g: "life" },
    { v: "sticky", t: "便签", g: "life" },
    { v: "habit", t: "打卡", g: "life" },
    { v: "photo", t: "照片", g: "life" },
  ];

  /* 日记心情与天气 */
  const MOODS = [
    { v: "great", t: "很好", e: "😄" },
    { v: "good", t: "不错", e: "🙂" },
    { v: "plain", t: "平常", e: "😐" },
    { v: "low", t: "低落", e: "😔" },
    { v: "angry", t: "烦躁", e: "😤" },
  ];
  const WEATHERS = ["晴", "多云", "阴", "雨", "雪", "风"];

  /* 便签色：与课程、打卡完全同一套 20 色，不再额外加米白 */
  const STICKY_COLORS = U.PALETTE.map(function (p) { return { v: p.k, t: p.t }; });

  const HABIT_COLORS = U.PALETTE.map(function (p) { return { v: p.k, t: p.t }; });

  /* ---------------- 小工具 ---------------- */
  function fmt1(n) {
    return (Math.round(Number(n || 0) * 10) / 10).toFixed(1);
  }

  function byDateDesc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.createdAt || 0) - (a.createdAt || 0);
  }

  function byDateAsc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  }

  // 入睡到起床的分钟数，跨零点按次日算
  function sleepMin(start, end) {
    const a = U.hmToMin(start);
    const b = U.hmToMin(end);
    const d = b - a;
    return d >= 0 ? d : d + 1440;
  }

  function minLabel(min) {
    if (!min) return "0 小时";
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h + " 小时" + (m ? " " + m + " 分" : "");
  }

  function empty(text, icon) {
    return '<div class="empty"><span class="big">' + (icon || "📔") + "</span>" + text + "</div>";
  }

  function head(title, sub, actions) {
    return (
      '<div class="page-head"><h2>' + title + '</h2><span class="sub">' + sub + "</span>" +
      '<div class="spacer"></div>' + (actions || "") + "</div>"
    );
  }

  /* 表单 */
  function form(opts) {
    UI.modal({
      title: opts.title,
      body: opts.body,
      wide: !!opts.wide,
      noFocus: !!opts.noFocus,
      cls: "form-modal",
      /* 顺序固定成 取消 / 再记一笔 / 保存 / 删除：删除放到最右外侧 */
      foot:
        '<button class="btn" data-x="cancel">取消</button>' +
        (opts.onAgain ? '<button class="btn" data-x="again">' + (opts.againText || "再记一笔") + "</button>" : "") +
        '<button class="btn btn-primary" data-x="save">保存</button>' +
        (opts.onDelete ? '<button class="btn btn-danger del" data-x="del">删除</button>' : ""),
      onMount: function (box, close) {
        U.$('[data-x="cancel"]', box).onclick = close;
        U.$('[data-x="save"]', box).onclick = function () {
          if (opts.onSave(box) !== false) close();
        };
        const ag = U.$('[data-x="again"]', box);
        if (ag && opts.onAgain) {
          ag.onclick = function () {
            if (opts.onSave(box) !== false) {
              close();
              opts.onAgain();
            }
          };
        }
        const del = U.$('[data-x="del"]', box);
        /* 删除一律先问一句，避免误触把当天的记录直接抹掉 */
        if (del && opts.onDelete) del.onclick = function () {
          UI.confirm(opts.delText || "确定删除这条记录？", "删除").then(function (ok) {
            if (ok) opts.onDelete(close);
          });
        };
        if (opts.onMount) opts.onMount(box, close);
      },
    });
  }

  /* 计入统计：体重、睡眠这类只喂统计图表的数据，一个开关就够，
     关掉后这条不进折线、均值与「这个月还没有记录」的判断。
     用 countStats 而不是 show 数组，是因为空数组在别处代表「没限制」。 */
  function statField(rec) {
    const on = !(rec && rec.countStats === false);
    return '<div class="show-pick" id="f-stats">' +
      '<button type="button" class="sp' + (on ? " on" : "") + '" data-v="stats">统计</button></div>' +
      '<span class="small muted sp-hint">点一下关掉，这条只留在手账里，不进统计图表和均值</span>';
  }

  function readStat(box) {
    const host = U.$("#f-stats", box);
    if (!host) return true;
    const b = host.querySelector(".sp");
    return !!(b && b.classList.contains("on"));
  }

  function confirmDelete(text, run) {
    UI.confirm(text).then(function (ok) {
      if (!ok) return;
      run();
      UI.toast("已删除");
    });
  }

  /* 折线图：points 为 {date, y} 正序 */
  function lineSvg(points) {
    if (points.length < 2) {
      return '<div class="rec-tip">再记一条就能画出折线</div>';
    }
    const W = 320;
    const H = 110;
    const PX = 12;
    const PY = 14;
    let lo = Math.min.apply(null, points.map(function (p) { return p.y; }));
    let hi = Math.max.apply(null, points.map(function (p) { return p.y; }));
    if (hi - lo < 1) {
      hi += 0.5;
      lo -= 0.5;
    }
    const px = function (i) { return PX + (i * (W - PX * 2)) / (points.length - 1); };
    const py = function (v) { return H - PY - ((v - lo) / (hi - lo)) * (H - PY * 2); };
    let d = "";
    points.forEach(function (p, i) {
      d += (i ? " L" : "M") + px(i).toFixed(1) + " " + py(p.y).toFixed(1);
    });
    const area = d + " L" + px(points.length - 1).toFixed(1) + " " + (H - PY) + " L" + PX + " " + (H - PY) + " Z";
    let s = '<svg class="rec-line" viewBox="0 0 ' + W + " " + H + '" role="img">';
    s += '<path class="rec-area" d="' + area + '"/>';
    s += '<path class="rec-path" pathLength="1" d="' + d + '"/>';
    points.forEach(function (p, i) {
      s += '<circle class="rec-dot" cx="' + px(i).toFixed(1) + '" cy="' + py(p.y).toFixed(1) + '" r="2.8"/>';
    });
    s += "</svg>";
    return s;
  }

  /* ---------------- 星级（满分 10） ---------------- */
  function stars(n, size) {
    let s = "";
    for (let i = 1; i <= 10; i++) {
      s += '<i class="rt-star' + (i <= n ? " on" : "") + (size ? " " + size : "") + '">★</i>';
    }
    return s;
  }

  /* ---------------- 便签 ---------------- */
  function stickyView() {
    const arr = Store.list("stickies").slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    let html = head(
      "便签",
      arr.length + " 张",
      '<button class="btn btn-primary" data-act="new-sticky">+ 贴一张</button>'
    );
    if (!arr.length) {
      html += empty("还没有便签，随手记一句", "🗒️");
      return html;
    }
    html += '<div class="stk-grid">';
    arr.forEach(function (x) {
      html += '<div class="stk-card ' + (x.color || "white") + '" data-act="edit-sticky" data-id="' + x.id + '">';
      html += '<div class="stk-text">' + U.esc(x.text || "") + "</div>";
      html += '<div class="stk-time">' + U.shortDate(U.fmtDate(new Date(x.createdAt || Date.now()))) + "</div>";
      html += "</div>";
    });
    html += "</div>";
    return html;
  }

  /* ---------------- 打卡 ---------------- */
  /* 打卡类别：体重、睡眠也算打卡的一种，一起归在「健康」里 */
  const HABIT_CATS = [
    { k: "health", t: "健康" },
    { k: "study", t: "学习" },
    { k: "sport", t: "运动" },
    { k: "life", t: "生活" },
    { k: "work", t: "工作" },
    { k: "other", t: "其他" },
  ];
  function habitCatOf(h) {
    if (!h || !h.cat) return "life"; // 老数据没有类别，按「生活」归档
    return h.cat;
  }
  function habitCatLabel(h) {
    const k = habitCatOf(h);
    if (k === "custom") return (h.catName || "").trim() || "自定义";
    const c = HABIT_CATS.filter(function (x) { return x.k === k; })[0];
    return c ? c.t : "其他";
  }

  /* 打卡周期：年 / 月 / 日 / 自定义，决定方块按什么单位画；
     「次」已经挪到频率里，旧数据里若还有 cycle:"times" 仍按按次处理，标签写「按次」 */
  const HABIT_CYCLES = [
    { k: "year", t: "年" },
    { k: "month", t: "月" },
    { k: "day", t: "日" },
  ];
  function habitCycleOf(h) {
    const k = (h && h.cycle) || "day";
    if (k === "custom") return "custom";
    if (k === "times") return "times";
    return HABIT_CYCLES.some(function (x) { return x.k === k; }) ? k : "day";
  }
  function habitCycleLabel(h) {
    const k = habitCycleOf(h);
    if (k === "custom") return (h.cycleName || "").trim() || "自定义";
    if (k === "times") return "按次";
    return "每" + (HABIT_CYCLES.filter(function (x) { return x.k === k; })[0] || { t: "日" }).t;
  }

  /* 频率：多久打一次；「次」表示不限日期，按累计次数算 */
  const HABIT_FREQ = [
    { k: "day", t: "每日" },
    { k: "week", t: "每周" },
    { k: "times", t: "次" },
  ];
  function habitFreqOf(h) {
    const k = (h && h.freq) || "";
    return HABIT_FREQ.some(function (x) { return x.k === k; }) ? k : "";
  }
  function habitFreqLabel(h) {
    const k = habitFreqOf(h);
    if (!k) return "";
    return (HABIT_FREQ.filter(function (x) { return x.k === k; })[0] || {}).t || "";
  }
  /* 记录方式：打卡（勾选）/ 记数值（填数字，例如体重、睡眠时长） */
  function habitModeOf(h) {
    return h && h.mode === "value" ? "value" : "check";
  }
  /* 目标：一个频率周期内想完成多少次（或多少杯、多少页），单位自带；
     记数值时允许小数，例如 7.5 小时 */
  function habitTargetOf(h) {
    const n = Number(h && h.target);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100) / 100;
  }
  /* 上限：只有填了才按区间判定（例如体重 60–65、睡眠 7–8） */
  function habitTargetMax(h) {
    const n = Number(h && h.targetMax);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100) / 100;
  }
  function habitTargetUnit(h) {
    return String((h && h.targetUnit) || "次").trim() || "次";
  }
  /* 一条打卡记录里的数值；没有值（纯勾选）返回 null */
  function habitCheckVal(c) {
    if (!c) return null;
    const raw = c.value;
    if (raw === "" || raw == null) return null;
    const n = Number(raw);
    return isFinite(n) ? n : null;
  }
  /* 数值是否达标：填了上限就要求落在区间里 */
  function habitGoalOk(h, v) {
    const t = habitTargetOf(h);
    if (!t || v == null || !isFinite(v)) return false;
    const mx = habitTargetMax(h);
    return mx ? (v >= t && v <= mx) : v >= t;
  }
  function habitNumText(v) {
    if (v == null || !isFinite(v)) return "";
    const n = Math.round(v * 100) / 100;
    return String(n);
  }
  function habitGoalText(h) {
    const t = habitTargetOf(h);
    if (!t) return "";
    const f = habitFreqOf(h) || "day";
    const pre = f === "week" ? "每周 " : f === "times" ? "共 " : "每天 ";
    const mx = habitTargetMax(h);
    if (habitModeOf(h) === "value") {
      const span = mx ? habitNumText(t) + "–" + habitNumText(mx) : "≥" + habitNumText(t);
      return pre + span + " " + habitTargetUnit(h);
    }
    return pre + habitNumText(t) + " " + habitTargetUnit(h);
  }
  /* 目标进度：按频率取今日 / 本周 / 累计的完成数（只对勾选型有意义） */
  function habitGoalProgress(h) {
    if (habitModeOf(h) === "value") return null;
    const t = habitTargetOf(h);
    if (!t) return null;
    const f = habitFreqOf(h) || "day";
    const today = U.todayStr();
    const mine = Store.list("habitChecks").filter(function (c) { return c.habitId === h.id; });
    let done = 0, label = "今日";
    if (f === "week") {
      const ws = U.weekBegin(today);
      done = mine.filter(function (c) { return c.date >= ws; }).length;
      label = "本周";
    } else if (f === "times") {
      done = mine.length;
      label = "累计";
    } else {
      done = mine.filter(function (c) { return c.date === today; }).length;
    }
    return { done: done, target: t, unit: habitTargetUnit(h), label: label };
  }

  /* 展示在：除了打卡页，还想在哪几个页面看到这条打卡 */
  const HABIT_POS = [
    { k: "cal", t: "日历" },
    { k: "board", t: "看板" },
    { k: "gantt", t: "甘特" },
    { k: "stats", t: "统计" },
  ];
  /* 这条打卡有没有勾选「在某处展示」 */
  function habitShownIn(h, pos) {
    const arr = Array.isArray(h && h.show) ? h.show : [];
    return arr.indexOf(pos) >= 0;
  }
  /* 某一天在日历里要不要出现这条打卡：
     日 / 次 / 自定义 每天都出现；月周期在每月 1 号、年周期在 1 月 1 号出现；
     任何有打卡记录的日期都出现，方便回看清楚打过哪天 */
  function habitDueOn(h, date) {
    const k = habitCycleOf(h);
    if (k === "month" || k === "year") {
      const hit = Store.list("habitChecks").some(function (c) {
        return c.habitId === h.id && c.date === date;
      });
      if (hit) return true;
      if (k === "month") return date.slice(8, 10) === "01";
      return date.slice(5, 10) === "01-01";
    }
    return true;
  }
  /* 方块格：日 / 次 看最近 7 天，月看最近 7 个月，年看最近 7 年；
     只有当前那一格能点（补历史会让周期统计失真）；
     记数值型的格子里带数值和达标判定 */
  function habitGrid(h) {
    const cycle = habitCycleOf(h);
    const isVal = habitModeOf(h) === "value";
    const today = U.todayStr();
    const mine = Store.list("habitChecks").filter(function (c) { return c.habitId === h.id; });
    const valOf = function (str) {
      if (!isVal) return null;
      const hit = mine.filter(function (c) { return c.date === str; })[0];
      return habitCheckVal(hit);
    };
    const valIn = function (prefix) {
      if (!isVal) return null;
      const hits = mine
        .filter(function (c) { return String(c.date).slice(0, prefix.length) === prefix && habitCheckVal(c) != null; })
        .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
      return hits.length ? habitCheckVal(hits[hits.length - 1]) : null;
    };
    const nodes = [];
    if (cycle === "month") {
      const cy = Number(today.slice(0, 4));
      const cm = Number(today.slice(5, 7));
      for (let i = 6; i >= 0; i--) {
        const d = new Date(cy, cm - 1 - i, 1);
        const key = d.getFullYear() + "-" + U.pad(d.getMonth() + 1);
        const v = valIn(key);
        nodes.push({
          key: key,
          label: String(d.getMonth() + 1),
          on: mine.some(function (c) { return c.date.slice(0, 7) === key; }),
          val: v,
          ok: isVal && habitGoalOk(h, v),
          cur: i === 0,
          date: i === 0 ? today : "",
        });
      }
    } else if (cycle === "year") {
      const cy = Number(today.slice(0, 4));
      for (let i = 6; i >= 0; i--) {
        const y = cy - i;
        const v = valIn(String(y));
        nodes.push({
          key: String(y),
          label: String(y).slice(2),
          on: mine.some(function (c) { return c.date.slice(0, 4) === String(y); }),
          val: v,
          ok: isVal && habitGoalOk(h, v),
          cur: i === 0,
          date: i === 0 ? today : "",
        });
      }
    } else {
      for (let i = 6; i >= 0; i--) {
        const d = U.addDays(today, -i);
        const v = valOf(d);
        nodes.push({
          key: d,
          label: String(Number(d.slice(8, 10))),
          on: mine.some(function (c) { return c.date === d; }),
          val: v,
          ok: isVal && habitGoalOk(h, v),
          cur: d === today,
          date: d === today ? d : "",
        });
      }
    }
    return nodes;
  }
  V.habitShownIn = habitShownIn;
  V.habitDueOn = habitDueOn;
  V.habitGrid = habitGrid;
  V.habitCycleOf = habitCycleOf;
  V.habitCycleLabel = habitCycleLabel;
  V.habitFreqLabel = habitFreqLabel;
  V.habitGoalText = habitGoalText;
  V.habitModeOf = habitModeOf;
  V.habitTargetUnit = habitTargetUnit;
  V.habitCheckVal = habitCheckVal;
  V.habitGoalOk = habitGoalOk;
  V.habitNumText = habitNumText;
  V.habitCatOf = habitCatOf;
  V.habitCatLabel = habitCatLabel;
  V.HABIT_CATS = HABIT_CATS;
  V.HABIT_CYCLES = HABIT_CYCLES;

  /* 打卡卡片的排列：用户手动排过的 order 优先，没排过的按新建时间倒序 */
  function habitCmp(a, b) {
    const ao = a.order == null ? 1e9 : Number(a.order);
    const bo = b.order == null ? 1e9 : Number(b.order);
    if (ao !== bo) return ao - bo;
    return (b.createdAt || 0) - (a.createdAt || 0);
  }
  function habitOrdered() {
    return Store.list("habits").slice().sort(habitCmp);
  }
  /* ↑↓ 交换位置：只在同一类别组内换，跨组会看不见变化；
     交换后把 order 全量写一遍，之后新建的排到最后 */
  function moveHabit(id, dir) {
    const arr = habitOrdered();
    const h = arr.find(function (x) { return x.id === id; });
    if (!h) return false;
    const cat = habitCatOf(h);
    const i = arr.indexOf(h);
    let j = -1;
    for (let k = i + (dir === "up" ? -1 : 1); k >= 0 && k < arr.length; k += (dir === "up" ? -1 : 1)) {
      if (habitCatOf(arr[k]) === cat) { j = k; break; }
    }
    if (j < 0) return false;
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    arr.forEach(function (x, k) { Store.update("habits", x.id, { order: k }); });
    return true;
  }
  V.habitOrdered = habitOrdered;
  /* 排序时点一下箭头就重画，画完把滚动位置放回原处，免得跳回顶部；
     真正在滚的是 main.main，不是 window */
  function hbScrollBox() {
    return document.querySelector("main.main") || document.scrollingElement || document.body;
  }
  function hbRerenderKeepScroll() {
    const box = hbScrollBox();
    const y = box.scrollTop || 0;
    App.render();
    box.scrollTop = y;
    requestAnimationFrame(function () { hbScrollBox().scrollTop = y; });
  }
  /* 排序时上下换位置：先记下每张卡现在的位置，重画后把「位移差」用 transform 补回起点再滑到新位，
     这样换位是两张卡互相让路，而不是瞬间对调 */
  function hbItemsTop() {
    const map = {};
    const list = document.querySelectorAll(".hb-item[data-hid]");
    for (let i = 0; i < list.length; i++) {
      map[list[i].getAttribute("data-hid")] = list[i].getBoundingClientRect().top;
    }
    return map;
  }
  function hbPlayFlip(before) {
    const list = document.querySelectorAll(".hb-item[data-hid]");
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      const prev = before[el.getAttribute("data-hid")];
      if (prev == null) continue;
      const dy = prev - el.getBoundingClientRect().top;
      if (!dy) continue;
      el.style.transition = "none";
      el.style.transform = "translateY(" + dy + "px)";
      void el.offsetHeight;
      el.style.transition = "transform .26s cubic-bezier(.2,.8,.6,1)";
      el.style.transform = "";
    }
  }

  function habitView() {
    const habits = habitOrdered();
    const checks = Store.list("habitChecks");
    const today = U.todayStr();

    const monthPrefix = today.slice(0, 7);
    const monthDaysReal = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();

    /* 排序模式：卡片右上换成上下箭头，点「排序」开关 */
    const sorting = !!V.state.hbSort;
    let html = head(
      "打卡",
      "点方块打卡/填数，左边的日子也能补",
      '<button class="btn btn-sm" data-act="sort-habits">' + (sorting ? "完成" : "排序") + "</button>" +
      '<button class="btn btn-primary" data-act="new-habit">新打卡</button>'
    );

    /* 总览：今天该打几个、打了几个、连续记了几天 */
    const dueToday = habits.filter(function (h) { return habitDueOn(h, today); });
    const doneToday = dueToday.filter(function (h) {
      const hit = checks.filter(function (c) { return c.habitId === h.id && c.date === today; })[0];
      if (!hit) return false;
      return habitModeOf(h) === "value" ? habitGoalOk(h, habitCheckVal(hit)) : true;
    });
    const daySet = {};
    checks.forEach(function (c) { if (c.date) daySet[c.date] = 1; });
    let streak = 0, cur = today, guard = 0;
    while (daySet[cur] && guard++ < 400) { streak++; cur = U.addDays(cur, -1); }
    html += '<div class="card hb-sum">' +
      '<div class="hb-sum-i"><b>' + doneToday.length + "/" + dueToday.length + "</b><span>今日完成</span></div>" +
      '<div class="hb-sum-i"><b>' + streak + "</b><span>连续天数</span></div>" +
      '<div class="hb-sum-i"><b>' + habits.length + "</b><span>个习惯</span></div></div>";
    /* 连续天数按“当天有任意一条打卡记录”算，不是全部达标，界面得写清楚 */
    html += '<div class="small muted" style="margin:-6px 0 12px">连续天数按有打卡记录的天数算，不要求全部达标</div>';

    const itemHtml = function (h) {
      const mine = checks.filter(function (c) { return c.habitId === h.id; });
      const monthDone = mine.filter(function (c) { return c.date.slice(0, 7) === monthPrefix; }).length;
      const rate = Math.min(100, Math.round((monthDone / Math.max(1, monthDaysReal)) * 100));

      let s = '<div class="hb-item' +
        (hbFlashKey === h.id + "|on" ? " is-flash" : hbFlashKey === h.id + "|off" ? " is-flash-off" : "") +
        '" data-hid="' + h.id + '">';
      const cyc = habitCycleLabel(h);
      const goal = habitGoalText(h);
      s += '<div class="hb-item-top"><i class="hb-dot ' + (h.color || "blue") + '"></i>' +
        '<span class="hb-item-name">' + U.esc(h.name) + "</span>" +
        (cyc ? '<span class="hb-cyc">' + U.esc(cyc) + "</span>" : "");
      if (sorting) {
        s += '<button class="hb-mv" data-act="move-habit" data-id="' + h.id + '" data-dir="up" aria-label="上移">↑</button>' +
          '<button class="hb-mv" data-act="move-habit" data-id="' + h.id + '" data-dir="down" aria-label="下移">↓</button>';
      } else {
        s += '<button class="hb-edit" data-act="edit-habit" data-id="' + h.id + '" aria-label="编辑">✎</button>' +
          '<button class="hb-del" data-act="del-habit" data-id="' + h.id + '" aria-label="删除">×</button>';
      }
      s += "</div>";
      /* 目标徽标单独一行，两列布局时也不会把名称挤没 */
      if (goal) s += '<div class="hb-goal">' + U.esc(goal) + "</div>";

      /* 打卡标记：方块随周期变化——日/次看最近 7 天，月看最近 7 个月，年看最近 7 年；
         只有当前那一格能点，历史格只显示结果 */
      const cyc2 = habitCycleOf(h);
      const isVal = habitModeOf(h) === "value";
      const nodes = habitGrid(h);
      const doneN = nodes.filter(function (n) { return n.on; }).length;
      s += '<div class="hb-sq">';
      nodes.forEach(function (n) {
        /* 格内两行：上行日期永远在，下行才是数值/空位——日期轴不会被打断 */
        const cls = "hb-node hb-block" + (n.on ? " on " + (h.color || "blue") : "") +
          (isVal && n.val != null ? " val" + (n.ok ? " ok" : " ng") : "") +
          (n.cur ? " today" : "") + (hbPopKey === h.id + "|" + n.key ? " is-pop" : "") +
          (n.date ? "" : " past") + (isVal ? " two" : "");
        const aria = n.key + (n.val != null ? " " + habitNumText(n.val) + habitTargetUnit(h) + (n.ok ? " 达标" : " 未达标") : (n.on ? " 已记录" : " 未记录"));
        /* 补打卡只对按日/按次的习惯开放：月、年那一格代表整月整年，补进去会算错周期 */
        const fillDate = (!n.date && (cyc2 === "day" || cyc2 === "times" || cyc2 === "custom") &&
          /^\d{4}-\d{2}-\d{2}$/.test(String(n.key))) ? String(n.key) : "";
        let inner = '<i class="hb-d">' + U.esc(String(n.label)) + "</i>";
        if (isVal && n.val != null) {
          inner += '<b class="hb-v">' + U.esc(habitNumText(n.val)) + "</b>";
        }
        if (n.date) {
          s += '<button class="' + cls + '" data-act="' + (isVal ? "edit-check" : "toggle-check") + '" data-id="' + h.id + '" data-date="' + n.date + '"' +
            ' aria-label="' + aria + '">' + inner + "</button>";
        } else if (fillDate) {
          /* 按日/按次的习惯：过去的日子也能补，点开就是那天 */
          s += '<button class="' + cls + ' fillafter" data-act="' + (isVal ? "edit-check" : "toggle-check") + '" data-id="' + h.id + '" data-date="' + fillDate + '"' +
            ' aria-label="补 ' + U.esc(fillDate) + '：' + aria + '">' + inner + "</button>";
        } else {
          s += '<span class="' + cls + '" aria-label="' + aria + '">' + inner + "</span>";
        }
      });
      s += "</div>";

      let foot = "";
      if (isVal) {
        /* 记数值：报当期最新值 + 这排格子里达标几格 */
        const spanKey = cyc2 === "month" ? today.slice(0, 7) : cyc2 === "year" ? today.slice(0, 4) : today;
        const scope = cyc2 === "month" ? "本月" : cyc2 === "year" ? "本年" : "今日";
        const recs = mine
          .filter(function (c) {
            return habitCheckVal(c) != null && String(c.date).slice(0, spanKey.length) === spanKey;
          })
          .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
        const lastV = recs.length ? habitCheckVal(recs[recs.length - 1]) : null;
        const okN = nodes.filter(function (n) { return n.ok; }).length;
        foot = scope + " " +
          (lastV == null ? '<b>—</b> ' + U.esc(habitTargetUnit(h)) : "<b>" + habitNumText(lastV) + "</b> " + U.esc(habitTargetUnit(h))) +
          " · 达标 " + okN + "/" + nodes.length;
      } else if (cyc2 === "month") {
        const yr = today.slice(0, 4);
        const months = {};
        mine.forEach(function (c) { if (c.date.slice(0, 4) === yr) months[c.date.slice(0, 7)] = 1; });
        foot = "<b>" + doneN + "</b>/7 个月 · 本年 " + Object.keys(months).length + "/12";
      } else if (cyc2 === "year") {
        foot = "<b>" + doneN + "</b>/7 年 · 累计 " + mine.length + " 次";
      } else if (cyc2 === "times") {
        foot = "累计 " + mine.length + " 次 · 本月 " + rate + "%";
      } else {
        foot = "<b>" + doneN + "</b>/7 天 · 本月 " + rate + "%";
      }
      const pg = habitGoalProgress(h);
      if (pg) foot += " · " + pg.label + " " + pg.done + "/" + pg.target + " " + pg.unit;
      s += '<div class="hb-item-foot">' + foot + "</div>";
      s += "</div>";
      return s;
    };

    /* 按类别分组：健康组固定在最前；组内顺序按用户排的 order，没排过的按新建时间倒序 */
    const groups = [];
    HABIT_CATS.forEach(function (c) { groups.push({ k: c.k, t: c.t, items: [] }); });
    const byKey = {};
    groups.forEach(function (g) { byKey[g.k] = g; });
    habits.filter(function (h) { return !h.hidden; }).forEach(function (h) {
      const k = habitCatOf(h);
      if (byKey[k]) { byKey[k].items.push(h); return; }
      const name = habitCatLabel(h);
      const gk = "x-" + name;
      if (!byKey[gk]) { byKey[gk] = { k: gk, t: name, items: [] }; groups.push(byKey[gk]); }
      byKey[gk].items.push(h);
    });

    groups.forEach(function (g) {
      const isHealth = g.k === "health";
      if (!g.items.length && !isHealth) return;
      /* 健康组和其他组一样显示条数，折叠起来也知道里面有几条 */
      const right = '<span class="more">' + g.items.length + " 个</span>";
      const f = V.foldHead("hb-g-" + g.k, g.t, right);
      html += f.open;
      if (g.items.length) {
        /* 生活的打卡脚注偏长，横向两列会挤成两行；组里只有一条时也直接铺满整行 */
        html += '<div class="card"><div class="hb-grid' +
          (g.k === "life" || g.items.length === 1 ? " one" : "") + '">';
        g.items.forEach(function (h) { html += itemHtml(h); });
        html += "</div></div>";
      } else if (!habits.length) {
        html += '<div class="card"><div class="hb-legend">还没有习惯，先加一个想坚持的事</div>' +
          '<div class="row"><button class="btn btn-primary" data-act="new-habit">新打卡</button></div></div>';
      }
      /* 体重、睡眠已经用「记数值」打卡做条目，这两块折叠不再出现在打卡页 */
      html += f.close;
    });

    return html;
  }

  /* ---------------- 日记的轻量格式 ---------------- */
  /* 正文存的是纯文本，编辑时的按钮只在文字外面套记号：
     **粗**、*斜*、~~删除~~、==高亮==、> 引用、- 列表、1. 编号、--- 分隔线。
     好处是老日记原样能看，新日记在列表里也能显出粗细与高亮 */
  function stripMarks(s) {
    return String(s || "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/~~(.+?)~~/g, "$1")
      .replace(/==(.+?)==/g, "$1")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
      .replace(/^(#{1,3}\s+|>\s?|-\s|\d+\.\s)/gm, "");
  }
  function rich(s) {
    let h = U.esc(String(s || ""));
    /* 先认行首记号：小标题、引用、列表、编号、分隔线各给一个轻样式。
       独立成行的块不加 <br>，否则 block 元素后面多出一条空行 */
    let prevBlock = false;
    h = h.split("\n").map(function (line) {
      let out = line;
      let block = false;
      if (/^-{3,}\s*$/.test(line)) { out = '<i class="dy-hr"></i>'; block = true; }
      else if (/^#{1,3}\s+/.test(line)) { out = '<em class="dy-sub">' + line.replace(/^#{1,3}\s+/, "") + "</em>"; block = true; }
      else if (/^&gt;\s?/.test(line)) { out = '<em class="dy-quote">' + line.replace(/^&gt;\s?/, "") + "</em>"; block = true; }
      else if (/^\s*[-•]\s+/.test(line)) { out = '<em class="dy-li">' + line.replace(/^\s*[-•]\s+/, "") + "</em>"; block = true; }
      else if (/^\d+\.\s+/.test(line)) { out = '<em class="dy-li">' + line + "</em>"; block = true; }
      const piece = (out === line ? line : out);
      const sep = !prevBlock && !block && line !== "" ? "<br>" : "";
      prevBlock = block;
      return sep + piece;
    }).join("");
    h = h.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    h = h.replace(/~~(.+?)~~/g, "<s>$1</s>");
    h = h.replace(/==(.+?)==/g, '<mark class="dy-hl">$1</mark>');
    h = h.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
    /* 正文开头/结尾的空行、以及连续空行都收掉，摘要里不留多余空档 */
    h = h.replace(/^(<br>)+/, "").replace(/(<br>)+$/, "").replace(/(<br>){2,}/g, "<br>");
    return h;
  }

  /* ---------------- 总览 ---------------- */
  function allDates() {
    const today = U.todayStr();
    const set = {};
    function note(d) {
      // 未来日期（如排到下周的待办）不算「记录过的一天」
      if (d && d <= today) set[d] = 1;
    }
    ["weights", "sleeps", "ratings", "diaries", "photos"].forEach(function (k) {
      Store.list(k).forEach(function (x) { note(x.date); });
    });
    /* 待办、记账同样算「这天有记录」 */
    ["tasks", "txns"].forEach(function (k) {
      Store.list(k).forEach(function (x) { note(x.date); });
    });
    Store.list("habitChecks").forEach(function (c) { note(c.date); });
    return Object.keys(set).sort();
  }

  function textLen(s) {
    return String(s || "").replace(/\s/g, "").length;
  }

  function countChars() {
    let n = 0;
    Store.list("diaries").forEach(function (x) { n += textLen(x.title) + textLen(x.text); });
    Store.list("stickies").forEach(function (x) { n += textLen(x.text); });
    ["weights", "sleeps", "ratings", "photos"].forEach(function (k) {
      Store.list(k).forEach(function (x) { n += textLen(x.note); });
    });
    // 待办、记账里的文字也算写下的内容
    Store.list("tasks").forEach(function (x) { n += textLen(x.title) + textLen(x.note); });
    Store.list("txns").forEach(function (x) { n += textLen(x.note); });
    Store.list("notes").forEach(function (x) { n += textLen(x.title) + textLen(x.content); });
    return n;
  }

  // 从今天（或昨天）往前数连续有记录的天数
  function streakDays(dates) {
    const today = U.todayStr();
    const list = dates.filter(function (d) { return d <= today; });
    if (!list.length) return 0;
    const last = list[list.length - 1];
    let cur = last === today ? today : last === U.addDays(today, -1) ? U.addDays(today, -1) : "";
    let n = 0;
    while (cur && list.indexOf(cur) >= 0) {
      n++;
      cur = U.addDays(cur, -1);
    }
    return n;
  }

  function homeView() {
    const dates = allDates();
    const chars = countChars();
    const books = [
      { v: "diary", t: "日记", n: Store.list("diaries").length, u: "篇" },
      { v: "todo", t: "待办", n: Store.list("tasks").length, u: "条" },
      { v: "ledger", t: "记账", n: Store.list("txns").length, u: "笔" },
      { v: "anniv", t: "纪念日", n: Store.list("anniv").length, u: "个" },
      { v: "courses", t: "课表", n: Store.list("courses").length, u: "门" },
      { v: "sticky", t: "便签", n: Store.list("stickies").length, u: "张" },
      { v: "habit", t: "打卡", n: Store.list("habitChecks").length, u: "次" },
      { v: "photo", t: "照片", n: Store.list("photos").length, u: "张" },
    ];
    const total = books.reduce(function (s, b) { return s + b.n; }, 0);

    const q = V.state.recQ || "";
    let html = head("手账", "记录天数 " + dates.length + " 天", "");
    /* 搜索栏放在总览最上面，边打边搜；有关键词时先遮住下面的统计与日历 */
    html += '<div class="sr-bar ov-sr">' +
      '<input id="srInput" class="sr-input" type="search" enterkeyhint="search" placeholder="在时光簿中搜索，请输入关键字词，打卡，日历等等" value="' + U.esc(q) + '">' +
      '<button class="sr-clear" id="srClear" data-act="sr-clear" aria-label="清空"' + (q ? "" : " hidden") + ">×</button></div>";
    html += '<div id="srList" class="sr-list">' + (q.trim() ? srResults(q.trim()) : "") + "</div>";
    html += '<div id="ovBody"' + (q.trim() ? " hidden" : "") + ">";
    html += '<div class="ov-grid">' +
      '<div class="ov-cell"><b>' + dates.length + '</b><span>记录天数</span></div>' +
      '<div class="ov-cell"><b>' + streakDays(dates) + '</b><span>连续天数</span></div>' +
      '<div class="ov-cell"><b>' + chars.toLocaleString("zh-CN") + '</b><span>总字数</span></div>' +
      '<div class="ov-cell"><b>' + total + '</b><span>记录总数</span></div>' +
      "</div>";

    // 记录日历：一格一天，彩点表示当天记了哪些本子
    let side = calCard();

    let booksHtml = '<div class="card ov-books">';
    books.forEach(function (b) {
      booksHtml += '<button class="ov-row" data-act="go-tab" data-v="' + b.v + '">' +
        '<span class="ov-name">' + b.t + "</span>" +
        '<span class="ov-num">' + b.n + " " + b.u + "</span>" +
        '<span class="ov-arrow">›</span></button>';
    });
    booksHtml += "</div>";
    side += booksHtml;

    /* 桌面宽屏：今天的时间流在左，日历与各本入口在右；窄屏仍按原顺序竖排 */
    html += '<div class="ov-cols">' +
      '<div class="ov-col-main">' + dayBlock() + "</div>" +
      '<div class="ov-col-side">' + side + "</div>" +
      "</div>";

    if (!dates.length) html += empty("手账还是空的，从日记写第一篇开始", "📔");
    html += "</div>";
    return html;
  }

  /* ---------------- 今日一页：一天里所有本子合成一条时间流 ---------------- */
  V.state.dayDate = V.state.dayDate || "";

  function dayClip(s, n) {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n) + "…" : t;
  }

  // 便签没有 date 字段，用创建时间反推日期
  function dayOf(x) {
    if (x.date) return x.date;
    return x.createdAt ? U.fmtDate(new Date(x.createdAt)) : "";
  }

  // 记录发生在这天的第几分钟；补记的旧内容不在当天时给一个默认位置
  function dayMinOf(date, ts, fallback) {
    if (!ts) return fallback;
    const d = new Date(ts);
    if (U.fmtDate(d) !== date) return fallback;
    return d.getHours() * 60 + d.getMinutes();
  }

  function dayEntries(date) {
    const out = [];
    function push(o) {
      o.at = U.clamp(Math.round(o.at || 0), 0, 1439);
      out.push(o);
    }

    Store.list("tasks").forEach(function (x) {
      if (x.date !== date) return;
      const done = !!x.done;
      push({
        at: x.time ? U.hmToMin(x.time) : dayMinOf(date, done ? x.doneAt || x.createdAt : x.createdAt, 720),
        tag: "待办", dot: done ? "green" : "gold",
        act: "rc-edit-task", id: x.id,
        t: U.esc(x.title || "未命名"),
        s: done ? "已完成" : (x.note ? U.esc(dayClip(x.note, 24)) : "待办"),
      });
    });

    Store.list("txns").forEach(function (x) {
      if (x.date !== date) return;
      const inc = x.dir === "income";
      const tail = (x.category ? U.esc(x.category) : "") + (x.note ? (x.category ? " · " : "") + U.esc(dayClip(x.note, 20)) : "");
      push({
        at: dayMinOf(date, x.createdAt, 720), tag: "记账", dot: inc ? "green" : "rose",
        act: "rc-edit-txn", id: x.id,
        t: (inc ? "收入 " : "支出 ") + money(x.amount),
        s: tail,
      });
    });

    Store.list("diaries").forEach(function (x) {
      if (x.date !== date) return;
      const m = moodBy(x.mood);
      push({
        at: dayMinOf(date, x.createdAt, 720), tag: "日记", dot: "purple",
        act: "edit-diary", id: x.id,
        t: U.esc(x.title || dayClip(stripMarks(x.text), 18) || "日记"),
        s: m.e + " " + m.t + (x.weather ? " · " + U.esc(x.weather) : ""),
      });
    });



    Store.list("stickies").forEach(function (x) {
      if (dayOf(x) !== date) return;
      push({
        at: dayMinOf(date, x.createdAt, 720), tag: "便签", dot: "olive",
        act: "edit-sticky", id: x.id,
        t: U.esc(dayClip(x.text, 22)),
        s: "",
      });
    });

    const habits = {};
    Store.list("habits").forEach(function (h) { habits[h.id] = h; });
    Store.list("habitChecks").forEach(function (c) {
      if (c.date !== date) return;
      const h = habits[c.habitId];
      if (!h) return;
      push({
        at: dayMinOf(date, c.createdAt, 1260), tag: "打卡", dot: h.color || "blue",
        act: "", id: "",
        t: "打卡 · " + U.esc(h.name),
        s: "",
      });
    });

    Store.list("photos").forEach(function (x) {
      if (x.date !== date) return;
      push({
        at: dayMinOf(date, x.createdAt, 720), tag: "照片", dot: "rose",
        act: "view-photo", id: x.id,
        t: U.esc(x.note || "一张照片"),
        s: "",
        img: x.img,
      });
    });

    out.sort(function (a, b) { return a.at - b.at; });
    return out;
  }

  /* 总览里的「今日」块：一天里所有本子合成一条时间流，日期在块内前后翻 */
  function dayBlock() {
    const today = U.todayStr();
    const date = V.state.dayDate || today;
    const isToday = date === today;
    const list = dayEntries(date);

    let mins = 0;
    let outSum = 0;
    let habitN = 0;
    Store.list("tasks").forEach(function (x) { if (x.date === date) mins += taskMin(x); });
    Store.list("txns").forEach(function (x) {
      if (x.date !== date) return;
      if (x.dir !== "income") outSum += Number(x.amount) || 0;
    });
    Store.list("habitChecks").forEach(function (c) { if (c.date === date) habitN++; });

    let html = '<div class="card ov-day">';
    html += '<div class="dp-bar">' +
      '<button class="dp-arrow" data-act="day-prev" aria-label="前一天">‹</button>' +
      '<div class="dp-title"><b>' + U.cnDate(date) + '</b><span>' + U.weekday(date) +
      (isToday ? " · 今天" : "") + "</span></div>" +
      '<button class="dp-arrow" data-act="day-next" aria-label="后一天">›</button></div>';

    html += '<div class="ov-day-num">' +
      "<span><b>" + list.length + "</b>条记录</span>" +
      "<span><b>" + fmt1(mins / 60) + "</b>小时</span>" +
      "<span><b>" + money(outSum) + "</b>支出</span>" +
      "<span><b>" + habitN + "</b>打卡</span>" +
      (isToday ? "" : '<button class="dp-back" data-act="day-today">回到今天</button>') +
      "</div>";

    if (!list.length) {
      html += '<div class="ov-day-empty">这一天还没有记录</div>';
      html += '<div class="dp-quick">' +
        '<button class="btn btn-sm" data-act="day-add-diary">写日记</button>' +
        '<button class="btn btn-sm" data-act="day-add-block">加待办</button>' +
        '<button class="btn btn-sm" data-act="day-add-txn">记一笔</button>' +
        "</div>";
      html += "</div>";
      return html;
    }

    html += '<div class="dp-flow">';
    list.forEach(function (it) {
      const attr = it.act ? ' data-act="' + it.act + '" data-id="' + it.id + '"' : "";
      html += '<div class="dp-row' + (it.act ? " tap" : "") + '"' + attr + ">";
      html += '<span class="dp-time">' + U.minToHM(it.at) + "</span>";
      html += '<span class="dp-rail"><i class="dp-dot ' + (it.dot || "blue") + '"></i></span>';
      html += '<div class="dp-main">';
      html += '<span class="dp-tag">' + it.tag + "</span>";
      html += '<div class="dp-t">' + it.t + "</div>";
      if (it.s) html += '<div class="dp-s">' + it.s + "</div>";
      if (it.img) html += '<div class="dp-thumb"><img src="' + it.img + '" alt=""></div>';
      html += "</div></div>";
    });
    html += "</div></div>";
    return html;
  }

  /* ---------------- 记录日历：哪天记了哪些本子 ---------------- */
  V.state.ovMonth = V.state.ovMonth || "";

  const CAL_DOTS = [
    { k: "diary", c: "purple" },
    { k: "task", c: "gold" },
    { k: "txn", c: "rose" },
    { k: "body", c: "teal" },
    { k: "more", c: "olive" },
  ];

  // 一次遍历建索引，避免逐天扫全表
  function markMap() {
    const m = {};
    function add(d, k) {
      if (!d) return;
      const o = m[d] || (m[d] = {});
      o[k] = 1;
    }
    Store.list("diaries").forEach(function (x) { add(x.date, "diary"); });
    Store.list("tasks").forEach(function (x) { add(x.date, "task"); });
    Store.list("txns").forEach(function (x) { add(x.date, "txn"); });
    Store.list("stickies").forEach(function (x) { add(dayOf(x), "more"); });
    Store.list("photos").forEach(function (x) { add(x.date, "more"); });
    Store.list("habitChecks").forEach(function (x) { add(x.date, "more"); });
    return m;
  }

  function calCard() {
    const today = U.todayStr();
    const month = V.state.ovMonth || today.slice(0, 7);
    const y = Number(month.slice(0, 4));
    const mo = Number(month.slice(5, 7));
    const marks = markMap();
    const daysInMonth = new Date(y, mo, 0).getDate();
    // 一周从哪开始看设置（默认周一）
    const lead = U.weekOff(y + "-" + U.pad(mo) + "-01");

    let html = '<div class="card ov-cal">';
    html += '<div class="ov-cal-head">' +
      '<button class="ov-cal-arrow" data-act="ov-cal-prev" aria-label="上个月">‹</button>' +
      '<button class="ov-cal-title" data-act="ov-cal-today">' + y + " 年 " + mo + " 月</button>" +
      '<button class="ov-cal-arrow" data-act="ov-cal-next" aria-label="下个月">›</button></div>';
    html += '<div class="ov-cal-week">' +
      U.weekHeads().map(function (w) { return "<span>" + w + "</span>"; }).join("") +
      "</div>";
    html += '<div class="ov-cal-grid">';
    for (let i = 0; i < lead; i++) html += '<span class="ov-cal-pad"></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = month + "-" + U.pad(d);
      const mk = marks[ds] || {};
      const kinds = CAL_DOTS.filter(function (x) { return mk[x.k]; });
      /* 一天最多画 3 个点，剩下的折成 "+n"：
         6 个点并排会顶满格子，小屏上像撒彩纸 */
      const shown = kinds.slice(0, 3);
      const rest = kinds.length - shown.length;
      const dots = shown.map(function (x) { return '<i class="' + x.c + '"></i>'; }).join("") +
        (rest > 0 ? '<b class="ov-cal-rest">+' + rest + "</b>" : "");
      html += '<button class="ov-cal-cell' + (ds === today ? " today" : "") + (dots ? " has" : "") +
        '" data-act="ov-cal-day" data-date="' + ds + '" title="' + kinds.length + ' 类记录">' +
        '<span class="ov-cal-n">' + d + "</span>" +
        '<span class="ov-cal-dots">' + dots + "</span></button>";
    }
    html += "</div>";
    const legend = [["purple", "日记"], ["blue", "时间"], ["gold", "待办"], ["rose", "记账"], ["teal", "身体"], ["olive", "其他"]];
    html += '<div class="ov-cal-legend">' + legend.map(function (x) {
      return '<span><i class="' + x[0] + '"></i>' + x[1] + "</span>";
    }).join("") + "</div></div>";
    return html;
  }

  /* ---------------- 日记本 ---------------- */
  function moodBy(v) {
    return MOODS.find(function (m) { return m.v === v; }) || MOODS[1];
  }

  function diaryView() {
    const arr = Store.list("diaries").slice().sort(byDateDesc);
    const month = U.todayStr().slice(0, 7);
    let inMonth = 0;
    let chars = 0;
    arr.forEach(function (x) {
      if (String(x.date || "").slice(0, 7) === month) inMonth++;
      chars += textLen(x.text);
    });

    let html = head(
      "日记",
      arr.length + " 篇 · " + chars.toLocaleString("zh-CN") + " 字",
      '<button class="btn btn-primary" data-act="new-diary">+ 写日记</button>'
    );
    html += '<div class="dy-stat">本月写了 ' + inMonth + " 篇</div>";

    if (!arr.length) {
      html += empty("还没有日记，写一句今天的感受", "📖");
    } else {
      html += '<div class="dy-list">';
      arr.forEach(function (x) {
        const m = moodBy(x.mood);
        /* 摘要保留换行，rich() 才认得出行首的列表、引用、小标题；
           截断时如果正好切在记号中间，就把尾巴上那半截记号去掉 */
        const body = String(x.text || "").replace(/[ \t]+/g, " ").trim();
        const more = body.length > 120;
        const cut = more ? body.slice(0, 120).replace(/(\*\*|\*|~~|==)$/, "") : body;
        html += '<article class="card dy-card" data-act="edit-diary" data-id="' + x.id + '">';
        /* 天气原来压在最后一行「N 字 · 晴」里，现在提到日期行：日期 · 星期 · 天气，再往右才是心情 */
        html += '<div class="dy-head">' +
          '<span class="dy-date">' + U.cnDate(x.date) + " · " + U.weekday(x.date) +
          (x.weather ? ' <span class="dy-wx">' + U.esc(x.weather) + "</span>" : "") + "</span>" +
          '<span class="dy-mood">' + m.e + " " + m.t + "</span></div>";
        if (x.title) html += '<h3 class="dy-title">' + U.esc(x.title) + "</h3>";
        html += '<p class="dy-text dy-rich">' + rich(cut) + (more ? "…" : "") + "</p>";
        html += '<div class="dy-meta">' + textLen(x.text) + " 字</div>";
        html += "</article>";
      });
      html += "</div>";
    }

    return html;
  }

  /* ---------------- 照片 ---------------- */
  function photoSize(arr) {
    let n = 0;
    arr.forEach(function (x) { n += String(x.img || "").length; });
    return n;
  }

  function photoView() {
    const arr = Store.list("photos").slice().sort(byDateDesc);
    const kb = Math.round(photoSize(arr) / 1024);
    const scored = arr.filter(function (x) { return Number(x.score || 0) > 0; });
    const avg = scored.length
      ? scored.reduce(function (s, x) { return s + Number(x.score || 0); }, 0) / scored.length
      : 0;

    let html = head(
      "照片",
      arr.length + " 张 · 约 " + kb + " KB",
      '<button class="btn btn-primary" data-act="new-photo">+ 加一张</button>'
    );

    /* 评分并进照片：只统计打过分（score>0）的照片；一张都没打分就只留一行提示 */
    if (scored.length) {
      html += '<div class="card rec-top"><div class="rec-big"><b>' + fmt1(avg) +
        "</b><span>分</span></div>";
      html += '<div class="rec-sub">平均评分 · ' + scored.length + " 张打过分（满分 10 星）</div>" +
        '<div class="rec-stars">' + stars(Math.round(avg)) + "</div></div>";
    } else {
      html += '<div class="ph-hint">还没有打分的照片 · 加图时可以在 1–10 星里挑一颗</div>';
    }

    if (!arr.length) return html + empty("把今天的画面留下来，顺手打个分", "🖼️");

    html += '<div class="ph-grid">';
    arr.forEach(function (x) {
      const sc = Number(x.score || 0);
      html += '<button class="ph-cell" data-act="view-photo" data-id="' + x.id + '">' +
        '<img src="' + x.img + '" alt="" loading="lazy">' +
        (sc ? '<span class="ph-score">★ ' + sc + "</span>" : "") +
        '<span class="ph-date">' + U.shortDate(x.date) + "</span></button>";
    });
    html += "</div>";
    return html;
  }

  /* ---------------- 待办占用的时长 ---------------- */
  /* 待办可选填开始/结束时间；只填开始时间的按 30 分钟占位，供日历·日的时间轴排布 */
  function taskMin(t) {
    if (!t || !t.time) return 0;
    const s = U.hmToMin(t.time);
    if (isNaN(s)) return 0;
    const e = t.endTime ? U.hmToMin(t.endTime) : s + 30;
    if (isNaN(e) || e <= s) return 30;
    return e - s;
  }
  /* ---------------- Todo 本 ---------------- */
  function taskSort(a, b) {
    const ad = a.date || "9999-99-99";
    const bd = b.date || "9999-99-99";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return (Number(b.pri) || 0) - (Number(a.pri) || 0);
  }

  function priLabel(p) {
    return p >= 3 ? "高" : p === 2 ? "中" : "低";
  }

  function todoRow(x, done) {
    const lf = x.listId ? V.listById(x.listId) : null;
    const meta = [];
    if (lf) meta.push(U.esc(lf.name));
    if (x.time) meta.push(U.esc(x.time));
    if (!x.date) meta.push("无日期");
    else if (String(x.date).slice(0, 4) !== U.todayStr().slice(0, 4)) meta.push(U.esc(x.date));
    const pri = Number(x.pri) || 0;
    return '<div class="td-row' + (done ? " done" : "") + '" data-act="rc-edit-task" data-id="' + x.id + '">' +
      '<button class="td-check' + (done ? " on" : "") + '" data-act="' + (done ? "todo-undo" : "todo-check") +
      '" data-id="' + x.id + '"></button>' +
      '<span class="td-title">' + U.esc(x.title || "未命名") + "</span>" +
      (pri > 0 ? '<span class="td-pri p' + Math.min(pri, 3) + '">' + priLabel(pri) + "</span>" : "") +
      (meta.length ? '<span class="td-meta">' + meta.join(" · ") + "</span>" : "") +
      "</div>";
  }

  function todoView() {
    const all = Store.list("tasks");
    const open = all.filter(function (x) { return !x.done; }).sort(taskSort);
    const done = all.filter(function (x) { return x.done; }).sort(function (a, b) {
      return (b.doneAt || 0) - (a.doneAt || 0);
    });
    const today = U.todayStr();
    const tomorrow = U.addDays(today, 1);
    const weekEnd = U.addDays(today, 7);
    const overdue = open.filter(function (x) { return x.date && x.date < today; });

    let html = head(
      "Todo本",
      open.length + " 条待办" + (overdue.length ? " · 逾期 " + overdue.length : "") +
        " · 已完成 " + done.length,
      '<button class="btn btn-primary" data-act="rc-new-task">+ 加待办</button>'
    );

    if (!open.length) {
      html += empty("待办清空了，休息一下", "✅");
    } else {
      const buckets = [
        { t: "已逾期", list: overdue },
        { t: "今天", list: open.filter(function (x) { return x.date === today; }) },
        { t: "明天", list: open.filter(function (x) { return x.date === tomorrow; }) },
        { t: "接下来", list: open.filter(function (x) { return x.date && x.date > tomorrow && x.date <= weekEnd; }) },
        { t: "更远 / 无日期", list: open.filter(function (x) { return !x.date || x.date > weekEnd; }) },
      ];
      buckets.forEach(function (bk) {
        if (!bk.list.length) return;
        html += '<div class="td-group"><div class="td-group-h">' + bk.t + " · " + bk.list.length + "</div>";
        bk.list.forEach(function (x) { html += todoRow(x, false); });
        html += "</div>";
      });
    }

    if (done.length) {
      html += '<div class="td-group td-done-box"><div class="td-group-h">已完成 · ' + done.length + "</div>";
      done.slice(0, 5).forEach(function (x) { html += todoRow(x, true); });
      html += "</div>";
    }
    return html;
  }

  /* ---------------- 记账 ---------------- */
  function money(n) {
    return (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
  }

  /* 记账的六个子页：流水用手账版，其余复用老账本面板 */
  const LG_TABS = [
    { v: "flow", t: "流水" },
    { v: "dash", t: "看板" },
    { v: "budget", t: "预算" },
    { v: "accounts", t: "账户" },
    { v: "gifts", t: "人情" },
    { v: "invests", t: "投资" },
  ];

  function lgSeg(cur) {
    let s = '<div class="seg ledger-seg lg-seg">';
    LG_TABS.forEach(function (t) {
      s += '<button class="' + (t.v === cur ? "on" : "") + '" data-act="lg-tab" data-v="' + t.v + '">' + t.t + "</button>";
    });
    return s + "</div>";
  }

  function ledgerView() {
    const sub = V.state.lgTab || "flow";
    if (sub !== "flow" && typeof V.ledgerPanel === "function") {
      const subLabel = (LG_TABS.find(function (t) { return t.v === sub; }) || { t: "" }).t;
      let h = head("记账", "账本内页 · " + subLabel,
        '<button class="btn btn-primary" data-act="rc-new-txn">+ 记一笔</button>');
      h += lgSeg(sub);
      h += V.ledgerPanel(sub);
      return h;
    }

    const arr = Store.list("txns").slice().sort(byDateDesc);
    const month = U.todayStr().slice(0, 7);
    let inSum = 0;
    let outSum = 0;
    arr.forEach(function (x) {
      if (String(x.date || "").slice(0, 7) !== month) return;
      const v = Number(x.amount) || 0;
      if (x.dir === "income") inSum += v;
      else outSum += v;
    });

    let html = head(
      "记账",
      "共 " + arr.length + " 笔",
      '<button class="btn btn-primary" data-act="rc-new-txn">+ 记一笔</button>'
    );
    html += lgSeg(sub);
    html += '<div class="ov-grid lg-grid">' +
      '<div class="ov-cell"><b>' + money(outSum) + '</b><span>本月支出</span></div>' +
      '<div class="ov-cell"><b>' + money(inSum) + '</b><span>本月收入</span></div>' +
      '<div class="ov-cell"><b>' + money(inSum - outSum) + '</b><span>本月结余</span></div>' +
      "</div>";

    if (!arr.length) return html + empty("还没有流水，去账本记第一笔", "💰");

    const groups = {};
    const order = [];
    arr.forEach(function (x) {
      if (!x.date) return;
      if (!groups[x.date]) { groups[x.date] = []; order.push(x.date); }
      groups[x.date].push(x);
    });

    html += '<div class="lg-days">';
    order.forEach(function (d) {
      const list = groups[d];
      let dayOut = 0;
      let dayIn = 0;
      list.forEach(function (x) {
        const v = Number(x.amount) || 0;
        if (x.dir === "income") dayIn += v;
        else dayOut += v;
      });
      html += '<section class="card lg-day">';
      html += '<div class="lg-day-h"><span>' + U.shortDate(d) + "</span><i>" +
        (dayOut ? "支出 " + money(dayOut) : "") +
        (dayOut && dayIn ? " · " : "") +
        (dayIn ? "收入 " + money(dayIn) : "") + "</i></div>";
      list.forEach(function (x) {
        const inc = x.dir === "income";
        html += '<div class="lg-row" data-act="rc-edit-txn" data-id="' + x.id + '">' +
          '<span class="lg-cat">' + U.esc(x.category || (inc ? "收入" : "支出")) + "</span>" +
          '<span class="lg-note">' + U.esc(x.note || "") + "</span>" +
          '<span class="lg-amt ' + (inc ? "in" : "out") + '">' + (inc ? "+" : "-") + money(x.amount) + "</span>" +
          "</div>";
      });
      html += "</section>";
    });
    html += "</div>";
    return html;
  }

  /* 图片压缩：最长边 maxSide，输出 jpeg */
  function compressImage(file, maxSide, quality) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () {
        const img = new Image();
        img.onload = function () {
          let w = img.width;
          let h = img.height;
          const scale = Math.min(1, maxSide / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          const cv = document.createElement("canvas");
          cv.width = w;
          cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          resolve(cv.toDataURL("image/jpeg", quality));
        };
        img.onerror = function () { reject(new Error("图片读不出来")); };
        img.src = String(reader.result || "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /* 标签条两端是否还有没露出来的项：给外层容器打上 edge-l / edge-r，CSS 据此显示渐隐 */
  function syncTabEdge() {
    const wrap = document.querySelector(".rec-tabs");
    if (!wrap) return;
    const box = wrap.parentElement;
    if (!box || !box.classList || !box.classList.contains("rec-tabs-wrap")) return;
    const max = wrap.scrollWidth - wrap.clientWidth;
    /* 只要有溢出，两端箭头都露出来；已经到某一端时那一端变淡，表示这边没内容了 */
    box.classList.toggle("ovf", max > 2);
    box.classList.toggle("edge-l", max > 2 && wrap.scrollLeft > 2);
    box.classList.toggle("edge-r", max > 2 && wrap.scrollLeft < max - 2);
  }

  /* 手账顶部标签横向溢出时，把当前标签滚到可视中间。
     smooth=true 时用平滑滚动，切换标签时看到的是"滑过去"，不是瞬移。 */
  function centerTab(smooth) {
    setTimeout(function () {
      const wrap = document.querySelector(".rec-tabs");
      if (!wrap) return;
      if (!wrap.__edgeBound) {
        wrap.addEventListener("scroll", syncTabEdge, { passive: true });
        wrap.__edgeBound = true;
      }
      const cur = wrap.querySelector(".rec-tab.on");
      if (cur) {
        const left = Math.max(0, cur.offsetLeft - (wrap.clientWidth - cur.offsetWidth) / 2);
        if (smooth && typeof wrap.scrollTo === "function") {
          try {
            wrap.scrollTo({ left: left, behavior: "smooth" });
          } catch (e) {
            wrap.scrollLeft = left;
          }
        } else {
          wrap.scrollLeft = left;
        }
      }
      syncTabEdge();
    }, 80);
  }
  V.recAfterRender = function () {
    centerTab();
    const tab = V.state.recTab || "home";
    if (tab === "search") bindSearch();
    if (tab === "home") bindOvSearch();
  };

  /* ---------------- 搜索：跨十一个本子找内容 ---------------- */
  V.state.recQ = V.state.recQ || "";

  function srHit(text, q) {
    return String(text || "").toLowerCase().indexOf(q.toLowerCase()) >= 0;
  }

  // 取命中位置前后的片段，把关键词包成 <b>
  function srSeg(text, q) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (!q) return U.esc(t.length > 46 ? t.slice(0, 46) + "…" : t);
    const i = t.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return U.esc(t.length > 46 ? t.slice(0, 46) + "…" : t);
    const from = Math.max(0, i - 10);
    const to = Math.min(t.length, i + q.length + 26);
    return (from > 0 ? "…" : "") +
      U.esc(t.slice(from, i)) +
      "<b>" + U.esc(t.slice(i, i + q.length)) + "</b>" +
      U.esc(t.slice(i + q.length, to)) +
      (to < t.length ? "…" : "");
  }

  function searchHits(q) {
    const out = [];
    if (!q) return out;
    Store.list("diaries").forEach(function (x) {
      if (!srHit(x.title, q) && !srHit(x.text, q)) return;
      out.push({ book: "日记", dot: "purple", act: "edit-diary", id: x.id, date: x.date,
        t: U.esc(x.title || "日记"), s: srSeg(stripMarks(srHit(x.text, q) ? x.text : x.title), q) });
    });
    Store.list("tasks").forEach(function (x) {
      if (!srHit(x.title, q) && !srHit(x.note, q)) return;
      out.push({ book: "待办", dot: "gold", act: "rc-edit-task", id: x.id, date: x.date,
        t: U.esc(x.title || "未命名"),
        s: srSeg(srHit(x.note, q) ? x.note : (x.done ? "已完成" : "未完成"), q) });
    });
    Store.list("txns").forEach(function (x) {
      if (!srHit(x.note, q) && !srHit(x.category, q)) return;
      out.push({ book: "记账", dot: "rose", act: "rc-edit-txn", id: x.id, date: x.date,
        t: (x.dir === "income" ? "收入 " : "支出 ") + money(x.amount),
        s: srSeg(x.note || x.category, q) });
    });
    Store.list("stickies").forEach(function (x) {
      if (!srHit(x.text, q)) return;
      out.push({ book: "便签", dot: "olive", act: "edit-sticky", id: x.id, date: dayOf(x),
        t: srSeg(x.text, q), s: "" });
    });
    Store.list("photos").forEach(function (x) {
      if (!srHit(x.note, q)) return;
      out.push({ book: "照片", dot: "rose", act: "view-photo", id: x.id, date: x.date,
        t: srSeg(x.note || "一张照片", q), s: "" });
    });
    Store.list("notes").forEach(function (x) {
      const tags = Array.isArray(x.tags) ? x.tags.join(" ") : "";
      if (!srHit(x.title, q) && !srHit(x.content, q) && !srHit(tags, q)) return;
      out.push({ book: "记事", dot: "purple", act: "edit-note", id: x.id, date: dayOf(x),
        t: U.esc(x.title || "无标题"), s: srSeg(srHit(x.content, q) ? x.content : tags, q) });
    });
    Store.list("anniv").forEach(function (x) {
      if (!srHit(x.title, q) && !srHit(x.note, q)) return;
      out.push({ book: "纪念日", dot: "rose", act: "edit-anniv", id: x.id, date: x.date,
        t: U.esc(x.title || "纪念日"),
        s: U.esc(U.cnDate(x.date)) + (srHit(x.note, q) ? " · " + U.esc(x.note) : "") });
    });
    Store.list("courses").forEach(function (x) {
      if (!srHit(x.name, q) && !srHit(x.room, q)) return;
      out.push({ book: "课程", dot: "blue", act: "edit-course", id: x.id, date: "",
        t: U.esc(x.name || "课程"), s: srSeg(x.room || "", q) });
    });
    out.sort(function (a, b) {
      const ad = a.date || "";
      const bd = b.date || "";
      return ad < bd ? 1 : ad > bd ? -1 : 0;
    });
    return out;
  }

  function srResults(q) {
    if (!q) return '<div class="sr-hint">输入关键词，在日记、待办、记账、纪念日、课表等页面里查</div>';
    const hits = searchHits(q);
    if (!hits.length) return '<div class="sr-hint">没有找到「' + U.esc(q) + "」</div>";
    let html = '<div class="sr-count">找到 ' + hits.length + " 条</div>";
    hits.forEach(function (h) {
      html += '<button class="sr-row" data-act="' + h.act + '" data-id="' + h.id + '">' +
        '<span class="sr-top"><i class="' + h.dot + '"></i>' + h.book +
        "<em>" + U.shortDate(h.date) + "</em></span>" +
        '<span class="sr-t">' + h.t + "</span>" +
        (h.s ? '<span class="sr-s">' + h.s + "</span>" : "") +
        "</button>";
    });
    return html;
  }

  function searchView() {
    const q = V.state.recQ || "";
    let html = head("搜索", "在手账里找内容", "");
    html += '<div class="sr-bar">' +
      '<input id="srInput" class="sr-input" type="search" enterkeyhint="search" placeholder="比如：周报 / 咖啡 / 医院" value="' + U.esc(q) + '">' +
      '<button class="sr-clear" id="srClear" data-act="sr-clear" aria-label="清空"' + (q ? "" : " hidden") + ">×</button></div>";
    html += '<div id="srList">' + srResults(q.trim()) + "</div>";
    return html;
  }

  function bindSearch() {
    const inp = U.$("#srInput");
    if (!inp) return;
    // 只重绘结果区，不动输入框，边打边搜不失焦
    inp.oninput = function () {
      V.state.recQ = inp.value;
      const q = inp.value.trim();
      const box = U.$("#srList");
      if (box) box.innerHTML = srResults(q);
      const clr = U.$("#srClear");
      if (clr) clr.hidden = !inp.value;
    };
    if (!V.state.recQ) setTimeout(function () { try { inp.focus(); } catch (e) {} }, 120);
  }

  /* 总览页顶部的搜索：只重绘结果区，不跳页、不失焦 */
  function bindOvSearch() {
    const inp = U.$("#srInput");
    if (!inp) return;
    inp.oninput = function () {
      V.state.recQ = inp.value;
      const q = inp.value.trim();
      const box = U.$("#srList");
      if (box) box.innerHTML = q ? srResults(q) : "";
      const body = U.$("#ovBody");
      if (body) body.hidden = !!q;
      const clr = U.$("#srClear");
      if (clr) clr.hidden = !inp.value;
    };
  }

  /* ---------------- 今日一页导出成图 ---------------- */
  /* 导出图的圆点颜色不再写死七色表，直接读当前主题变量，20 色都认 */
  function dotHex(key) {
    const k = key === "gold" ? "amber" : (key || "blue");
    return thx("--" + k, "#426CA2");
  }
  /* 读当前主题变量：导出图跟着系统配色走，不再写死一套纸色 */
  function thx(name, fb) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fb;
    } catch (e) { return fb; }
  }

  const FONT_SC = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';

  function plain(s) {
    return String(s == null ? "" : s)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function fitText(g, text, maxW) {
    const t = String(text || "");
    if (g.measureText(t).width <= maxW) return t;
    let s = t;
    while (s.length > 1 && g.measureText(s + "…").width > maxW) s = s.slice(0, -1);
    return s + "…";
  }

  function roundRect(g, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rad, y);
    g.arcTo(x + w, y, x + w, y + h, rad);
    g.arcTo(x + w, y + h, x, y + h, rad);
    g.arcTo(x, y + h, x, y, rad);
    g.arcTo(x, y, x + w, y, rad);
    g.closePath();
  }

  function loadImg(src) {
    return new Promise(function (res) {
      const im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { res(null); };
      im.src = src;
    });
  }

  function dayTotals(date) {
    let mins = 0;
    let outSum = 0;
    let habitN = 0;
    Store.list("tasks").forEach(function (x) { if (x.date === date) mins += taskMin(x); });
    Store.list("txns").forEach(function (x) {
      if (x.date === date && x.dir !== "income") outSum += Number(x.amount) || 0;
    });
    Store.list("habitChecks").forEach(function (c) { if (c.date === date) habitN++; });
    return { mins: mins, outSum: outSum, habitN: habitN };
  }

  /* 把一天的记录画成一张竖图：1080 宽、随条目数变高 */
  function buildDayCanvas(date, list, photos) {
    const W = 1080;
    const PAD = 68;
    const ROW = 98;
    const MAXROW = 26;
    const shown = list.slice(0, MAXROW);
    const today = U.todayStr();
    const stat = dayTotals(date);

    const headH = 470;
    const tailH = 140;
    const moreH = list.length > MAXROW ? 76 : 0;
    const bodyH = shown.length ? shown.length * ROW : 150;
    const H = headH + bodyH + moreH + tailH;

    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const g = cv.getContext("2d");
    g.textBaseline = "alphabetic";

    // 纸色底
    g.fillStyle = thx("--paper","#F6F2E9");
    g.fillRect(0, 0, W, H);

    // 顶栏
    g.fillStyle = thx("--muted","#8B8478");
    g.font = "500 24px " + FONT_SC;
    g.textAlign = "left";
    g.fillText("时光簿 · 今日一页", PAD, 92);

    g.fillStyle = thx("--ink","#2C2A26");
    g.font = "700 58px " + FONT_SC;
    g.fillText(U.cnDate(date), PAD, 176);

    g.fillStyle = thx("--muted","#8B8478");
    g.font = "400 27px " + FONT_SC;
    g.fillText(U.weekday(date) + (date === today ? " · 今天" : ""), PAD, 224);

    g.strokeStyle = thx("--line","#E4DDCD");
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(PAD, 262);
    g.lineTo(W - PAD, 262);
    g.stroke();

    // 四格汇总
    const cells = [
      { v: String(list.length), l: "条记录" },
      { v: fmt1(stat.mins / 60), l: "小时" },
      { v: money(stat.outSum), l: "支出（元）" },
      { v: String(stat.habitN), l: "次打卡" },
    ];
    const cw = (W - PAD * 2) / 4;
    cells.forEach(function (c, i) {
      const cx = PAD + cw * i;
      g.textAlign = "left";
      g.fillStyle = thx("--accent","#4E6E93");
      g.font = "700 46px " + FONT_SC;
      g.fillText(c.v, cx, 348);
      g.fillStyle = thx("--muted","#8B8478");
      g.font = "400 22px " + FONT_SC;
      g.fillText(c.l, cx, 384);
    });

    g.beginPath();
    g.moveTo(PAD, 420);
    g.lineTo(W - PAD, 420);
    g.stroke();

    // 时间流
    let y = headH;
    if (!shown.length) {
      g.fillStyle = thx("--muted","#8B8478");
      g.font = "400 26px " + FONT_SC;
      g.textAlign = "center";
      g.fillText("这一天还没有记录", W / 2, headH + 92);
      g.textAlign = "left";
    }
    shown.forEach(function (it) {
      const dot = dotHex(it.dot);

      g.textAlign = "right";
      g.fillStyle = thx("--muted","#8B8478");
      g.font = "400 23px " + FONT_SC;
      g.fillText(U.minToHM(it.at), PAD + 84, y + 34);

      g.fillStyle = dot;
      g.beginPath();
      g.arc(PAD + 116, y + 26, 6, 0, Math.PI * 2);
      g.fill();

      // 照片条目在右侧带缩略图，标签就放到缩略图左边
      const im = it.img ? photos[it.id] : null;
      const tagRight = im ? W - PAD - 84 : W - PAD;

      g.textAlign = "right";
      g.fillStyle = thx("--muted","#8B8478");
      g.font = "400 21px " + FONT_SC;
      g.fillText(it.tag, tagRight, y + 30);

      const textW = tagRight - (PAD + 146) - 24;
      g.textAlign = "left";
      g.fillStyle = thx("--ink","#2C2A26");
      g.font = "500 29px " + FONT_SC;
      g.fillText(fitText(g, plain(it.t), textW), PAD + 146, y + 32);

      const sub = plain(it.s);
      if (sub) {
        g.fillStyle = thx("--muted","#8B8478");
        g.font = "400 22px " + FONT_SC;
        g.fillText(fitText(g, sub, textW), PAD + 146, y + 66);
      }

      if (im) {
        const side = 60;
        const ix = W - PAD - side;
        const iy = y + 4;
        g.save();
        roundRect(g, ix, iy, side, side, 10);
        g.clip();
        // 居中裁切填满方框
        const scale = Math.max(side / im.width, side / im.height);
        const dw = im.width * scale;
        const dh = im.height * scale;
        g.drawImage(im, ix + (side - dw) / 2, iy + (side - dh) / 2, dw, dh);
        g.restore();
      }

      // 行间细分隔线
      g.strokeStyle = "rgba(228,221,205,.65)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(PAD + 146, y + ROW - 10);
      g.lineTo(W - PAD, y + ROW - 10);
      g.stroke();

      y += ROW;
    });

    let footTop = headH + bodyH;
    if (list.length > MAXROW) {
      g.fillStyle = thx("--muted","#8B8478");
      g.font = "400 24px " + FONT_SC;
      g.textAlign = "center";
      g.fillText("还有 " + (list.length - MAXROW) + " 条没有画出来", W / 2, footTop + 46);
      g.textAlign = "left";
      footTop += moreH;
    }

    // 页脚
    g.strokeStyle = thx("--line","#E4DDCD");
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(PAD, footTop + 34);
    g.lineTo(W - PAD, footTop + 34);
    g.stroke();

    g.fillStyle = thx("--muted","#8B8478");
    g.font = "400 23px " + FONT_SC;
    g.textAlign = "center";
    g.fillText("时光簿 · 记下每一天", W / 2, footTop + 92);
    g.textAlign = "left";

    return cv;
  }

  V.exportDayImage = function () {
    const date = V.state.dayDate || U.todayStr();
    const list = dayEntries(date);
    const photoItems = list.filter(function (x) { return x.img; }).slice(0, 8);
    const loaded = Promise.all(photoItems.map(function (x) { return loadImg(x.img); }));
    return loaded.then(function (ims) {
      const map = {};
      photoItems.forEach(function (x, i) { if (ims[i]) map[x.id] = ims[i]; });
      const cv = buildDayCanvas(date, list, map);
      const dataUrl = cv.toDataURL("image/png");
      const name = "时光簿-" + date + ".png";
      const info = { size: dataUrl.length, w: cv.width, h: cv.height, count: list.length, dataUrl: dataUrl };

      if (window.AndroidImage && typeof window.AndroidImage.saveImage === "function") {
        const err = window.AndroidImage.saveImage(dataUrl, name);
        if (err) throw new Error(err);
        info.where = "gallery";
        return info;
      }
      // 桌面与浏览器环境没有相册桥，退回浏览器下载
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      info.where = "download";
      return info;
    });
  };

  /* 左右滑动切换本子：由 app.js 的手势回调调用 */
  V.recSwipe = function (dir) {
    if (V.state.view !== "record") return false;
    const cur = TABS.findIndex(function (t) { return t.v === (V.state.recTab || "home"); });
    if (cur < 0) return false;
    const next = cur + dir;
    if (next < 0 || next >= TABS.length) return false;
    V.state.recTab = TABS[next].v;
    // 手势直渲，跳过 30ms 防抖，减少松手到画面变化的延迟
    if (typeof App.renderNow === "function") App.renderNow();
    else App.render();
    centerTab();
    return true;
  };

  /* ---------------- 主视图 ---------------- */
  V.record = function () {
    const tab = V.state.recTab || "home";
    let html = '<div class="rec-wrap">';
    html += '<div class="rec-tabs-wrap"><span class="rec-edge rec-edge-l" data-act="rec-edge" data-dir="-1" role="button" aria-label="向前翻标签">‹</span><div class="rec-tabs">';
    let lastG = "";
    TABS.forEach(function (t) {
      if (lastG && t.g && t.g !== lastG) html += '<i class="rec-sep"></i>';
      lastG = t.g || "";
      html += '<button class="rec-tab' + (t.v === tab ? " on" : "") + '" data-act="rec-tab" data-v="' + t.v + '">' + t.t + "</button>";
    });
    html += '</div><span class="rec-edge rec-edge-r" data-act="rec-edge" data-dir="1" role="button" aria-label="向后翻标签">›</span></div>';
    if (tab === "home") html += homeView();
    else if (tab === "diary") html += diaryView();
    else if (tab === "todo") html += legacyTab("lists");
    else if (tab === "ledger") html += ledgerView();
    else if (tab === "anniv") html += legacyTab("anniv");
    else if (tab === "courses") html += legacyTab("courses");
    else if (tab === "photo") html += photoView();
    else if (tab === "sticky") html += stickyView();
    else if (tab === "habit") html += habitView();
    else if (tab === "search") html += searchView();
    /* 旧入口兜底：今日/体重/睡眠 已并入别的页，指到各自的落点 */
    else if (tab === "day") html += homeView();
    else if (tab === "weight") html += habitView();
    else if (tab === "sleep") html += habitView();
    else html += homeView();
    html += "</div>";
    return html;
  };

  /* 把 views.js 里的老视图（记事 / 日程 / 清单 / 人情 / 投资 / 纪念日 / 课表）嵌进手账标签 */
  function legacyTab(name) {
    try {
      if (name === "gifts" || name === "invests") {
        if (typeof V.ledgerPanel === "function") return V.ledgerPanel(name);
        V.state.ledgerTab = name;
        return V.ledger ? V.ledger() : "";
      }
      const fn = V[name];
      if (typeof fn !== "function") return '<div class="empty">这个本子暂时打不开</div>';
      return fn();
    } catch (e) {
      return '<div class="empty">这个本子加载出错：' + U.esc(String(e && e.message || e)) + "</div>";
    }
  }

  /* ---------------- 表单 ---------------- */
  function stickyForm(item) {
    const isNew = !item;
    const s = item || { text: "", color: "white" };
    let colorHtml = '<div class="stk-pick" id="stk-pick">';
    STICKY_COLORS.forEach(function (c) {
      colorHtml += '<button class="stk-swatch ' + c.v + ((s.color === c.v || (s.color === 'gold' && c.v === 'amber')) ? " on" : "") + '" data-color="' + c.v + '" title="' + c.t + '"></button>';
    });
    colorHtml += "</div>";
    form({
      title: isNew ? "贴一张便签" : "编辑便签",
      onAgain: isNew ? function () { stickyForm(null); } : null,
      againText: "再贴一张",
      body: U.segForm("f-seg", [
        {
          k: "txt", t: "内容", on: true,
          body: UI.field("内容", '<textarea id="f-text" style="min-height:120px" placeholder="随手记一句">' + U.esc(s.text) + "</textarea>"),
        },
        { k: "clr", t: "颜色", body: UI.field("颜色", colorHtml) },
      ]),
      onMount: function (box) {
        const pick = U.$("#stk-pick", box);
        pick.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            pick.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
          };
        });
      },
      onSave: function (box) {
        const text = U.$("#f-text", box).value.trim();
        if (!text) { UI.toast("便签内容不能为空", "err"); return false; }
        let color = "white";
        U.$("#stk-pick", box).querySelectorAll("button").forEach(function (x) {
          if (x.classList.contains("on")) color = x.getAttribute("data-color");
        });
        const data = { text: text, color: color };
        if (isNew) Store.add("stickies", data);
        else Store.update("stickies", item.id, data);
        UI.toast(isNew ? "已贴上" : "已更新", "ok");
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("stickies", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  function habitForm(editId) {
    /* 传入 id 就是编辑：把这条习惯的现值预填进表单，保存时改而不是新建 */
    const h = editId ? Store.find("habits", editId) : null;
    /* 新建时的默认类别、默认周期在设置页里可选，没设过就沿用健康/每天 */
    const defCat = Store.settings.hbDefCat || "health";
    const defCyc = Store.settings.hbDefCyc || "day";
    const curColor = (h && h.color) || "blue";
    const known = HABIT_CATS.map(function (c) { return c.k; });
    let curCat = (h && h.cat) || defCat;
    let curCatName = (h && h.catName) || "";
    if (known.indexOf(curCat) < 0) { curCat = "custom"; curCatName = curCatName || (h ? habitCatLabel(h) : ""); }
    let curCyc = (h && h.cycle) || defCyc;
    let curCycName = (h && h.cycleName) || "";
    if (curCyc === "times") { curCyc = "custom"; curCycName = curCycName || "按次"; }
    const curMode = h ? habitModeOf(h) : "check";
    const curTarget = h ? habitTargetOf(h) : 1;
    const curUnit = (h && h.targetUnit) || "次";
    const curMax = h ? habitTargetMax(h) : 0;
    const curShow = (h && h.show) || [];
    const curName = (h && h.name) || "";

    let colorHtml = '<div class="stk-pick" id="hb-pick">';
    HABIT_COLORS.forEach(function (c) {
      colorHtml += '<button class="stk-swatch solid ' + c.v + (c.v === curColor ? " on" : "") + '" data-color="' + c.v + '" title="' + c.t + '"></button>';
    });
    colorHtml += "</div>";

    /* 打卡类别：健康 / 学习 … 末尾可自定义 */
    let catInner = '<div class="cat-pick" id="hb-cat">';
    HABIT_CATS.forEach(function (c) {
      catInner += '<button type="button" class="cat-chip' + (c.k === curCat ? " on" : "") + '" data-cat="' + c.k + '">' + c.t + "</button>";
    });
    catInner += '<button type="button" class="cat-chip' + (curCat === "custom" ? " on" : "") + '" data-cat="custom">自定义</button>';
    catInner += "</div>";
    catInner += '<input type="text" id="f-catname" class="cat-input" placeholder="自定义类别，例如：理财" value="' + U.esc(curCat === "custom" ? curCatName : "") + '"' + (curCat === "custom" ? "" : ' style="display:none"') + ">";
    catInner += '<input type="hidden" id="f-cat" value="' + U.esc(curCat) + '">';

    /* 打卡周期：年 / 月 / 日 / 自定义 */
    let cycInner = '<div class="cat-pick" id="hb-cyc">';
    HABIT_CYCLES.forEach(function (c) {
      cycInner += '<button type="button" class="cat-chip' + (c.k === curCyc ? " on" : "") + '" data-cyc="' + c.k + '">' + c.t + "</button>";
    });
    cycInner += '<button type="button" class="cat-chip' + (curCyc === "custom" ? " on" : "") + '" data-cyc="custom">自定义</button>';
    cycInner += "</div>";
    cycInner += '<input type="text" id="f-cycname" class="cat-input" placeholder="自定义周期，例如：每 3 天" value="' + U.esc(curCyc === "custom" ? curCycName : "") + '"' + (curCyc === "custom" ? "" : ' style="display:none"') + ">";
    cycInner += '<input type="hidden" id="f-cyc" value="' + U.esc(curCyc) + '">';

    /* 目标：记录方式 + 一个频率周期内想完成的量，数字 + 单位；记数值时可再填上限 */
    let tgtInner = '<div class="cat-pick" id="hb-mode">' +
      '<button type="button" class="cat-chip' + (curMode === "check" ? " on" : "") + '" data-mode="check">打卡</button>' +
      '<button type="button" class="cat-chip' + (curMode === "value" ? " on" : "") + '" data-mode="value">记数值</button>' +
      "</div>" +
      '<input type="hidden" id="f-mode" value="' + U.esc(curMode) + '">';
    tgtInner += '<div class="goal-row" style="margin-top:8px">' +
      '<input type="number" id="f-target" min="0" step="0.1" value="' + U.esc(habitNumText(curTarget || 1)) + '" inputmode="decimal" aria-label="目标数量">' +
      '<input type="text" id="f-unit" value="' + U.esc(curUnit) + '" placeholder="单位：次 / 杯 / kg / 小时" aria-label="目标单位">' +
      "</div>";
    tgtInner += '<div class="goal-row" id="goal-max-row" style="margin-top:8px;display:' + (curMode === "value" ? "flex" : "none") + '">' +
      '<input type="number" id="f-tmax" min="0" step="0.1" inputmode="decimal" placeholder="上限" aria-label="目标上限" value="' + (curMax ? U.esc(habitNumText(curMax)) : "") + '">' +
      '<span class="small muted">填了上限就按区间判定，例如 60–65</span>' +
      "</div>";
    tgtInner += '<div class="small muted" style="margin-top:6px">打卡＝勾一下；记数值＝点方块填数字，例如体重 62.4、睡眠 7.5 小时</div>';

    /* 频率已按需求去掉：新打卡的目标统一按「每天」算 */

    /* 展示在：这条打卡还要在哪些地方露面，可多选 */
    let posInner = '<div class="cat-pick" id="hb-pos">';
    HABIT_POS.forEach(function (p) {
      posInner += '<button type="button" class="cat-chip' + (curShow.indexOf(p.k) >= 0 ? " on" : "") + '" data-pos="' + p.k + '">' + p.t + "</button>";
    });
    posInner += "</div>";
    posInner += '<div class="small muted" style="margin-top:6px">打卡页始终显示；其余位置可多选</div>';

    /* 五个栏目横排成一行标签：类别 / 目标 / 周期 / 展示 / 颜色，点哪个展开哪块 */
    const segRow = '<div class="seg-row" id="hb-seg">' +
      '<button type="button" class="seg-btn on" data-tab="cat">类别</button>' +
      '<button type="button" class="seg-btn" data-tab="tgt">目标</button>' +
      '<button type="button" class="seg-btn" data-tab="cyc">周期</button>' +
      '<button type="button" class="seg-btn" data-tab="pos">展示</button>' +
      '<button type="button" class="seg-btn" data-tab="clr">颜色</button>' +
      "</div>";
    const segPanels =
      '<div class="seg-panel on" data-panel="cat">' + catInner + "</div>" +
      '<div class="seg-panel" data-panel="tgt">' + tgtInner + "</div>" +
      '<div class="seg-panel" data-panel="cyc">' + cycInner + "</div>" +
      '<div class="seg-panel" data-panel="pos">' + posInner + "</div>" +
      '<div class="seg-panel" data-panel="clr">' + colorHtml + "</div>";

    form({
      title: h ? "编辑打卡" : "新建打卡",
      noFocus: true,
      body:
        UI.field("打卡名称", '<input type="text" id="f-name" placeholder="例如：每天喝 8 杯水" value="' + U.esc(curName) + '">') +
        segRow + segPanels,
      onMount: function (box) {
        /* 分段标签的点击由 U.segBind 统一处理，这里不再重复绑 */
        const pick = U.$("#hb-pick", box);
        pick.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            pick.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
          };
        });
        const catBox = U.$("#hb-cat", box);
        const hid = U.$("#f-cat", box);
        const cname = U.$("#f-catname", box);
        catBox.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            catBox.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
            const k = b.getAttribute("data-cat");
            hid.value = k;
            if (k === "custom") {
              cname.style.display = "";
              setTimeout(function () { cname.focus(); }, 30);
            } else {
              cname.style.display = "none";
            }
          };
        });
        const cycBox = U.$("#hb-cyc", box);
        const chid = U.$("#f-cyc", box);
        const cval = U.$("#f-cycname", box);
        cycBox.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            cycBox.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
            const k = b.getAttribute("data-cyc");
            chid.value = k;
            if (k === "custom") {
              cval.style.display = "";
              setTimeout(function () { cval.focus(); }, 30);
            } else {
              cval.style.display = "none";
            }
          };
        });
        const posBox = U.$("#hb-pos", box);
        posBox.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            b.classList.toggle("on");
          };
        });
        /* 记录方式：打卡 / 记数值；记数值才显示上限 */
        const modeBox = U.$("#hb-mode", box);
        const mhid = U.$("#f-mode", box);
        const maxRow = U.$("#goal-max-row", box);
        modeBox.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            modeBox.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
            mhid.value = b.getAttribute("data-mode");
            if (maxRow) maxRow.style.display = mhid.value === "value" ? "flex" : "none";
          };
        });
      },
      onSave: function (box) {
        const name = U.$("#f-name", box).value.trim();
        if (!name) { UI.toast("给习惯起个名字", "err"); return false; }
        let color = "blue";
        U.$("#hb-pick", box).querySelectorAll("button").forEach(function (x) {
          if (x.classList.contains("on")) color = x.getAttribute("data-color");
        });
        const cat = U.$("#f-cat", box).value || "health";
        const catName = U.$("#f-catname", box).value.trim();
        if (cat === "custom" && !catName) { UI.toast("给自定义类别起个名字", "err"); return false; }
        const cycle = U.$("#f-cyc", box).value || "day";
        const cycleName = U.$("#f-cycname", box).value.trim();
        if (cycle === "custom" && !cycleName) { UI.toast("写清自定义周期", "err"); return false; }
        const targetRaw = Number(U.$("#f-target", box).value);
        if (!isFinite(targetRaw) || targetRaw <= 0) { UI.toast("目标要填大于 0 的数", "err"); return false; }
        const target = Math.min(99999, Math.round(targetRaw * 100) / 100);
        const mode = U.$("#f-mode", box).value || "check";
        const maxRaw = Number((U.$("#f-tmax", box) || {}).value);
        let targetMax = 0;
        if (mode === "value" && isFinite(maxRaw) && maxRaw > 0) {
          targetMax = Math.round(maxRaw * 100) / 100;
          if (targetMax <= target) { UI.toast("上限要大于下限", "err"); return false; }
        }
        const unit = U.$("#f-unit", box).value.trim() || "次";
        const show = [];
        U.$("#hb-pos", box).querySelectorAll("button").forEach(function (x) {
          if (x.classList.contains("on")) show.push(x.getAttribute("data-pos"));
        });
        const patch = {
          name: name,
          color: color,
          cat: cat,
          catName: cat === "custom" ? catName : "",
          cycle: cycle,
          cycleName: cycle === "custom" ? cycleName : "",
          mode: mode,
          target: target,
          targetMax: targetMax,
          targetUnit: unit,
          show: show,
        };
        if (h) {
          Store.update("habits", h.id, patch);
          UI.toast("已保存", "ok");
        } else {
          Store.add("habits", patch);
          UI.toast("已添加", "ok");
        }
      },
    });
  }

  /* 记数值型的打卡：点方块弹这个表单，填一个数字存进同一条 habitCheck */
  function habitCheckForm(habitId, date) {
    const h = Store.find("habits", habitId);
    if (!h) return;
    const exist = Store.list("habitChecks").find(function (c) {
      return c.habitId === habitId && c.date === date;
    });
    const cur = habitCheckVal(exist);
    const unit = habitTargetUnit(h);
    const t = habitTargetOf(h);
    const mx = habitTargetMax(h);
    const hint = t
      ? "目标 " + (mx ? habitNumText(t) + "–" + habitNumText(mx) : "≥" + habitNumText(t)) + " " + unit
      : "这条还没设目标，填了数只做记录";
    form({
      title: h.name,
      noFocus: true,
      delText: "删除这条打卡记录？",
      body:
        UI.field("日期", '<input type="date" id="f-hdate" value="' + U.esc(date) + '">') +
        UI.field("数值（" + U.esc(unit) + "）",
          '<input type="number" step="0.1" id="f-hval" inputmode="decimal" placeholder="' +
          U.esc(t ? habitNumText(t) : "填一个数") + '" value="' + (cur == null ? "" : habitNumText(cur)) + '">') +
        '<div class="small muted" style="margin-top:6px">' + U.esc(hint) + "</div>",
      onSave: function (box) {
        const d = U.$("#f-hdate", box).value;
        const raw = U.$("#f-hval", box).value;
        const v = Number(raw);
        if (!d) { UI.toast("请选择日期", "err"); return false; }
        if (raw === "" || !isFinite(v)) { UI.toast("填一个数值", "err"); return false; }
        const val = Math.round(v * 100) / 100;
        const hit = Store.list("habitChecks").find(function (c) { return c.habitId === habitId && c.date === d; });
        if (hit) Store.update("habitChecks", hit.id, { value: val });
        else Store.add("habitChecks", { habitId: habitId, date: d, value: val });
        UI.toast(habitGoalOk(h, val) ? "已记录 · 达标" : "已记录", "ok");
      },
      onDelete: exist ? function (close) {
        Store.remove("habitChecks", exist.id);
        close();
        UI.toast("已清除这条记录");
      } : null,
    });
  }

  /* ---------------- 动作分发 ---------------- */
  /* 写日记的正文工具条：按钮只在文字外面套记号（**粗**、*斜*、~~删~~、==高亮==），
     存下来的还是纯文本，老日记照原样能看，列表预览里则能显出粗细和高亮 */
  function diaryTools() {
    const B = [
      ["b", "B", "粗体", "B"],
      ["i", "I", "斜体", "I"],
      ["s", "S", "删除线", "S"],
      ["hl", "高亮", "高亮", ""],
      ["h", "小标题", "给小标题加 # ", ""],
      ["ul", "• 列表", "无序列表", ""],
      ["ol", "1. 编号", "有序列表", ""],
      ["quote", "引用", "引用一段话", ""],
      ["hr", "分隔线", "插一条分隔线", ""],
      ["time", "时间", "插入此刻的时刻", ""],
      ["undo", "撤销", "退回上一步", ""],
      ["clear", "清空", "清空正文", ""],
    ];
    let html = '<div class="dy-tools" id="dy-tools">';
    B.forEach(function (x) {
      html += '<button type="button" class="dy-tool t-' + x[0] + '" data-md="' + x[0] + '" aria-label="' + x[2] + '">' +
        x[1] + "</button>";
    });
    html += "</div>";
    return html;
  }

  function wireDiaryTools(box) {
    const ta = U.$("#f-text", box);
    if (!ta) return;
    const cnt = U.$("#f-count", box);
    const hist = [];
    function count() { if (cnt) cnt.textContent = textLen(ta.value); }
    function snap() {
      hist.push({ v: ta.value, s: ta.selectionStart, e: ta.selectionEnd });
      if (hist.length > 40) hist.shift();
    }
    function after(s, e) {
      ta.focus();
      if (typeof s === "number") ta.setSelectionRange(s, typeof e === "number" ? e : s);
      count();
    }
    function surround(a, z) {
      const v = ta.value;
      const s = ta.selectionStart;
      const e = ta.selectionEnd;
      const sel = v.slice(s, e) || "文字";
      snap();
      ta.value = v.slice(0, s) + a + sel + z + v.slice(e);
      after(s + a.length, s + a.length + sel.length);
    }
    function linePrefix(p) {
      const v = ta.value;
      const s = ta.selectionStart;
      const e = ta.selectionEnd;
      const ls = v.lastIndexOf("\n", s - 1) + 1;
      let le = v.indexOf("\n", e < 0 ? s : e);
      if (le < 0) le = v.length;
      snap();
      const seg = v.slice(ls, le).split("\n").map(function (ln) {
        return ln.indexOf(p) === 0 ? ln : p + ln;
      }).join("\n");
      ta.value = v.slice(0, ls) + seg + v.slice(le);
      after(ls, ls + seg.length);
    }
    function insert(txt) {
      const v = ta.value;
      const s = ta.selectionStart;
      snap();
      ta.value = v.slice(0, s) + txt + v.slice(ta.selectionEnd);
      after(s + txt.length);
    }
    U.$$(".dy-tool", box).forEach(function (b) {
      b.onclick = function () {
        const k = b.getAttribute("data-md");
        if (k === "b") surround("**", "**");
        else if (k === "i") surround("*", "*");
        else if (k === "s") surround("~~", "~~");
        else if (k === "hl") surround("==", "==");
        else if (k === "h") linePrefix("# ");
        else if (k === "ul") linePrefix("- ");
        else if (k === "ol") linePrefix("1. ");
        else if (k === "quote") linePrefix("> ");
        else if (k === "hr") insert("\n---\n");
        else if (k === "time") {
          const n = new Date();
          insert(U.pad(n.getHours()) + ":" + U.pad(n.getMinutes()) + " ");
        } else if (k === "undo") {
          const h = hist.pop();
          if (!h) { UI.toast("没有可退回了", "err"); return; }
          ta.value = h.v;
          after(h.s, h.e);
        } else if (k === "clear") {
          if (!ta.value) return;
          snap();
          ta.value = "";
          after(0);
        }
      };
    });
    ta.addEventListener("input", count);
    ta.addEventListener("keydown", function (ev) {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      const k = String(ev.key || "").toLowerCase();
      if (k === "b") { ev.preventDefault(); surround("**", "**"); }
      else if (k === "i") { ev.preventDefault(); surround("*", "*"); }
    });
    count();
  }

  function diaryForm(item, presetDate) {
    const isNew = !item;
    const d = item || { date: presetDate || U.todayStr(), title: "", text: "", mood: "good", weather: "" };
    const weatherOpts = ["<option value=\"\">天气（可不填）</option>"].concat(
      WEATHERS.map(function (w) {
        return '<option value="' + w + '"' + (d.weather === w ? " selected" : "") + ">" + w + "</option>";
      })
    ).join("");
    form({
      title: isNew ? "写日记" : "编辑日记",
      wide: true,
      body:
        '<div class="form-grid">' +
        UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(d.date) + '">') +
        UI.field("天气", '<select id="f-weather">' + weatherOpts + "</select>") +
        "</div>" +
        UI.field("心情", '<div class="dy-moods" id="f-mood">' + MOODS.map(function (m) {
          return '<button type="button" class="dy-mood-btn' + (d.mood === m.v ? " on" : "") + '" data-mood="' + m.v + '">' +
            "<i>" + m.e + "</i><span>" + m.t + "</span></button>";
        }).join("") + "</div>") +
        UI.field("标题", '<input type="text" id="f-title" placeholder="可空，一句话记事就不用填" value="' + U.esc(d.title || "") + '">') +
        UI.field("正文", diaryTools() +
          '<textarea id="f-text" rows="9" placeholder="可以写一整篇，也可以只记一句话">' + U.esc(d.text || "") + "</textarea>" +
          '<div class="dy-count"><span id="f-count">' + textLen(d.text || "") + "</span> 字 · 选中文字点上面按钮就套上记号，" +
          "行首用「引用 / 列表 / 编号」会整段首字加符号</div>"),
      onMount: function (box) {
        U.$$(".dy-mood-btn", box).forEach(function (b) {
          b.onclick = function () {
            U.$$(".dy-mood-btn", box).forEach(function (x) { x.classList.remove("on"); });
            b.classList.add("on");
          };
        });
        wireDiaryTools(box);
      },
      onSave: function (box) {
        const date = U.$("#f-date", box).value || U.todayStr();
        const text = U.$("#f-text", box).value.trim();
        const title = U.$("#f-title", box).value.trim();
        if (!text && !title) { UI.toast("写点内容再保存", "err"); return false; }
        const on = U.$(".dy-mood-btn.on", box);
        const data = {
          date: date,
          title: title,
          text: text,
          mood: on ? on.getAttribute("data-mood") : "good",
          weather: U.$("#f-weather", box).value,
        };
        if (isNew) Store.add("diaries", data);
        else Store.update("diaries", item.id, data);
        UI.toast(isNew ? "已写下" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("diaries", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  function photoForm(item) {
    const isNew = !item;
    const p = item || { date: U.todayStr(), note: "", img: "", score: 0 };
    let picked = p.img || "";
    let starHtml = '<div class="rt-pick" id="rt-pick">';
    for (let i = 1; i <= 10; i++) {
      starHtml += '<button type="button" class="rt-star' + (i <= (p.score || 0) ? " on" : "") + '" data-score="' + i + '">★</button>';
    }
    starHtml += "</div>";
    form({
      title: isNew ? "加一张照片" : "照片",
      onAgain: isNew ? function () { photoForm(null); } : null,
      againText: "再加一张",
      wide: true,
      body:
        '<div class="ph-pick' + (picked ? "" : " empty") + '" id="ph-pick">' +
        (picked ? '<img src="' + picked + '" alt="">' : "<span>点这里选一张图片</span>") +
        "</div>" +
        '<input type="file" id="ph-file" accept="image/*" hidden>' +
        UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(p.date) + '">') +
        UI.field("备注", '<input type="text" id="f-note" placeholder="这一张在说什么" value="' + U.esc(p.note || "") + '">') +
        UI.field("打分（10 星）", starHtml) +
        '<div class="rec-tip">图片会先压到最长边 720 像素再存进本地，一张大约 60–120 KB。评分可以留空。</div>',
      onMount: function (box) {
        const pick = U.$("#ph-pick", box);
        const file = U.$("#ph-file", box);
        pick.onclick = function () { file.click(); };
        file.onchange = function () {
          const f = file.files && file.files[0];
          if (!f) return;
          pick.classList.remove("empty");
          pick.textContent = "处理中…";
          compressImage(f, 720, 0.72).then(function (dataUrl) {
            picked = dataUrl;
            pick.innerHTML = '<img src="' + dataUrl + '" alt="">';
            UI.toast("已选好，记得保存", "ok");
          }).catch(function () {
            pick.classList.add("empty");
            pick.textContent = "这张图读不出来，换一张";
            UI.toast("这张图读不出来", "err");
          });
        };
        /* 10 星：再点同一颗星可清零 */
        const starPick = U.$("#rt-pick", box);
        starPick.querySelectorAll("button").forEach(function (b) {
          b.onclick = function () {
            const v = Number(b.getAttribute("data-score"));
            const cur = Number(starPick.getAttribute("data-score") || 0);
            const next = cur === v ? 0 : v;
            starPick.setAttribute("data-score", String(next));
            starPick.querySelectorAll("button").forEach(function (x, i) {
              x.classList.toggle("on", i < next);
            });
          };
        });
        starPick.setAttribute("data-score", String(Number(p.score || 0)));
      },
      onSave: function (box) {
        if (!picked) { UI.toast("先选一张图片", "err"); return false; }
        const used = photoSize(Store.list("photos"));
        const own = isNew ? 0 : String(item.img || "").length;
        if (used - own + picked.length > 3500000) {
          UI.toast("照片占用快满了，先删掉几张再存", "err");
          return false;
        }
        const data = {
          date: U.$("#f-date", box).value || U.todayStr(),
          note: U.$("#f-note", box).value.trim(),
          img: picked,
          score: Number(U.$("#rt-pick", box).getAttribute("data-score") || 0),
        };
        if (isNew) Store.add("photos", data);
        else Store.update("photos", item.id, data);
        UI.toast(isNew ? "已添加" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("photos", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  R.handle = function (act, el, id) {
    switch (act) {
      case "rec-tab":
      case "go-tab": {
        const v = el.getAttribute("data-v");
        V.state.recTab = v;
            App.render();
        centerTab(true);
        return true;
      }
      /* 标签条两端箭头：按可视宽度翻一屏 */
      case "rec-edge": {
        const wrap = document.querySelector(".rec-tabs");
        if (!wrap) return true;
        const dir = Number(el.getAttribute("data-dir") || 1);
        const step = Math.max(120, Math.round(wrap.clientWidth * 0.62));
        if (typeof wrap.scrollBy === "function") {
          wrap.scrollBy({ left: dir * step, behavior: "smooth" });
        } else {
          wrap.scrollLeft += dir * step;
        }
        setTimeout(syncTabEdge, 320);
        return true;
      }
      /* 记账内的二级子页：流水 / 看板 / 预算 / 账户 / 人情 / 投资 */
      case "lg-tab":
        V.state.lgTab = el.getAttribute("data-v");
        App.render();
        centerTab();
        return true;
      case "goto-view":
        V.state.view = el.getAttribute("data-v");
        App.render();
        return true;
      /* 今日一页：按天前后翻 */
      case "day-prev":
        V.state.dayDate = U.addDays(V.state.dayDate || U.todayStr(), -1);
        App.render();
        return true;
      case "day-next":
        V.state.dayDate = U.addDays(V.state.dayDate || U.todayStr(), 1);
        App.render();
        return true;
      case "day-today":
        V.state.dayDate = U.todayStr();
        App.render();
        return true;
      /* 记录日历：翻月 / 点某天进今日一页 */
      case "ov-cal-prev":
      case "ov-cal-next": {
        const cur = V.state.ovMonth || U.todayStr().slice(0, 7);
        const yy = Number(cur.slice(0, 4));
        const mm = Number(cur.slice(5, 7)) + (act === "ov-cal-next" ? 1 : -1);
        const d = new Date(yy, mm - 1, 1);
        V.state.ovMonth = d.getFullYear() + "-" + U.pad(d.getMonth() + 1);
        App.render();
        return true;
      }
      case "ov-cal-today":
        V.state.ovMonth = "";
        App.render();
        return true;
      /* 记录日历：点某天，总览里的「今日」块切到那天（不再跳页） */
      case "ov-cal-day":
        V.state.dayDate = el.getAttribute("data-date");
        V.state.recTab = "home";
            App.render();
        setTimeout(function () {
          const box = U.$(".ov-day");
          if (box && box.scrollIntoView) box.scrollIntoView({ block: "start", behavior: "smooth" });
        }, 60);
        return true;
      case "sr-clear":
        V.state.recQ = "";
        App.render();
        setTimeout(function () { const i = U.$("#srInput"); if (i) i.focus(); }, 120);
        return true;
      case "goto-search":
        V.state.recTab = "search";
            App.render();
        centerTab();
        return true;
      case "day-export":
        V.exportDayImage()
          .then(function (r) {
            const tip = r.where === "gallery"
              ? "已存到相册 Pictures/时光簿（" + r.count + " 条记录）"
              : "图片已下载（" + r.w + "×" + r.h + "）";
            UI.toast(tip, "ok", 3200);
          })
          .catch(function (e) {
            UI.toast(e.message || "导出失败", "err", 3600);
          });
        return true;
      case "day-add-diary": {
        const d = V.state.dayDate || U.todayStr();
        const exist = Store.list("diaries").find(function (x) { return x.date === d; });
        diaryForm(exist || null, d);
        return true;
      }
      case "day-add-block":
        V.openTaskForm(null, null, "", V.state.dayDate || U.todayStr());
        return true;
      case "day-add-txn":
        V.openTxnForm(null, V.state.dayDate || U.todayStr());
        return true;
      /* 三个汇总本子里直接新建 / 编辑，复用主模块的表单 */
      case "rc-new-task":
        V.openTaskForm(null, null, "");
        return true;
      case "rc-edit-task":
        V.openTaskForm(Store.find("tasks", id));
        return true;
      case "rc-new-txn":
        V.openTxnForm(null);
        return true;
      case "rc-edit-txn":
        V.openTxnForm(Store.find("txns", id));
        return true;
      case "todo-check": {
        const trow = el.closest ? el.closest(".td-row") : null;
        if (trow && trow.classList) {
          /* 连点同一行只认第一次 */
          if (trow.classList.contains("td-finishing")) return true;
          const ck = trow.querySelector(".td-check");
          if (ck) ck.classList.add("on");
          /* 先让这一行走完「打勾 → 划线 → 淡一点」，再把已完成落库重绘 */
          trow.classList.add("td-finishing");
          setTimeout(function () {
            Store.update("tasks", id, { done: true, status: "done", doneAt: Date.now() });
            UI.toast("完成一条");
            App.render();
          }, 250);
          return true;
        }
        Store.update("tasks", id, { done: true, status: "done", doneAt: Date.now() });
        UI.toast("完成一条");
        App.render();
        return true;
      }
      case "todo-undo": {
        if (el.classList && el.classList.contains("td-unchecking")) return true;
        if (el.classList) el.classList.add("td-unchecking");
        setTimeout(function () {
          Store.update("tasks", id, { done: false, status: "todo", doneAt: 0 });
          UI.toast("已撤销");
          App.render();
        }, 160);
        return true;
      }
      case "new-diary": {
        const today = U.todayStr();
        const exist = Store.list("diaries").find(function (x) { return x.date === today; });
        diaryForm(exist || null);
        return true;
      }
      case "edit-diary":
        diaryForm(Store.find("diaries", id));
        return true;
      case "new-photo":
        photoForm(null);
        return true;
      case "view-photo":
        photoForm(Store.find("photos", id));
        return true;
      case "new-sticky":
        stickyForm(null);
        return true;
      case "edit-sticky":
        stickyForm(Store.find("stickies", id));
        return true;
      case "new-habit":
        habitForm();
        return true;
      case "edit-habit":
        habitForm(id);
        return true;
      case "sort-habits":
        V.state.hbSort = !V.state.hbSort;
        hbRerenderKeepScroll();
        return true;
      case "move-habit": {
        const before = hbItemsTop();
        moveHabit(id, el.getAttribute("data-dir"));
        hbRerenderKeepScroll();
        /* 重画有 30ms 防抖，等它落地再量新位置，否则量到的是旧 DOM */
        setTimeout(function () { hbPlayFlip(before); }, 70);
        return true;
      }
      case "del-habit":
        confirmDelete("删除这个习惯？它的打卡记录也会一起移除。", function () {
          Store.list("habitChecks").forEach(function (c) {
            if (c.habitId === id) Store.remove("habitChecks", c.id);
          });
          Store.remove("habits", id);
        });
        return true;
      case "go-habit":
        V.state.view = "record";
        V.state.recTab = "habit";
        App.render();
        centerTab();
        return true;
      case "edit-check":
        habitCheckForm(id, el.getAttribute("data-date"));
        return true;
      case "toggle-check": {
        const date = el.getAttribute("data-date");
        const hb = Store.find("habits", id);
        /* 记数值型不能勾起来了事，点方块改成填数 */
        if (hb && habitModeOf(hb) === "value") { habitCheckForm(id, date); return true; }
        const exist = Store.list("habitChecks").find(function (c) {
          return c.habitId === id && c.date === date;
        });
        if (exist) Store.remove("habitChecks", exist.id);
        else Store.add("habitChecks", { habitId: id, date: date });
        markHabitPop(id, date);
        markHabitFlash(id, !exist);
        return true;
      }
      default:
        return false;
    }
  };

  window.R = R;
})();

