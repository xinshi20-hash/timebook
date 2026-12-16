/* util.js —— 基础工具 */
(function () {
  const U = {};
  let audioCtx = null;

  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  /* ===== 全站统一 20 色板 =====
     色相从 22° 逆时针排到 27°，相邻两色至少差 13°，
     所有实心色亮度都是 0.145，所以放一起看重量一致、只有色相差。
     课程 / 清单 / 纪念日 / 账户 / 预算 / 打卡 / 便签 共用这一份。
     k 是 CSS 变量后缀（cat-accent 在课程里叫 accent，取色时做一次映射） */
  /* 20 色：黑、白、红、金入表，去掉芥黄/橄榄/酒莓三个近色，其余按色相渐变排列 */
  U.PALETTE = [
    { k: "black", t: "黑" },
    { k: "red", t: "正红" },
    { k: "brown", t: "棕" },
    { k: "cat-accent", t: "陶土" },
    { k: "gold", t: "金" },
    { k: "amber", t: "琥珀" },
    { k: "lime", t: "柠檬绿" },
    { k: "matcha", t: "抹茶" },
    { k: "green", t: "绿" },
    { k: "teal", t: "水鸭绿" },
    { k: "lagoon", t: "湖水" },
    { k: "cyan", t: "青" },
    { k: "slate", t: "灰蓝" },
    { k: "blue", t: "宝蓝" },
    { k: "indigo", t: "靛蓝" },
    { k: "iris", t: "紫罗兰" },
    { k: "purple", t: "紫" },
    { k: "magenta", t: "品红" },
    { k: "rose", t: "玫粉" },
    { k: "white", t: "白" },
  ];

  /* 把历史键名收敛到色板里的键：gold→amber，accent→cat-accent */
  U.colorKey = function (k) {
    if (!k) return "cat-accent";
    if (k === "accent") return "cat-accent";
    /* 已从色板移除的旧键，映射到最接近的现存色，旧数据不会变透明 */
    if (k === "mustard") return "amber";
    if (k === "olive") return "lime";
    if (k === "berry") return "magenta";
    if (k === "paper") return "white";
    return k;
  };

  /* 生成一块色块选择器（20 格），hiddenId 是真正存值的那只隐藏 input */
  U.colorPicker = function (hiddenId, cur) {
    const c = U.colorKey(cur) || "cat-accent";
    let h = '<div class="crs-pick" data-hid="' + hiddenId + '">';
    U.PALETTE.forEach(function (p) {
      h += '<button type="button" class="crs-sw' + (p.k === c ? " on" : "") +
        '" data-c="' + p.k + '" title="' + p.t + '" aria-label="' + p.t + '"></button>';
    });
    h += "</div>";
    return h + '<input type="hidden" id="' + hiddenId + '" value="' + c + '">';
  };

  /* 给弹窗里所有色块选择器绑点击（UI.modal 打开后统一调一次即可） */
  U.bindPickers = function (root) {
    U.$$(".crs-pick", root || document).forEach(function (pick) {
      if (pick.dataset.bound) return;
      pick.dataset.bound = "1";
      const hidId = pick.getAttribute("data-hid");
      const inp = (hidId && document.getElementById(hidId)) ||
        (pick.parentNode && pick.parentNode.querySelector('input[type="hidden"]'));
      pick.addEventListener("click", function (e) {
        const b = e.target.closest ? e.target.closest("button.crs-sw") : null;
        if (!b) return;
        U.$$("button.crs-sw", pick).forEach(function (x) { x.classList.remove("on"); });
        b.classList.add("on");
        if (inp) inp.value = b.getAttribute("data-c");
      });
    });
  };

  /* 通用「先退半步再删」：让列表行先往左淡掉，再真正落库重绘，
     避免列表凭空少一行。找不到行容器就直接执行，功能不会退化。 */
  U.rowOutThen = function (el, sel, ms, fn) {
    const row = el && el.closest ? el.closest(sel) : null;
    if (!row) { fn(); return; }
    const cls = sel.replace(/^\./, "");
    const reduceR = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (reduceR || typeof row.animate !== "function") {
      row.classList.add("row-removing");
      setTimeout(fn, ms || 180);
      return;
    }
    /* 先量下同组其它行的位置，等重绘之后好让它们从上一位滑下来补空 */
    const list = row.parentElement;
    const sibs = list ? [].slice.call(list.children).filter(function (c) {
      return c !== row && c.classList && c.classList.contains(cls);
    }) : [];
    const posBefore = sibs.map(function (c) { return c.getBoundingClientRect().top; });
    /* 曲线飞出：先水平退半步，再往左上被抽走并缩小，不是直着淡掉 */
    row.animate(
      [
        { opacity: 1, transform: "translate3d(0,0,0) scale(1)" },
        { opacity: 0.85, transform: "translate3d(-16px,0,0) scale(.994)", offset: 0.34 },
        { opacity: 0, transform: "translate3d(-46px,-22px,0) scale(.94)" }
      ],
      { duration: 320, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }
    );
    setTimeout(function () {
      fn();
      /* 补位要等重绘真的发生（render 有 30ms 防抖），再从旧位置滑到新位置 */
      setTimeout(function () {
        if (!list) return;
        const rowsAfter = [].slice.call(list.children).filter(function (c) {
          return c.classList && c.classList.contains(cls);
        });
        const n = Math.min(rowsAfter.length, posBefore.length);
        for (let i = 0; i < n; i++) {
          const d = posBefore[i] - rowsAfter[i].getBoundingClientRect().top;
          if (Math.abs(d) < 1.5) continue;
          if (typeof rowsAfter[i].animate !== "function") continue;
          rowsAfter[i].animate(
            [{ transform: "translateY(" + d + "px)" }, { transform: "translateY(0)" }],
            { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }
          );
        }
      }, 70);
    }, 320);
  };

  /* 折叠开合的统一补间。height:auto 没法过渡，所以先量出真实高度再补：
     打开时高度从 0 长到目标高，内容比高度晚一点淡入；收起时先淡出再收高。
     这样看到的是一块「摊开 / 卷起」的布，而不是一帧闪出来。 */
  U.foldAnim = function (body, open, ms) {
    if (!body) return;
    const dur = ms || 240;
    const easeIn = "cubic-bezier(.2,.8,.2,1)";
    const easeOut = "cubic-bezier(.4,0,1,1)";
    if (body._ft) { clearTimeout(body._ft); body._ft = 0; }
    const prev = body.getBoundingClientRect().height;
    const isFlex = body.classList.contains("crs-pick") || body.classList.contains("stk-pick");
    body.style.overflow = "hidden";
    body.style.willChange = "height, opacity";
    if (open) {
      body.style.display = isFlex ? "flex" : "block";
      const target = body.scrollHeight;
      body.style.height = prev + "px";
      body.style.opacity = prev > 0 ? "1" : "0";
      void body.offsetHeight;
      body.style.transition = "height " + dur + "ms " + easeIn + ", opacity " + (dur - 60) + "ms linear";
      body.style.height = target + "px";
      body.style.opacity = "1";
      /* 先开框，再出字：高度先长出去，里面的块在一块一块浮上来落定。
         单块不推；超过 5 块只推前 5 块，否则最后一块等太久。 */
      const kids = body.children;
      const kn = Math.min(kids.length, 5);
      const reduceF = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      if (!reduceF && kn >= 2) {
        for (let ki = 0; ki < kn; ki++) {
          const kb = kids[ki];
          if (typeof kb.animate !== "function") continue;
          kb.animate(
            [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 170, delay: 90 + ki * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      }
      body._ft = setTimeout(function () {
        body.style.transition = "";
        body.style.height = "";
        body.style.opacity = "";
        body.style.overflow = "";
        body.style.willChange = "";
        body._ft = 0;
      }, dur + 20);
    } else {
      body.style.height = prev + "px";
      body.style.opacity = "1";
      void body.offsetHeight;
      body.style.transition = "height " + dur + "ms " + easeOut + ", opacity " + (dur - 80) + "ms linear";
      body.style.height = "0px";
      body.style.opacity = "0";
      body._ft = setTimeout(function () {
        body.style.transition = "";
        body.style.height = "";
        body.style.opacity = "";
        body.style.overflow = "";
        body.style.willChange = "";
        body.style.display = "none";
        body._ft = 0;
      }, dur + 20);
    }
  };

  /* 把「颜色」这一栏折起来：只剩一个 + 号，点开才看到 20 个圆点。
     便签 / 打卡用的是 .stk-pick，其余表单用 .crs-pick，两种都认。 */
  U.foldColor = function (root) {
    U.$$(".field", root || document).forEach(function (f) {
      if (f.dataset.folded) return;
      const lab = f.querySelector("label");
      const pick = f.querySelector(".crs-pick, .stk-pick");
      if (!lab || !pick) return;
      if ((lab.textContent || "").trim() !== "颜色") return;
      /* 已经放进分段面板里的，分段标签本身就是那把折叠，不再套一层 ⊕ */
      if (f.closest && f.closest(".seg-panel")) return;
      f.dataset.folded = "1";
      f.classList.add("clr-fold");
      const hd = document.createElement("button");
      hd.type = "button";
      hd.className = "clr-hd";
      hd.innerHTML = '<span class="clr-plus"></span><span class="clr-nm">颜色</span>';
      hd.addEventListener("click", function () {
        const next = !f.classList.contains("open");
        f.classList.toggle("open", next);
        U.foldAnim(pick, next, 220);
      });
      f.insertBefore(hd, pick);
      lab.style.display = "none";
    });
  };

  /* 新建表单统一用打卡那套：一排横标签，点哪个开哪段，再点收起。
   segs = [{ k: 键, t: 标签文字, body: 面板 html, on: 是否默认展开 }] */
  U.segForm = function (id, segs) {
    let first = -1;
    segs.forEach(function (s, i) { if (s.on && first < 0) first = i; });
    if (first < 0) first = 0;
    let bar = '<div class="seg-row" id="' + id + '">';
    let pan = "";
    segs.forEach(function (s, i) {
      const on = i === first;
      bar += '<button type="button" class="seg-btn' + (on ? " on" : "") + '" data-tab="' + s.k + '">' + s.t + "</button>";
      pan += '<div class="seg-panel' + (on ? " on" : "") + '" data-panel="' + s.k + '">' + (s.body || "") + "</div>";
    });
    bar += "</div>";
    return bar + pan;
  };

  /* 分段条上的滑动胶囊：位置和宽度都跟着当前选中的按钮走。
     只有第一次进来时凭空出现，之后一律走三步动画：
     先拉长到覆盖「起点到终点」的整段，再滑到目标，最后收回目标宽度。 */
  U.segSync = function (seg, animate) {
    let hl = U.$(".seg-hl", seg);
    if (!hl) {
      hl = document.createElement("i");
      hl.className = "seg-hl";
      seg.insertBefore(hl, seg.firstChild);
    }
    const on = U.$("button.seg-btn.on", seg);
    seg.classList.toggle("no-on", !on);
    if (!on || !on.offsetWidth) return;
    const l = on.offsetLeft;
    const w = on.offsetWidth;
    if (!animate) {
      hl.style.transition = "none";
      hl.style.transform = "translateX(" + l + "px)";
      hl.style.width = w + "px";
      void hl.offsetWidth;
      hl.style.transition = "";
    } else {
      /* 起点取上一次的落点，连点时胶囊不会从半路跳回去 */
      const pl = hl._l == null ? l : hl._l;
      const pw = hl._w == null ? w : hl._w;
      const a = Math.min(pl, l);
      const b = Math.max(pl + pw, l + w);
      hl.style.transition = "transform .11s cubic-bezier(.4,0,.2,1), width .11s cubic-bezier(.4,0,.2,1)";
      hl.style.transform = "translateX(" + a + "px)";
      hl.style.width = b - a + "px";
      clearTimeout(hl._t);
      hl._t = setTimeout(function () {
        hl.style.transition = "transform .18s cubic-bezier(.2,.8,.2,1), width .18s cubic-bezier(.2,.8,.2,1)";
        hl.style.transform = "translateX(" + l + "px)";
        hl.style.width = w + "px";
      }, 112);
    }
    hl._l = l;
    hl._w = w;
  };

  /* 给弹窗里所有分段标签绑一次点击：开一个就关掉同排的其他段 */
  U.segBind = function (root) {
    U.$$(".seg-row", root || document).forEach(function (seg) {
      U.segSync(seg, false);
      /* 段名和面板里第一个字段名重复时（便签的「内容 / 内容」），把字段名隐掉，
         否则一眼看过去像同一件事写了两遍 */
      const btns = U.$$("button.seg-btn", seg);
      const panels = [];
      let pn = seg.nextElementSibling;
      while (pn && pn.classList && pn.classList.contains("seg-panel")) {
        panels.push(pn);
        pn = pn.nextElementSibling;
      }
      panels.forEach(function (p, i) {
        const b = btns[i];
        const first = p.firstElementChild;
        if (!b || !first || !first.classList.contains("field")) return;
        const lab = first.querySelector("label");
        if (!lab) return;
        if ((lab.textContent || "").trim() === (b.textContent || "").trim()) lab.style.display = "none";
      });
      if (seg.dataset.segBound) return;
      seg.dataset.segBound = "1";
      seg.addEventListener("click", function (e) {
        const b = e.target.closest ? e.target.closest("button.seg-btn") : null;
        if (!b) return;
        const tab = b.getAttribute("data-tab");
        const opening = !b.classList.contains("on");
        /* 只管紧跟在自家后面的那几块面板，同弹窗里别处分段不受影响 */
        const pans = [];
        let nx = seg.nextElementSibling;
        while (nx && nx.classList && nx.classList.contains("seg-panel")) {
          pans.push(nx);
          nx = nx.nextElementSibling;
        }
        U.$$("button.seg-btn", seg).forEach(function (x) { x.classList.remove("on"); });
        pans.forEach(function (p) {
          p.classList.toggle("on", opening && p.getAttribute("data-panel") === tab);
        });
        if (opening) b.classList.add("on");
        U.segSync(seg, true);
        /* 面板刚显出来时里面可能还嵌着别的分段条，它那一帧宽度是 0，等一帧补位 */
        requestAnimationFrame(function () {
          U.$$(".seg-row", root || document).forEach(function (s) {
            const on = U.$("button.seg-btn.on", s);
            const hl = U.$(".seg-hl", s);
            if (on && hl && !hl.offsetWidth) U.segSync(s, false);
          });
        });
      });
    });
    /* 软键盘弹出、转屏都会改变分段条宽度，胶囊要跟着重新落位 */
    if (!U._segResizeWired) {
      U._segResizeWired = 1;
      let rt = 0;
      window.addEventListener("resize", function () {
        clearTimeout(rt);
        rt = setTimeout(function () {
          U.$$(".seg-row").forEach(function (s) { U.segSync(s, false); });
        }, 120);
      });
    }
  };

  U.esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  U.uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  U.pad = (n) => String(n).padStart(2, "0");

  U.fmtDate = (d) => {
    const x = d instanceof Date ? d : new Date(d);
    return x.getFullYear() + "-" + U.pad(x.getMonth() + 1) + "-" + U.pad(x.getDate());
  };

  U.todayStr = () => U.fmtDate(new Date());

  U.parseYMD = (s) => {
    if (!s) return null;
    const p = String(s).split("-").map(Number);
    if (p.length !== 3 || !p[0]) return null;
    return new Date(p[0], p[1] - 1, p[2]);
  };

  U.addDays = (s, n) => {
    const d = U.parseYMD(s) || new Date();
    d.setDate(d.getDate() + n);
    return U.fmtDate(d);
  };

  U.diffDays = (a, b) => {
    const A = U.parseYMD(a);
    const B = U.parseYMD(b);
    if (!A || !B) return 0;
    return Math.round((A - B) / 86400000);
  };

  U.WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  U.WEEK_FULL = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

  U.weekday = (s) => {
    const d = U.parseYMD(s);
    return d ? U.WEEK[d.getDay()] : "";
  };

  U.weekdayFull = (s) => {
    const d = U.parseYMD(s);
    return d ? U.WEEK_FULL[d.getDay()] : "";
  };

  /* 一周起点：默认周一（1），设置里改成「周日」时为 0。日历、周历、统计、本周筛选都按它算 */
  U.weekBase = () => ((window.Store && Store.settings && Store.settings.weekStart === "sun") ? 0 : 1);

  /* 某天在本周里的位置：0=本周第一天 …… 6=本周最后一天 */
  U.weekOff = (s) => {
    const d = s ? U.parseYMD(s) : new Date();
    if (!d) return 0;
    return (d.getDay() - U.weekBase() + 7) % 7;
  };

  /* 某天所在那一周的起始日 */
  U.weekBegin = (s) => {
    const base = s || U.todayStr();
    return U.addDays(base, -U.weekOff(base));
  };

  /* 一周七天的单字表头，跟着 weekStart 换顺序 */
  U.weekHeads = () => (U.weekBase() === 1
    ? ["一", "二", "三", "四", "五", "六", "日"]
    : ["日", "一", "二", "三", "四", "五", "六"]);

  /* ISO-8601 周次：周一为一周起点，返回 1-53 */
  U.isoWeek = (s) => {
    const d = U.parseYMD(s);
    if (!d) return 0;
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - dayNum + 3);
    const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
    const fdn = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - fdn + 3);
    return 1 + Math.round((date - firstThursday) / (7 * 86400000));
  };

  U.cnDate = (s) => {
    const d = U.parseYMD(s);
    if (!d) return s || "";
    return d.getFullYear() + " 年 " + (d.getMonth() + 1) + " 月 " + d.getDate() + " 日";
  };

  U.shortDate = (s) => {
    const d = U.parseYMD(s);
    if (!d) return "";
    const md = (d.getMonth() + 1) + "月" + d.getDate() + "日";
    return d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + "年" + md : md;
  };

  U.monthLabel = (year, month) => year + " 年 " + (month + 1) + " 月";

  U.nowHM = () => {
    const d = new Date();
    return U.pad(d.getHours()) + ":" + U.pad(d.getMinutes());
  };

  U.hmToMin = (hm) => {
    if (!hm) return 0;
    const [h, m] = String(hm).split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };

  U.isOvernight = (start, end) => {
    return U.hmToMin(end) < U.hmToMin(start);
  };

  U.blockMin = (start, end) => {
    const s = U.hmToMin(start);
    const e = U.hmToMin(end);
    return U.isOvernight(start, end) ? 1440 - s + e : e - s;
  };

  U.minToHM = (min) => U.pad(Math.floor(min / 60) % 24) + ":" + U.pad(min % 60);

  U.hourFloat = (ts) => {
    const d = new Date(ts);
    return d.getHours() + d.getMinutes() / 60;
  };

  U.clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  U.greet = () => {
    const h = new Date().getHours();
    if (h < 5) return "夜深了";
    if (h < 9) return "早上好";
    if (h < 12) return "上午好";
    if (h < 14) return "中午好";
    if (h < 18) return "下午好";
    if (h < 23) return "晚上好";
    return "夜深了";
  };

  U.relTime = (ts) => {
    if (!ts) return "";
    const sec = Math.floor((Date.now() - ts) / 1000);
    if (sec < 60) return "刚刚";
    if (sec < 3600) return Math.floor(sec / 60) + " 分钟前";
    if (sec < 86400) return Math.floor(sec / 3600) + " 小时前";
    if (sec < 86400 * 7) return Math.floor(sec / 86400) + " 天前";
    const d = new Date(ts);
    const md = (d.getMonth() + 1) + "/" + d.getDate();
    return d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + "/" + md : md;
  };

  U.debounce = (fn, ms) => {
    let t = 0;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  };

  U.downloadText = (filename, text) => {
    const blob = new Blob([text], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1200);
  };

  U.readFile = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ""));
      r.onerror = reject;
      r.readAsText(file, "utf-8");
    });

  U.beep = () => {
    try {
      if (!audioCtx || audioCtx.state === "closed") {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      const ctx = audioCtx;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 740;
      g.gain.value = 0.12;
      o.connect(g);
      g.connect(ctx.destination);
      o.start();
      setTimeout(() => {
        o.stop();
      }, 520);
    } catch (e) {}
  };

  /* 数字缓停：KPI 上的数字不直接换成新值，而是从旧值快跳到新值再减速停下。
     key 用「视图 + 卡片标签」拼，重绘后仍是同一个 key，才能接着上一帧的值往上滚。
     只碰文本节点里的第一段数字，货币符号、单位、百分号都留在原地。 */
  const tickMem = Object.create(null);
  const NUM_RE = /-?\d[\d,]*(?:\.\d+)?/;
  function tickOne(el, key, dur) {
    const node = Array.prototype.find.call(el.childNodes, function (n) {
      return n.nodeType === 3 && NUM_RE.test(n.nodeValue || "");
    });
    if (!node) return;
    const shown = node.nodeValue || "";
    /* 日期（2026-12-12）、时间这类「数字连数字」的文本不当数值滚，
       否则 2026 会被格式化成 2,026，读起来像坏数据 */
    if (/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(shown)) return;
    const hit = shown.match(NUM_RE);
    if (!hit) return;
    const target = parseFloat(hit[0].replace(/,/g, ""));
    if (!isFinite(target)) return;
    const decimals = (hit[0].split(".")[1] || "").length;
    /* 原文没有千分位就别自作主张加，免得滚动结束后和真实数据长得不一样 */
    const useSep = hit[0].indexOf(",") >= 0;
    const prefix = shown.slice(0, hit.index);
    const suffix = shown.slice(hit.index + hit[0].length);
    const prev = tickMem[key];
    tickMem[key] = target;
    if (prev === target) {
      /* 同值重绘不重播，否则每次广播都会抖一下 */
      node.nodeValue = prefix + hit[0] + suffix;
      el.style.fontVariantNumeric = "tabular-nums";
      return;
    }
    /* 第一次见到这个卡片时也从 0 长起来：进页面数字逐格落位，比直接蹦出结果软。
       前后符号相反时也从 0 起，否则会看到 -25 一路穿过 0 涨到 150，像在报错 */
    let from = prev === undefined ? 0 : prev;
    if ((from < 0) !== (target < 0)) from = 0;
    const t0 = performance.now();
    const span = dur || 460;
    function frame(now) {
      const p = Math.min(1, (now - t0) / span);
      /* 快跳后减速：速度前段大、尾段贴住目标，读数像在「停」而不是「跳」 */
      const e = 1 - Math.pow(1 - p, 3);
      const v = from + (target - from) * e;
      const txt = decimals ? v.toFixed(decimals) : String(Math.round(v));
      node.nodeValue = prefix + (decimals || !useSep ? txt : Number(txt).toLocaleString("en-US")) + suffix;
      if (p < 1) requestAnimationFrame(frame);
    }
    el.style.fontVariantNumeric = "tabular-nums";
    requestAnimationFrame(frame);
  }
  /* 扫描一个容器里的 KPI 数字。root 传 main 即可，节点被整块替换后重新扫一遍 */
  U.tickNumbers = function (root, scope) {
    if (!root) return;
    const list = root.querySelectorAll(".kpi .v, .hb-sum-i b");
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      const card = el.closest(".kpi, .hb-sum-i");
      const labelEl = card ? card.querySelector(".k") : null;
      const key = (scope || "") + "|" + (labelEl ? labelEl.textContent.trim() : "") + "|" + i;
      tickOne(el, key);
    }
  };

  window.U = U;
})();
