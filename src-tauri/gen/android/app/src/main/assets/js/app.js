/* app.js —— 路由、交互、计时器、同步调度 */
(function () {
  const today = () => U.todayStr();

  /* 底部主菜单：设置入口已并入左上「时」logo，不再单列 */
  const NAV = [
    { v: "record", t: "手账", i: "📔" },
    { v: "calendar", t: "日历", i: "📅" },
    { v: "board", t: "看板", i: "🗂️" },
    { v: "gantt", t: "甘特", i: "📊" },
    { v: "stats", t: "统计", i: "📈" },
  ];

  const App = {
    pomo: { mode: "focus", left: 25 * 60, total: 25 * 60, running: false, timer: 0 },
    syncInfo: { running: false, url: "", localUrl: "", records: 0, dataPath: "" },
    devices: [],
    syncing: false,
    historyRefresh: false
  };
  window.App = App;

  /* ---------- 看板拖动 ---------- */
  let dragCard = null;
  let dragFrom = null;
  let dragSize = null;
  let dragMoved = false;
  let calTouch = null;
  let recTouch = null;
  let newDropTimer = null;
  const CAL_MODES = ["year", "month", "week", "day"];

  /* 新建面板：从圆钮位置圆形裁剪展开 / 收回。
     打开必须先取消 hidden 再下一帧加类，否则浏览器会把 0 半径和 1 半径合成一帧，
     看不到展开过程。关闭则等动画走完再 hidden，中途重开要清掉这个计时器。 */
  function openNewDrop(d) {
    if (!d) return;
    if (newDropTimer) { clearTimeout(newDropTimer); newDropTimer = null; }
    d.hidden = false;
    d.classList.remove("is-open");
    void d.offsetWidth;
    requestAnimationFrame(function () {
      d.classList.add("is-open");
      /* 选项按顺序落定：第一项起步时圆已经展开一半，不至于抢了展开的戏 */
      const bs = d.querySelectorAll("button");
      for (let i = 0; i < bs.length; i++) bs[i].style.animationDelay = 40 + i * 28 + "ms";
      /* 展开时把圆钮上的「＋」转成「×」，给一个「现在是关闭」的形状提示 */
      const fb = d.parentNode && d.parentNode.querySelector(".fab");
      if (fb) fb.classList.add("open");
    });
  }
  function closeNewDrop(d) {
    if (!d || d.hidden) return;
    d.classList.remove("is-open");
    const fb = d.parentNode && d.parentNode.querySelector(".fab");
    if (fb) fb.classList.remove("open");
    if (newDropTimer) clearTimeout(newDropTimer);
    newDropTimer = setTimeout(function () {
      d.hidden = true;
      newDropTimer = null;
    }, 300);
  }

  /* 读取 body 上某 CSS 变量的计算色，归一化为 #rrggbb；失败返回 null */
  function cssVarHex(name) {
    var raw = getComputedStyle(document.body).getPropertyValue(name).trim();
    if (!raw) return null;
    if (raw.charAt(0) === "#") {
      if (raw.length === 4) {
        raw = "#" + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
      }
      return raw.toLowerCase();
    }
    var m = raw.match(/rgba?\(([^)]+)\)/);
    if (m) {
      var parts = m[1].split(",").map(function (x) { return parseInt(x.trim(), 10); });
      if (parts.length < 3 || parts.some(isNaN)) return null;
      var pad = function (n) { return (n < 16 ? "0" : "") + n.toString(16); };
      return "#" + pad(parts[0]) + pad(parts[1]) + pad(parts[2]);
    }
    return null;
  }

  function applyTheme() {
    const s = Store.settings;
    const dark = s.theme === "dark";
    document.body.setAttribute("data-theme", dark ? "dark" : "light");
    document.body.setAttribute("data-tone", V.toneOf(s.tone));
    /* 界面密度：紧凑模式靠 body 上的属性收紧行高与间距，CSS 里统一处理 */
    if (s.density === "compact") document.body.setAttribute("data-density", "compact");
    else document.body.removeAttribute("data-density");
    /* 减少动效：CSS 的过渡与关键帧动画也一起停掉。
       只靠 JS 里那些 reduceMotion() 判断管不住纯 CSS 的部分（胶囊滑动、日历淡入、toast 上浮等） */
    if (reduceMotion()) document.body.setAttribute("data-rm", "1");
    else document.body.removeAttribute("data-rm");
    // 取当前纸色（随明暗与主题色联动），用于系统栏与 theme-color
    var paper = cssVarHex("--paper") || (dark ? "#171512" : "#F8F5EF");
    // 安卓原生状态栏 / 导航栏跟随应用内纸色（仅 WebView 桥存在时调用）
    if (window.AndroidBar) {
      if (typeof AndroidBar.setBarColors === "function") {
        AndroidBar.setBarColors(paper, paper, dark);
      } else if (typeof AndroidBar.setDark === "function") {
        AndroidBar.setDark(dark);
      }
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", paper);
  }

  function applyBg() {
    const s = Store.settings;
    const bg = s.bg || "spring";
    const layer = U.$(".vine-bg");
    const img = U.$(".vine-one");
    if (!layer || !img) return;
    const BG_ASSETS = {
      spring: "assets/vine.png",
      summer: "assets/bg-summer.png",
      autumn: "assets/bg-autumn.png",
      winter: "assets/bg-winter.png"
    };
    if (bg === "custom" && s.customBg) {
      layer.style.display = "";
      img.src = s.customBg;
      img.style.objectFit = "cover";
    } else if (BG_ASSETS[bg]) {
      layer.style.display = "";
      img.src = BG_ASSETS[bg];
      img.style.objectFit = "";
    } else {
      layer.style.display = "none";
    }
  }

  /* ---------- 导航 ---------- */
  /* 全局新建：把应用里真正能建出来的记录类型全放进＋，按「日程类 → 记账类 → 手账类」排 */
  const NEW_ITEMS = [
    ["new-task", "添加待办"],
    ["new-list", "新建清单"],
    ["new-anniv", "添加纪念日"],
    ["new-course", "添加课表"],
    ["new-txn", "记一笔账"],
    ["new-gift", "记一条人情"],
    ["new-invest", "记一笔投资"],
    ["new-account", "新建账户"],
    ["new-diary", "写日记"],
    ["new-photo", "添加照片"],
    ["new-sticky", "写便签"],
    ["new-habit", "添加打卡"],
  ];

  /* 底部主菜单：选中项展开成「图标 + 文字」，其余项只留图标，
   背景胶囊滑到选中位置。DOM 只建一次，切页只改 active 类，
   这样 item 宽度与胶囊位移都由 CSS 过渡平滑完成，不会因重建打断动画。 */
let tabMetrics = null;
function tabMetricsRead() {
  if (tabMetrics) return tabMetrics;
  const cs = getComputedStyle(document.documentElement);
  const num = function (n, d) {
    const v = parseFloat(cs.getPropertyValue(n));
    return isNaN(v) ? d : v;
  };
  tabMetrics = { w: num("--tab-w", 44), on: num("--tab-w-on", 92), gap: num("--tab-gap", 2) };
  return tabMetrics;
}

/* 上一次底栏选中项的下标，用来判断是「换了标签」还是「同一页重绘」 */
let lastPillIdx = -1;
function reduceMotion() {
  /* 设置里手动关掉动效时一律当成「减少动效」，和系统的偏好设置取并集 */
  if (window.Store && Store.settings && Store.settings.reduceMotion === true) return true;
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}
/* ---------- 本机备份 ---------- */
/* 两个平台各自落地，接口统一成一个缓存对象：
   安卓走 WebView 注入的 AndroidBackup（同步）；
   桌面走 Rust 的 backup_* 命令（异步，所以列表先拉进缓存，界面读缓存）。
   两边的目录都是「应用自己的目录」，不要授权，卸载时一起清掉。 */
let bkCache = { ok: false, kind: "", count: 0, latest: null, rows: [] };

function bkKind() {
  if (window.AndroidBackup && typeof window.AndroidBackup.list === "function") return "android";
  const T = window.__TAURI__;
  if (T && T.core && typeof T.core.invoke === "function") return "tauri";
  return "";
}
function bkParse(raw) {
  return String(raw || "").split("\n").filter(Boolean).map(function (line) {
    const p = line.split("|");
    return { name: p[0] || "", size: +p[1] || 0, at: +p[2] || 0 };
  }).filter(function (x) { return !!x.name; });
}
/* 「12月16日 12:00」，跟界面其他地方一致；不用 toLocaleString，
   免得跟随系统语言冒出「下午」和 12 小时制 */
function backupTimeText(ms) {
  const d = new Date(ms);
  return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
}
async function bkRefresh() {
  const kind = bkKind();
  let rows = [];
  if (kind === "android") {
    try { rows = bkParse(window.AndroidBackup.list()); } catch (e) { rows = []; }
  } else if (kind === "tauri") {
    try { rows = bkParse(await window.__TAURI__.core.invoke("backup_list")); } catch (e) { rows = []; }
  }
  bkCache = { ok: !!kind, kind: kind, rows: rows, count: rows.length, latest: rows.length ? rows[0] : null };
  return bkCache;
}
async function bkWrite() {
  const kind = bkKind();
  if (!kind) return null;
  const text = Store.exportJSON();
  const keep = +Store.settings.backupKeep || 7;
  if (kind === "android") {
    let r = "";
    try { r = window.AndroidBackup.save(text) || ""; } catch (e) { r = "!" + (e.message || "写入失败"); }
    if (!r || r.charAt(0) === "!") return { ok: false, msg: r ? r.slice(1) : "写入失败" };
    try { window.AndroidBackup.prune(keep); } catch (e) {}
    await bkRefresh();
    return { ok: true, path: r };
  }
  try {
    const path = await window.__TAURI__.core.invoke("backup_save", { text: text });
    try { await window.__TAURI__.core.invoke("backup_prune", { keep: keep }); } catch (e) {}
    await bkRefresh();
    return { ok: true, path: path };
  } catch (e) {
    return { ok: false, msg: String((e && e.message) || e || "写入失败") };
  }
}
async function bkRead(name) {
  const kind = bkKind();
  if (kind === "android") {
    try { return window.AndroidBackup.read(name) || ""; } catch (e) { return ""; }
  }
  if (kind === "tauri") {
    try { return await window.__TAURI__.core.invoke("backup_read", { name: name }); } catch (e) { return ""; }
  }
  return "";
}
async function bkPrune(keep) {
  const kind = bkKind();
  if (kind === "android") {
    try { window.AndroidBackup.prune(keep); } catch (e) {}
  } else if (kind === "tauri") {
    try { await window.__TAURI__.core.invoke("backup_prune", { keep: keep }); } catch (e) {}
  }
  await bkRefresh();
}
/* 开机时调一次：20 小时内已经存过就跳过，免得一天开十次就写十份 */
async function backupAuto() {
  if (!bkKind()) return;
  if (Store.settings.autoBackup === false) return;
  try {
    await bkRefresh();
    const last = bkCache.latest ? bkCache.latest.at : 0;
    if (last && Date.now() - last < 20 * 3600 * 1000) return;
    await bkWrite();
  } catch (e) {}
}
App.backupInfo = function () { return bkCache; };
App.backupNow = bkWrite;
App.backupAuto = backupAuto;
App.backupRefresh = bkRefresh;
App.backupOpen = function () {
  if (bkKind() !== "tauri") return;
  window.__TAURI__.core.invoke("backup_open").catch(function () {});
};

function syncTabPill(tab) {
  const inner = tab.querySelector(".tab-inner");
  const pill = tab.querySelector(".tab-pill");
  if (!inner || !pill) return;
  const items = inner.querySelectorAll(".tab-item");
  let idx = -1;
  for (let i = 0; i < items.length; i++) {
    if (items[i].classList.contains("active")) { idx = i; break; }
  }
  if (idx < 0) { pill.style.opacity = "0"; return; }
  pill.style.opacity = "1";
  /* 记下切换前的下标，后面算滑行起点要用 */
  const prevIdx = lastPillIdx;
  /* 换成新标签时，图标弹一下再落回：滑块在滑，图标要「被接住」 */
  if (idx !== lastPillIdx) {
    if (lastPillIdx >= 0) {
      const ico = items[idx].querySelector(".ico");
      if (ico && ico.animate && !reduceMotion()) {
        ico.animate(
          [
            { transform: "scale(1)" },
            { transform: "scale(1.22) translateY(-1px)", offset: 0.42 },
            { transform: "scale(1)" }
          ],
          { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" }
        );
      }
    }
    lastPillIdx = idx;
  }
  const M = tabMetricsRead();
  const first = !tab.getAttribute("data-pill-init");
  const toX = Math.round(idx * (M.w + M.gap));
  const fromX = Math.round((prevIdx >= 0 ? prevIdx : idx) * (M.w + M.gap));
  if (first) pill.style.transition = "none";
  pill.style.width = M.on + "px";
  pill.style.transform = "translate(" + toX + "px, -50%)";
  if (first) {
    tab.setAttribute("data-pill-init", "1");
    requestAnimationFrame(function () { pill.style.transition = ""; });
  } else if (idx !== prevIdx && prevIdx >= 0 && pill.animate && !reduceMotion()) {
    /* 三段式：先横向拉长覆盖出发与到达之间，再滑到位，最后收回到字宽。
       只做位移像「换了一块」，拉长再收，看起来是同一块被拉过去 */
    const mid = Math.round((fromX + toX) / 2);
    pill.animate(
      [
        { transform: "translate(" + fromX + "px, -50%) scaleX(1)" },
        { transform: "translate(" + mid + "px, -50%) scaleX(1.32)", offset: 0.5 },
        { transform: "translate(" + toX + "px, -50%) scaleX(1)" }
      ],
      { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" }
    );
  }
}

function renderNav() {
  // 底部主菜单：末尾追一个「时」设置钮
  const tab = U.$("#tabbar");
  if (tab) {
    const sig = NAV.map(function (n) { return n.v; }).join(",") + "|settings";
    if (tab.getAttribute("data-sig") !== sig) {
      tab.setAttribute("data-sig", sig);
      tab.innerHTML =
        '<div class="tab-inner"><span class="tab-pill" aria-hidden="true"></span>' +
        NAV.map(function (n) {
          return '<button class="tab-item" data-go="' + n.v + '">' +
            '<span class="ico">' + n.i + "</span>" +
            '<span class="t">' + n.t + "</span></button>";
        }).join("") +
        '<button class="tab-item tab-settings" data-act="open-settings" aria-label="设置">' +
        '<span class="ico">⚙️</span>' +
        '<span class="t">设置</span></button></div>';
    }
    const items = tab.querySelectorAll(".tab-item");
    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      const v = el.getAttribute("data-go") || "settings";
      const on = V.state.view === v;
      if (el.classList.contains("active") !== on) el.classList.toggle("active", on);
      if (on) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    }
    syncTabPill(tab);
  }
    // 右下角悬浮新建钮：只创建一次，避免展开状态被重绘打断
    const fab = U.$("#fabWrap");
    if (fab && !fab.getAttribute("data-ready")) {
      fab.setAttribute("data-ready", "1");
      fab.innerHTML = '<div class="fab-menu">' +
        '<button class="fab" data-act="new-menu" aria-label="新建" aria-haspopup="true">＋</button>' +
        '<div class="new-drop" id="newDrop" hidden>' +
        NEW_ITEMS.map(function (x) {
          return '<button data-act="' + x[0] + '">' + x[1] + "</button>";
        }).join("") +
        "</div></div>";
    }
    renderSyncBadge();
  }

  /* 同步状态灯：同步中绿蓝闪烁；已连接绿灯；未连接红灯 */
  function renderSyncBadge() {
    const badge = U.$("#syncBadge");
    if (!badge) return;
    const on = App.syncInfo.running && Store.settings.syncUrl;
    let cls, text;
    if (App.syncing) {
      cls = "sync-status syncing";
      text = "正在同步…";
    } else if (on) {
      cls = "sync-status on";
      text = "已连接局域网同步";
    } else {
      cls = "sync-status off";
      text = "未连接局域网同步";
    }
    badge.className = cls;
    badge.innerHTML = '<span class="dot"></span><span>' + text + "</span>";
  }

  /* ---------- 主渲染 ---------- */
  let renderTimer = 0;
  /* 底部浮起的撤销条：替代「删了就没了」，5.2 秒后自己退场 */
  function showUndoBar(text, onUndo) {
    const oldBar = document.querySelector(".undo-bar");
    if (oldBar) oldBar.remove();
    const bar = document.createElement("div");
    bar.className = "undo-bar";
    bar.innerHTML = "<span>" + U.esc(text) + "</span>" +
      '<button type="button" class="undo-btn">撤销</button>';
    bar.querySelector(".undo-btn").onclick = function () {
      onUndo();
      bar.classList.add("out");
      setTimeout(function () { if (bar.isConnected) bar.remove(); }, 200);
    };
    document.body.appendChild(bar);
    setTimeout(function () {
      if (!bar.isConnected) return;
      bar.classList.add("out");
      setTimeout(function () { if (bar.isConnected) bar.remove(); }, 200);
    }, 5200);
  }

  /* 删除纪念日只有这一条路径：确认 → 行退出动画 → 软删除 → 可撤销 */
  function delAnnivWithUndo(id) {
    const rec = Store.find("anniv", id);
    if (!rec) return;
    UI.confirm("删除「" + (rec.title || "") + "」？").then(function (ok) {
      if (!ok) return;
      const card = document.querySelector('.anniv-card[data-id="' + id + '"]');
      const done = function () {
        Store.remove("anniv", id);
        showUndoBar("已删除「" + (rec.title || "") + "」", function () {
          Store.update("anniv", id, { deleted: false });
          UI.toast("已恢复", "ok");
        });
      };
      if (card && U.rowOutThen) U.rowOutThen(card, ".anniv-card", 180, done);
      else done();
    });
  }

  function render() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(doRender, 30);
  }

  /* 日历翻页过渡：优先用 WAAPI 显式驱动，避免新插入元素的 CSS 动画在部分 WebView 上不触发；
     不支持 animate 时回退到 CSS 规则。方向由元素上的 cal-dir-next / cal-dir-prev 类决定。 */
  function playCalAnim(el) {
    if (typeof el.animate !== "function") return;
    const reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    let frames;
    if (el.classList.contains("cal-dir-next")) {
      frames = [{ opacity: 0, transform: "translateX(32px)" }, { opacity: 1, transform: "translateX(0)" }];
    } else if (el.classList.contains("cal-dir-prev")) {
      frames = [{ opacity: 0, transform: "translateX(-32px)" }, { opacity: 1, transform: "translateX(0)" }];
    } else {
      frames = [{ opacity: 0, transform: "translateY(12px) scale(.97)" }, { opacity: 1, transform: "none" }];
    }
    // WAAPI 接管后关闭同名 CSS 动画，避免两套时间轴叠加
    el.style.animation = "none";
    const anim = el.animate(frames, {
      duration: reduce ? 0 : 240,
      easing: "cubic-bezier(.32,.72,.25,1)",
      fill: "both"
    });
    anim.onfinish = function () { el.style.willChange = "auto"; };
  }

  /* 甘特切段：整条时间轴按方向平移一次。表头先走，每条轨道再错开十几毫秒跟上，
     读起来是「日期格子被往那个方向推了一段」，而不是整张表重刷一遍 */
  function ganttTurn(dir) {
    if (!dir || reduceMotion()) return;
    const wrap = U.$(".gantt");
    if (!wrap) return;
    const off = dir > 0 ? 22 : -22;
    const run = function (el, delay) {
      if (!el || typeof el.animate !== "function") return;
      try {
        el.animate(
          [
            { transform: "translate3d(" + off + "px,0,0)", opacity: 0.5 },
            { transform: "translate3d(0,0,0)", opacity: 1 },
          ],
          { duration: 280, delay: delay, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
        );
      } catch (e) {}
    };
    run(U.$(".g-head", wrap), 0);
    const tracks = wrap.querySelectorAll(".g-track");
    for (let i = 0; i < tracks.length && i < 8; i++) run(tracks[i], 16 + i * 12);
  }

  /* 列表补位的 FLIP：重绘前记下每行在屏幕上的顶边，重绘后若它还活着、位置变了，
     就用一段 300ms 的位移把它从旧位置送到新位置。
     勾选、删除、点「明天」之后，下面的行是滑上来的，而不是跳上来的。
     这里走 WAAPI 而不是「先写 inline transform 再等下一帧放开」：
     动画的第一帧就接管了位置，不会闪，也不依赖 rAF 在什么时机被调度 */
  const FLIP_SEL = "#view .sw-row, #view .list-task, #view .lg-row";
  function flipKeyOf(el) {
    /* 待办、清单、流水各用一套前缀：三张表的 id 名字空间不同，别让它们撞在一起。
       便签墙没接进来：.stk-card 自带一条常驻的入场 CSS 动画，
       两条动画会抢同一组 transform，反而更乱 */
    let base = "t";
    if (el.classList.contains("list-task")) base = "l";
    else if (el.classList.contains("lg-row")) base = "g";
    const raw = el.getAttribute(base === "l" ? "data-l" : "data-id");
    return raw ? base + ":" + raw : "";
  }
  function captureRowTops() {
    const map = {};
    const rows = document.querySelectorAll(FLIP_SEL);
    for (let i = 0; i < rows.length; i++) {
      const k = flipKeyOf(rows[i]);
      if (!k) continue;
      map[k] = rows[i].getBoundingClientRect().top;
    }
    return map;
  }
  function playRowFlip(before) {
    if (!before || reduceMotion()) return;
    const rows = document.querySelectorAll(FLIP_SEL);
    const enters = [];
    for (let i = 0; i < rows.length; i++) {
      const el = rows[i];
      const k = flipKeyOf(el);
      if (!k) continue;
      if (typeof el.animate !== "function") continue;
      if (!(k in before)) { enters.push(el); continue; }
      const d = before[k] - el.getBoundingClientRect().top;
      if (Math.abs(d) < 3) continue;
      el.animate(
        [{ transform: "translateY(" + d + "px)" }, { transform: "translateY(0)" }],
        { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }
    /* 新出现的行从上面一点落下来；一次冒出十行以上（换月份整表刷新之类）就整批略过，
       否则满屏一起动，反而糊成一片 */
    if (enters.length && enters.length <= 10) {
      for (let j = 0; j < enters.length; j++) {
        enters[j].animate(
          [
            { opacity: 0, transform: "translateY(-8px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
        );
      }
    }
  }

  /* 看板的补位单独一套：卡片会在列与列之间搬，跨列没法用位移滑过去（列有裁剪），
     所以同列内按顶边做纵向补位，换了列的那张给一次落位回弹 */
  function captureBoardTops() {
    const map = {};
    const cards = document.querySelectorAll("#view .board-card");
    for (let i = 0; i < cards.length; i++) {
      const id = cards[i].getAttribute("data-id");
      if (!id) continue;
      const r = cards[i].getBoundingClientRect();
      map[id] = { top: r.top, st: cards[i].getAttribute("data-st") || "" };
    }
    return map;
  }
  /* 看板列头的条数是「这一列有几张卡」，移卡之后跟着变。
     数字直接换掉看不出搬了几张，让它跳一下就知道哪一列变了 */
  function captureBoardCounts() {
    const map = {};
    const cols = document.querySelectorAll("#view .board-col");
    for (let i = 0; i < cols.length; i++) {
      const st = cols[i].getAttribute("data-st") || "";
      const n = cols[i].querySelector(".bc-head .n");
      if (st && n) map[st] = n.textContent.trim();
    }
    return map;
  }
  function playBoardCounts(before) {
    if (!before || reduceMotion()) return;
    const cols = document.querySelectorAll("#view .board-col");
    for (let i = 0; i < cols.length; i++) {
      const st = cols[i].getAttribute("data-st") || "";
      const n = cols[i].querySelector(".bc-head .n");
      if (!st || !n || before[st] === undefined) continue;
      if (before[st] === n.textContent.trim()) continue;
      if (typeof n.animate !== "function") continue;
      n.animate(
        [
          { transform: "scale(.7)", opacity: 0.35 },
          { transform: "scale(1.18)", opacity: 1, offset: 0.6 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: 300, easing: "cubic-bezier(.34,1.5,.64,1)" }
      );
    }
  }
  function playBoardFlip(before) {
    if (!before || reduceMotion()) return;
    const cards = document.querySelectorAll("#view .board-card");
    for (let i = 0; i < cards.length; i++) {
      const el = cards[i];
      const id = el.getAttribute("data-id");
      if (!id || !before[id] || typeof el.animate !== "function") continue;
      const st = el.getAttribute("data-st") || "";
      if (before[id].st !== st) {
        el.animate(
          [
            { transform: "scale(.93)", opacity: 0.45 },
            { transform: "scale(1.015)", opacity: 1, offset: 0.68 },
            { transform: "scale(1)", opacity: 1 },
          ],
          { duration: 340, easing: "cubic-bezier(.34,1.4,.64,1)" }
        );
        continue;
      }
      const d = before[id].top - el.getBoundingClientRect().top;
      if (Math.abs(d) < 3) continue;
      el.animate(
        [{ transform: "translateY(" + d + "px)" }, { transform: "translateY(0)" }],
        { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }
  }

  /* 主视图在底栏里的先后顺序。切换时新页面从"它所在的方向"进场，
     往右切就从右侧滑一点，往左切就从左侧滑一点，方向感和底栏一致。 */
  const VIEW_ORDER = ["calendar", "record", "board", "gantt", "stats", "settings"];
  let lastRenderedView = "";
  /* 手账内部的 10 个标签是同一页里换内容，整页视图没变，
     单独记一个上次的标签名，才能判断该不该播一次内容进场 */
  let lastRenderedTab = "";
  /* 日历的年/月/周/日也是同一页里换内容，同样要记一帧 */
  let lastRenderedCal = "";
  /* 分区折叠状态的上一帧快照，用来判断哪个分区刚被摊开 */
  let lastSecSig = "";
  /* 刚点开的那个折头：整块重绘之后，让「+ / −」那个小圆翻一下，
     否则字是一帧之间换掉的，看不出是「折起来了」还是「摊开了」 */
  let secArrowAt = null;
  /* 日程页换天：1 往后、-1 往前，用来看时间轴是朝哪边推进的 */
  let planDayDir = 0;
  /* 日视图时间轴上次自动落到的「日期 + 视图」：只在进页或换天时对位一次，
     之后勾待办、关弹窗之类的重绘不再抢人正在看的位置 */
  let dayAutoKey = "";
  /* 日历当日摘要上次显示的是哪一天，用来判断要不要重播「逐条落定」 */
  let lastDayKey = "";
  /* 点日期格换了天时，内容该从哪边进：+1 更靠后（从右进），-1 更靠前（从左进） */
  let calDayDir = 0;
  /* 甘特切段的方向，用来让时间轴往对应方向平移一次 */
  let ganttTurnDir = 0;
  /* 待办筛选刚切换的时间戳：这一次重绘要播「逐条落定」，不再走列表补位 */
  let listInAt = 0;
  /* 打卡页上次的格子指纹（习惯 id + 完成情况），只在真正换页时播一次入场热力 */
  let lastHabitSig = "";
  function viewIndex(v) {
    const i = VIEW_ORDER.indexOf(v);
    return i < 0 ? 0 : i;
  }

  /* 年/月/周/日 的下划线：切换时先拉长盖住起点到终点，再滑到位收成目标宽度。
     渲染会把整条标签重建成新节点，所以位置记在模块变量里，重绘后接着上一格走。 */
  let calUlPrev = null;
  let calUlTimer = 0;
  let calUlRaf = 0;
  function applyCalUl(tryN) {
    const tabs = U.$(".cal-tabs");
    if (!tabs) return;
    const on = tabs.querySelector("button.on");
    if (!on) return;
    /* 滑块节点不写进模板：模板里带着它，整块重绘时会有「新节点宽度还是 0」的一帧；
       这里现场建、当场定位，浏览器还没画就已经在位 */
    let ul = U.$(".cal-ul", tabs);
    if (!ul) {
      ul = document.createElement("i");
      ul.className = "cal-ul";
      ul.setAttribute("aria-hidden", "true");
      tabs.insertBefore(ul, tabs.firstChild);
    }
    /* 用布局值量：offsetLeft/offsetWidth 不受页面过渡的 transform 影响，
       比 getBoundingClientRect 在换页动画里更稳 */
    const w = on.offsetWidth;
    const left = on.offsetParent === tabs ? on.offsetLeft : (on.getBoundingClientRect().left - tabs.getBoundingClientRect().left);
    if (!w) {
      /* 新 DOM 偶尔还没排版，量出来是 0：让一帧再看，最多两帧 */
      if ((tryN || 0) < 2 && !calUlRaf) {
        calUlRaf = requestAnimationFrame(function () {
          calUlRaf = 0;
          applyCalUl((tryN || 0) + 1);
        });
      }
      return;
    }
    const mode = on.getAttribute("data-v") || "";
    const prev = calUlPrev;
    calUlPrev = { left: left, w: w, mode: mode };
    if (calUlTimer) { clearTimeout(calUlTimer); calUlTimer = 0; }
    if (!prev || prev.mode === mode) {
      /* 首次画、或者同一格里重绘：直接定位，不播过程 */
      ul.style.transition = "none";
      ul.style.transform = "translateX(" + left + "px)";
      ul.style.width = w + "px";
      return;
    }
    const a = Math.min(prev.left, left);
    const b = Math.max(prev.left + prev.w, left + w);
    ul.style.transition = "transform 110ms cubic-bezier(.4,0,.2,1),width 110ms cubic-bezier(.4,0,.2,1)";
    ul.style.transform = "translateX(" + a + "px)";
    ul.style.width = (b - a) + "px";
    calUlTimer = setTimeout(function () {
      calUlTimer = 0;
      const cur = U.$(".cal-tabs .cal-ul");
      if (!cur) return;
      cur.style.transition = "transform 180ms cubic-bezier(.2,.8,.2,1),width 180ms cubic-bezier(.2,.8,.2,1)";
      cur.style.transform = "translateX(" + left + "px)";
      cur.style.width = w + "px";
    }, 115);
  }
  function syncCalUl() {
    /* 先同步量一次，重绘当帧就能定好位置，不会闪一帧空白下划线 */
    applyCalUl(0);
  }

  function doRender() {
    const main = U.$(".main");
    const top = main ? main.scrollTop : 0;
    const holder = U.$("#view");
    if (!holder) { renderNav(); return; }
    /* 日视图那条轴自己滚，整块重绘会把它的位置抹掉，先记下来，重绘后还回去 */
    const tlPrev = (function () {
      const t = holder.querySelector(".tl-day");
      return t ? t.scrollTop : -1;
    })();
    let v = V.state.view;
    // 待办/清单、纪念日、记账、课表这些老日历子模式，统一落到手账对应标签，不再挂在日历页下
    const NONCAL_TAB = { tasks: "todo", lists: "todo", anniv: "anniv", ledger: "ledger", timetable: "courses" };
    if (v === "calendar" && NONCAL_TAB[V.state.calMode]) {
      V.state.view = "record";
      V.state.recTab = NONCAL_TAB[V.state.calMode];
      v = "record";
    }
    /* 列表补位要用到「重绘前」的坐标，所以在换 innerHTML 之前先量一遍。
       只有同一页、同一栏的重绘才算补位；换页换栏交给各自的进场动画。
       刚点过筛选的那次重绘改走「逐条落定」，避免两套位移叠在一起 */
    const flipTab = V.state.recTab || "home";
    const samePage = lastRenderedView === v;
    /* 换页、换标签、换日历视图，都算「换了一屏」，滚动位置要重来；
       只有同一屏内部的重绘（勾选、删除、切筛选）才沿用原来的位置 */
    const sameList = samePage && lastRenderedTab === flipTab &&
      (v !== "calendar" || lastRenderedCal === (V.state.calMode || "month"));
    const listFlash = Date.now() - listInAt < 700;
    if (listFlash) listInAt = 0;
    const flipBefore = sameList && !listFlash ? captureRowTops() : null;
    const boardBefore = samePage && v === "board" ? captureBoardTops() : null;
    const boardCounts = samePage && v === "board" ? captureBoardCounts() : null;
    renderNav();
    holder.innerHTML = V[v] ? V[v]() : '<div class="empty">页面不存在</div>';
    /* 设置页的版本号是异步取回来的，重绘后补一次；不在设置页时这个函数直接返回 */
    fillVersionDom();
    /* 只在真正换了页面时播，同一页重绘（勾选、删除之类）不闪 */
    /* 换页：新页从侧边推上来，同时略微放大归位。
       只做位移会像在「平移一张纸」，加上 scale 更像纸被铺平，落定感更强 */
    let pageAnim = null;
    if (lastRenderedView && lastRenderedView !== v && typeof holder.animate === "function") {
      const d = viewIndex(v) - viewIndex(lastRenderedView);
      if (d) {
        const from = d > 0 ? 22 : -22;
        pageAnim = holder.animate(
          [
            { opacity: 0, transform: "translate3d(" + from + "px, 6px, 0) scale(.982)" },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }
          ],
          { duration: 280, easing: "cubic-bezier(.32,.72,0,1)" }
        );
      }
    }
    lastRenderedView = v;
    /* 手账内换标签：内容整块换了，给一条轻的进场，切页时不再是一帧硬跳 */
    /* recTab 可能是空串（表示默认的总览），比较时要换成实际显示的那一栏，
       否则从空白进到任何一个标签都判断不出「换了」 */
    const tabKey = V.state.recTab || "home";
    if (!pageAnim && v === "record" && lastRenderedTab && lastRenderedTab !== tabKey &&
        typeof holder.animate === "function") {
      const reduceTab = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      /* 顶层区块错峰进场：第一块先落，后面每块晚 26ms，眼睛能顺着读下去；
         块数超过 6 就不再往后推，否则最后一块要等太久。
         手账页外面还包了一层 .rec-wrap，要往里再挖一层才拿到真正的区块 */
      let blocks = holder.children;
      if (blocks.length < 2 && holder.firstElementChild) blocks = holder.firstElementChild.children;
      const n = Math.min(blocks.length, 6);
      if (!reduceTab && n >= 2) {
        for (let i = 0; i < n; i++) {
          if (typeof blocks[i].animate !== "function") continue;
          blocks[i].animate(
            [{ opacity: 0, transform: "translateY(9px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 240, delay: i * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      } else {
        holder.animate(
          [{ opacity: 0, transform: "translateY(7px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: reduceTab ? 0 : 200, easing: "cubic-bezier(.2,.8,.2,1)" }
        );
      }
      /* 第二层落位：区块落定之后再让区块里的条目依次接上。
         只在条目确实在区块之内时才推（避免和区块动画打架），
         前 6 条、每条 24ms，比区块慢半拍，形成「先框再字」的层次 */
      if (!reduceTab) {
        const items = holder.querySelectorAll(".td-row, .note-card, .anniv-card, .lg-row");
        const inItems = Math.min(items.length, 6);
        for (let i = 0; i < inItems; i++) {
          if (typeof items[i].animate !== "function") continue;
          items[i].animate(
            [{ opacity: 0, transform: "translateY(7px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 200, delay: 70 + i * 24, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      }
    }
    lastRenderedTab = tabKey;
    lastRenderedCal = V.state.calMode || "month";
    /* KPI 数字缓停：值有变化就从上一次的数滚到新数，不直接换字 */
    if (U.tickNumbers) U.tickNumbers(holder, v + ":" + tabKey);
    /* 进统计页时，KPI 卡一张接一张落位，和数字一起起跑：先看见框架，再看见数 */
    if (pageAnim && v === "stats" && !reduceMotion()) {
      const kcards = holder.querySelectorAll(".stats-kpi .card");
      const kn = Math.min(kcards.length, 8);
      for (let i = 0; i < kn; i++) {
        if (typeof kcards[i].animate !== "function") continue;
        kcards[i].animate(
          [{ opacity: 0, transform: "translateY(10px) scale(.975)" }, { opacity: 1, transform: "none" }],
          { duration: 260, delay: 40 + i * 28, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
        );
      }
    }
    /* 设置页 / 统计页的分区折叠是整块重绘出来的，收起方向没有可动的节点，
       只给刚展开的那一块补一条淡入，让它「铺开」而不是「跳出来」 */
    const secSig = JSON.stringify(V.state.secCollapse || {});
    if (lastSecSig && lastSecSig !== secSig) {
      let prevMap = {};
      try { prevMap = JSON.parse(lastSecSig); } catch (e) { prevMap = {}; }
      const curMap = V.state.secCollapse || {};
      Object.keys(prevMap).forEach(function (k) {
        if (prevMap[k] && !curMap[k]) {
          const blk = holder.querySelector('.sec-block[data-sec="' + k + '"], .card[data-sec="' + k + '"]');
          const bd = blk ? blk.querySelector(".sec-body, .card-body") : null;
          if (bd) {
            bd.classList.add("sec-in");
            /* 先开框，再出字：框铺开的同时，里面的块一块一块浮上来落定 */
            const sKids = bd.children;
            const sn = Math.min(sKids.length, 5);
            if (!reduceMotion() && sn >= 2) {
              for (let si = 0; si < sn; si++) {
                const sb = sKids[si];
                if (typeof sb.animate !== "function") continue;
                sb.animate(
                  [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
                  { duration: 170, delay: 80 + si * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
                );
              }
            }
          }
        }
      });
    }
    lastSecSig = secSig;
    if (secArrowAt) {
      const sa = secArrowAt;
      secArrowAt = null;
      const ar = holder.querySelector('.sec-head[data-sec="' + sa.sec + '"] .sec-arrow');
      if (ar && typeof ar.animate === "function" && !reduceMotion()) {
        const dir = sa.opened ? 1 : -1;
        ar.animate(
          [{ transform: "rotate(" + -100 * dir + "deg) scale(.78)", opacity: 0.35 }, { transform: "none", opacity: 1 }],
          { duration: 220, easing: "cubic-bezier(.34,1.4,.64,1)" }
        );
      }
    }
    // 手账页不显示日历那条年月周日的横条：兜底清掉任何残留
    if (v !== "calendar") {
      const stray = holder.querySelectorAll(".cal-topbar");
      for (let i = 0; i < stray.length; i++) stray[i].remove();
    }
    // 年视图按一屏高度铺满，避免 12 个月需要滚动
    const yearMode = v === "calendar" && V.state.calMode === "year";
    if (main) main.classList.toggle("year-fit", yearMode);
    // 周视图七行竖排，同样铺满一屏，一周不滚动就能看全
    const weekMode = v === "calendar" && V.state.calMode === "week";
    if (main) main.classList.toggle("week-fit", weekMode);
    // 日视图：页头、卡头、两张折页卡都钉住不动，只有时间轴那一块自己滚
    const dayMode = v === "calendar" && (V.state.calMode || "month") === "day";
    if (main) main.classList.toggle("day-fit", dayMode);
    if (!dayMode) dayAutoKey = "";
    const fabW = U.$("#fabWrap");
    if (fabW) fabW.classList.toggle("is-hidden", yearMode || v === "settings");
    const animEl = holder.querySelector(".cal-anim");
    if (animEl) {
      void animEl.offsetHeight;
      playCalAnim(animEl);
      /* 翻月时整块滑进来之后，网格每一行再按 26ms 往下接一层：
         先看到「一张纸进来」，再看到「数字一行行落定」，比整块平移多一层节奏。
         .cal-grid 每行 8 个孩子（1 个周号 + 7 个日期格），按索引除以 8 取行号 */
      const g = animEl.querySelector(".cal-grid");
      if (g && V.state.calMode === "month" && !reduceMotion() && g.children.length > 8) {
        const gk = g.children;
        const rowMax = Math.min(Math.ceil(gk.length / 8), 6);
        for (let gi = 0; gi < gk.length; gi++) {
          const row = Math.floor(gi / 8);
          if (row >= rowMax) break;
          if (typeof gk[gi].animate !== "function") continue;
          gk[gi].animate(
            [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 200, delay: 60 + row * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      }
    }
    if (v === "calendar") V.state.calDir = "none";
    if (v === "calendar") syncCalUl();
    if (v === "record" && V.recAfterRender) V.recAfterRender();
    if (v === "record") syncRecUl();
    if (v === "gantt") {
      ganttBarsIn();
      ganttTurn(ganttTurnDir);
      ganttTurnDir = 0;
    } else {
      ganttTurnDir = 0;
    }
    syncBars();
    /* 日历·日：时间轴上的条目按开始时间自上往下展开（像被一段段排进这一天），
       下面的「今天的安排」随后逐条落定。换前一天/后一天只做一次方向推入 */
    if (v === "calendar" && V.state.calMode === "day") {
      const tl = holder.querySelector(".timeline");
      if (tl) {
        /* 进日视图先落到该看的地方：今天落在此刻往前一小时，别的日子落在当天第一条内容上。
           刻度是 1px = 1 分钟，所以「第几分钟」直接换算成轴内的像素位置。
           只在进页或换天时对位一次，之后的重绘不抢人正在看的位置 */
        const dkey = V.state.planDate + "|" + (V.state.calMode || "") + "|" + V.state.view;
        const want = Number(tl.getAttribute("data-tls")) || 0;
        if (dkey !== dayAutoKey) {
          dayAutoKey = dkey;
          const col = tl.querySelector(".tl-col");
          const ch = col ? col.offsetHeight : 0;
          const top = ch > 0 ? Math.max(0, Math.round((want / 1440) * ch) - 28) : 0;
          const maxTop = Math.max(0, (tl.scrollHeight || 0) - (tl.clientHeight || 0));
          const dst = Math.min(top, maxTop);
          if (dst > 0 && !reduceMotion() && typeof tl.scrollTo === "function") {
            /* 一段短缓动滑下去，让人看出「轴被带到了此刻」，不是画面突然换了 */
            tl.scrollTo({ top: dst, behavior: "smooth" });
          } else {
            tl.scrollTop = dst;
          }
        } else if (tlPrev >= 0) {
          /* 同一天的重绘（勾待办、关弹窗）：把轴还回人刚才看的地方 */
          tl.scrollTop = tlPrev;
        }
        const pd = planDayDir;
        planDayDir = 0;
        if (pd && typeof tl.animate === "function" && !reduceMotion()) {
          tl.animate(
            [{ opacity: 0, transform: "translateY(" + (pd > 0 ? 12 : -12) + "px)" }, { opacity: 1, transform: "none" }],
            { duration: 250, easing: "cubic-bezier(.2,.8,.2,1)" }
          );
        }
        if (!sameList && !reduceMotion()) {
          const blks = tl.querySelectorAll(".tl-block");
          const bn = Math.min(blks.length, 8);
          for (let bi = 0; bi < bn; bi++) {
            const blk = blks[bi];
            if (typeof blk.animate !== "function") continue;
            blk.animate(
              [
                { opacity: 0, transform: "scaleY(.12)" },
                { opacity: 1, transform: "scaleY(1.03)", offset: 0.7 },
                { opacity: 1, transform: "scaleY(1)" },
              ],
              { duration: 280, delay: bi * 45, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
            );
          }
          const fis = holder.querySelectorAll(".focus-item");
          const fn = Math.min(fis.length, 8);
          for (let fi = 0; fi < fn; fi++) {
            const it = fis[fi];
            if (typeof it.animate !== "function") continue;
            it.animate(
              [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
              { duration: 200, delay: 140 + fi * 30, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
            );
          }
        }
      }
    }
    /* 照片墙：格子按顺序一张张浮上来；图片解码完才显影，不在格子里先闪一块白框 */
    const phGrid = holder.querySelector(".ph-grid");
    if (phGrid) {
      const cells = phGrid.children;
      if (!reduceMotion()) {
        const pn = Math.min(cells.length, 9);
        for (let pi = 0; pi < pn; pi++) {
          const cell = cells[pi];
          if (typeof cell.animate !== "function") continue;
          cell.animate(
            [{ opacity: 0, transform: "translateY(8px) scale(.96)" }, { opacity: 1, transform: "none" }],
            { duration: 240, delay: pi * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      }
      const phImgs = phGrid.querySelectorAll("img");
      for (let pi = 0; pi < phImgs.length; pi++) {
        const im = phImgs[pi];
        if (reduceMotion()) continue;
        if (im.complete && im.naturalWidth) continue;
        im.classList.add("ph-loading");
        const show = function () {
          im.classList.remove("ph-loading");
          im.classList.add("ph-loaded");
        };
        im.addEventListener("load", show, { once: true });
        im.addEventListener("error", show, { once: true });
        /* 懒加载的图要滚到才解码，兜一层超时，别把格子留成一块雾 */
        setTimeout(function () { if (im.complete) show(); }, 900);
      }
    }
    renderSyncBadge();
    if (v === "stats") {
      /* 真机 WebView 在 #view 播 transform 转场时不会提交 canvas 新帧，
         动画收尾后画布仍显示旧空纹理。等转场结束再画，可绕开该合成问题 */
      if (pageAnim && pageAnim.finished) {
        pageAnim.finished
          .then(function () {
            if (V.state.view === "stats") V.drawCharts();
          })
          .catch(function () {
            V.drawCharts();
          });
      } else {
        V.drawCharts();
      }
    }
    /* 日历当日摘要：换了一天（或换了年月周日视图）时，这一天的条目从上往下逐条落定，
       眼睛顺着读下来，而不是一坨同时出现 */
    if (v === "calendar") {
      const dk = String(V.state.calSel || "") + "@" + String(V.state.calMode || "");
      const dRows = holder.querySelectorAll(".ds-items > *");
      if (dk !== lastDayKey && dRows.length && typeof dRows[0].animate === "function" && !reduceMotion()) {
        const dn = Math.min(dRows.length, 6);
        for (let i = 0; i < dn; i++) {
          dRows[i].animate(
            [{ opacity: 0, transform: "translateY(7px)" }, { opacity: 1, transform: "translateY(0)" }],
            { duration: 220, delay: i * 38, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
          );
        }
      }
      lastDayKey = dk;
      /* 换天时整块内容还带一点方向：往后的日期从右边进来，往前的从左边，
         单看逐条落定分不出「往前还是往后」，加上横向这 16px 才读得出时间在走 */
      const dsDir = calDayDir;
      calDayDir = 0;
      const dsBox = holder.querySelector(".ds-items");
      if (dsDir && dsBox && typeof dsBox.animate === "function" && !reduceMotion()) {
        try {
          dsBox.animate(
            [
              { transform: "translate3d(" + (dsDir > 0 ? 16 : -16) + "px,0,0)", opacity: 0.35 },
              { transform: "translate3d(0,0,0)", opacity: 1 },
            ],
            { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }
          );
        } catch (e) {}
      }
    } else {
      calDayDir = 0;
    }
    /* 打卡页进场：一排格子按列点亮，同一列一起亮、相邻列差 24ms，
       像一道斜着扫过去的光；只在这一页真正被打开时播一次，点格子不重播 */
    if (v === "record" && tabKey === "habit" && typeof holder.animate === "function") {
      if (lastHabitSig !== "habit") {
        lastHabitSig = "habit";
        if (!reduceMotion()) {
          const sqs = holder.querySelectorAll(".hb-sq");
          for (let sq = 0; sq < sqs.length; sq++) {
            const ns = sqs[sq].children;
            const nn = Math.min(ns.length, 21);
            for (let ni = 0; ni < nn; ni++) {
              const nd = ns[ni];
              if (typeof nd.animate !== "function") continue;
              nd.animate(
                [{ opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1)" }],
                { duration: 200, delay: (ni % 7) * 24, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
              );
            }
          }
        }
      }
    } else {
      lastHabitSig = "";
    }
    /* 换了屏就从头开始看；同一屏内部重绘才把位置还回去。
       原来是无条件写回，于是从滚到一半的待办切到看板，新页直接落在中段，
       页头和列标题都在屏幕外，看着像「点错了」 */
    if (main) main.scrollTop = sameList ? top : 0;
    /* 列表动效放在滚动位置恢复之后再做：scrollTop 一变，所有行的坐标都变了，
       先量后调才对得上。筛选给了「逐条落定」，其余重绘走「滑行补位」 */
    if (listFlash) {
      const fRows = holder.querySelectorAll(".lsect .sw-row, .lsect .list-task");
      for (let fi = 0; fi < fRows.length && fi < 8; fi++) {
        if (typeof fRows[fi].animate !== "function") continue;
        fRows[fi].animate(
          [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
          { duration: 240, delay: fi * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
        );
      }
    } else if (flipBefore) {
      playRowFlip(flipBefore);
    }
    if (boardBefore) playBoardFlip(boardBefore);
    if (boardCounts) playBoardCounts(boardCounts);
    bindLocal();
    if (V.state.showHistory) loadHistory();
    const sd = U.$("#sideDate");
    if (sd) sd.textContent = U.cnDate(today());
    updatePomoUI();
    if (v === "settings" && App.devices.length) renderDeviceList(App.devices);
  }
  App.render = render;
  App.renderNow = doRender;

  function bindLocal() {
    const q = U.$("#quick-task");
    if (q) {
      q.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && q.value.trim()) {
          Store.add("tasks", { title: q.value.trim(), date: today(), pri: 0, done: false });
          q.value = "";
          setTimeout(function () {
            const again = U.$("#quick-task");
            if (again) again.focus();
          }, 30);
        }
      });
    }
    const search = U.$("#note-search");
    if (search) {
      const applySearch = function () {
        const kw = search.value.trim().toLowerCase();
        V.state.noteSearch = search.value;
        U.$$(".note-card").forEach(function (card) {
          const text = card.getAttribute("data-text") || "";
          card.style.display = !kw || text.indexOf(kw) >= 0 ? "" : "none";
        });
      };
      search.addEventListener("input", applySearch);
      applySearch();
    }
    const remind = U.$("#set-remind");
    if (remind) remind.onchange = function () { Store.setSetting("remind", remind.checked); };
    /* 系统通知这一层：改完立刻重排，关掉时推空计划把已排的闹钟一起撤掉 */
    const sysRemind = U.$("#set-sys-remind");
    if (sysRemind) sysRemind.onchange = function () {
      Store.setSetting("sysRemind", sysRemind.checked);
      syncReminders();
      render();
    };
    /* 声音与震动：换渠道，所以要重排一次，响铃时才走新的那条 */
    const sound = U.$("#set-sound");
    if (sound) sound.onchange = function () {
      Store.setSetting("remindSound", sound.checked);
      syncReminders();
      render();
    };
    const ar = U.$("#set-anniv-remind");
    if (ar) ar.onchange = function () { Store.setSetting("annivRemind", ar.checked); };
    /* 免打扰：开关和起止时间都改的是「哪些计划要静默」，所以都要重排 */
    const dnd = U.$("#set-dnd");
    if (dnd) dnd.onchange = function () {
      Store.setSetting("dndOn", dnd.checked);
      syncReminders();
      render();
    };
    const rm = U.$("#set-reduce-motion");
    if (rm) rm.onchange = function () {
      Store.setSetting("reduceMotion", rm.checked);
      /* 立刻把 CSS 侧的动画开关一起切过去，不用等下一次重绘 */
      applyTheme();
      render();
      UI.toast(rm.checked ? "已关掉界面动效" : "已恢复界面动效", "ok");
    };
    /* 本机自动备份：关掉之后只剩手动「立即备份」 */
    const ab = U.$("#set-auto-backup");
    if (ab) ab.onchange = function () {
      Store.setSetting("autoBackup", ab.checked);
      UI.toast(ab.checked ? "已打开每天自动备份" : "已关掉自动备份", "ok");
    };
    /* 保留份数：改完顺手把现在超出的清掉，不用等下次备份 */
    const bk = U.$("#set-backup-keep");
    if (bk) bk.onchange = function () {
      const n = +bk.value || 7;
      Store.setSetting("backupKeep", n);
      bkPrune(n).then(function () {
        /* 同一屏里两处文案都提到了份数，就地刷新，免得重建整页把滚动位置弹回去 */
        const asub = U.$("#backup-auto-sub");
        if (asub) asub.textContent = "每次打开应用存一份，保留最近 " + n + " 份" + ((App.backupInfo() || {}).kind === "android" ? "；卸载应用时一起清掉" : "");
        const ssub = U.$("#backup-store-sub");
        if (ssub) ssub.textContent = V.backupStoreSub();
        UI.toast("只保留最近 " + n + " 份", "ok");
      });
    };
    /* 免打扰起止：24 小时制两个下拉，改完即存，不再需要「保存」按钮 */
    [].forEach.call(document.querySelectorAll('select[data-dnd]'), function (sel) {
      sel.onchange = function () {
        const side = sel.getAttribute("data-dnd");
        const hEl = U.$("#set-dnd-" + side + "-h");
        const mEl = U.$("#set-dnd-" + side + "-m");
        if (!hEl || !mEl) return;
        Store.setSetting(side === "from" ? "dndFrom" : "dndTo", hEl.value + ":" + mEl.value);
        syncReminders();
        const a = U.$("#set-dnd-from-h").value + ":" + U.$("#set-dnd-from-m").value;
        const b = U.$("#set-dnd-to-h").value + ":" + U.$("#set-dnd-to-m").value;
        UI.toast(a === b ? "起止相同，免打扰不会生效" : "免打扰 " + a + " – " + b, a === b ? "err" : "ok");
      };
    });
    /* 每日收尾：开关与时间 */
    const dailyRev = U.$("#set-daily-review");
    if (dailyRev) dailyRev.onchange = function () {
      Store.setSetting("dailyReview", dailyRev.checked);
      syncReminders();
      render();
    };
    [].forEach.call(document.querySelectorAll('select[data-daily]'), function (sel) {
      sel.onchange = function () {
        const hEl = U.$("#set-daily-h");
        const mEl = U.$("#set-daily-m");
        if (!hEl || !mEl) return;
        Store.setSetting("dailyReviewAt", hEl.value + ":" + mEl.value);
        syncReminders();
        UI.toast("每天 " + hEl.value + ":" + mEl.value + " 提醒收尾", "ok");
      };
    });
    const auto = U.$("#set-autosync");
    if (auto) auto.onchange = function () { Store.setSetting("autoSync", auto.checked); };
    const bgFile = U.$("#set-bg-file");
    if (bgFile) bgFile.onchange = function () {
      const f = bgFile.files && bgFile.files[0];
      if (!f) return;
      if (f.size > 2 * 1024 * 1024) { UI.toast("图片不能超过 2MB", "err"); return; }
      const reader = new FileReader();
      reader.onload = function () {
        Store.setSetting("customBg", reader.result);
        Store.setSetting("bg", "custom");
        applyBg();
        render();
        UI.toast("已设置自定义背景", "ok");
      };
      reader.readAsDataURL(f);
    };
  }

  /* ---------- 表单 ---------- */
  function openForm(opts) {
    /* 连续录入：新建表单里多给一个「再记一笔」，存完就地重开一张空表单 */
    const againBtn = opts.onAgain ? '<button class="btn" data-x="again">' + (opts.againText || "再记一笔") + "</button>" : "";
    /* 顺序固定成 取消 / 再记一笔 / 保存 / 删除：删除放到最右外侧，
       不和「保存」挤在一起，误触也不会顺手点到它 */
    const btns =
      '<button class="btn" data-x="cancel">取消</button>' +
      againBtn +
      '<button class="btn btn-primary" data-x="save">保存</button>' +
      (opts.onDelete ? '<button class="btn btn-danger del" data-x="del">删除</button>' : "");
    const headBtns = opts.headActions
      ? '<div class="modal-act">' +
        '<button class="btn btn-sm" data-x="cancel">取消</button>' +
        (opts.onAgain ? '<button class="btn btn-sm" data-x="again">' + (opts.againText || "再记一笔") + "</button>" : "") +
        '<button class="btn btn-sm btn-primary" data-x="save">保存</button>' +
        (opts.onDelete ? '<button class="btn btn-sm btn-danger del" data-x="del">删除</button>' : "") +
        "</div>"
      : "";
    UI.modal({
      title: opts.title,
      body: opts.body,
      wide: opts.wide,
      cls: "form-modal",
      head: headBtns,
      foot: opts.headActions ? null : btns,
      onMount: function (box, close) {
        U.$('[data-x="cancel"]', box).onclick = close;
        U.$('[data-x="save"]', box).onclick = function () {
          if (opts.onSave(box) !== false) close();
        };
        const del = U.$('[data-x="del"]', box);
        if (del && opts.onDelete) del.onclick = function () { opts.onDelete(close); };
        const ag = U.$('[data-x="again"]', box);
        if (ag && opts.onAgain) {
          ag.onclick = function () {
            if (opts.onSave(box) !== false) {
              close();
              opts.onAgain();
            }
          };
        }
        if (opts.onMount) opts.onMount(box, close);
        /* 展示位置的方块按钮：哪个表单带了 #f-show，这里统一管切换 */
        const spHost = U.$("#f-show", box);
        if (spHost && !spHost.dataset.bound) {
          spHost.dataset.bound = "1";
          spHost.addEventListener("click", function (ev) {
            const b = ev.target.closest ? ev.target.closest(".sp") : null;
            if (b) b.classList.toggle("on");
          });
        }
      },
    });
  }

  const PRI = [
    { v: 0, t: "无" },
    { v: 1, t: "低" },
    { v: 2, t: "中" },
    { v: 3, t: "高" },
  ];

  /* ---------- 展示位置 ----------
     同一条记录可能同时被日历、看板、甘特追，也可能只想留在一处。
     没设过 show 的老记录当全选处理，不会凭空消失。 */
  const SHOW_LABEL = { cal: "日历", board: "看板", gantt: "甘特", stats: "统计" };

  function showField(rec, opts, hint) {
    const has = Array.isArray(rec && rec.show) && rec.show.length;
    const cur = has ? rec.show : opts;
    let s = '<div class="show-pick" id="f-show">';
    opts.forEach(function (k) {
      s += '<button type="button" class="sp' + (cur.indexOf(k) >= 0 ? " on" : "") + '" data-v="' + k + '">' + SHOW_LABEL[k] + "</button>";
    });
    s += "</div>";
    s += '<span class="small muted sp-hint">' + (hint || "点一下切换；至少留一个，全关掉会按全选处理") + "</span>";
    return s;
  }

  function readShow(box, opts) {
    const host = U.$("#f-show", box);
    if (!host) return opts.slice();
    const out = [];
    host.querySelectorAll(".sp").forEach(function (b) {
      if (b.classList.contains("on")) out.push(b.getAttribute("data-v"));
    });
    return out.length ? out : opts.slice();
  }

  const STATUS_OPTS = [
    { v: "todo", t: "待处理" },
    { v: "doing", t: "进行中" },
    { v: "done", t: "已完成" },
  ];

  function LIST_OPTS() {
    const arr = [{ v: "", t: "普通待办（不进清单）" }];
    Store.list("lists").forEach(function (l) {
      arr.push({ v: l.id, t: "放进清单：" + l.name });
    });
    arr.push({ v: "__new__", t: "＋ 新建一张清单，再放进去" });
    return arr;
  }

  /* 每条待办的自定义栏位：存在 tasks 的 extras 里，清单的 fields 记住名字当模板 */
  function extraRowsFor(item, listId0) {
    const rows = [];
    const seen = {};
    if (item && Array.isArray(item.extras)) {
      item.extras.forEach(function (x) {
        if (!x || !x.label) return;
        const lb = String(x.label);
        if (seen[lb]) return;
        seen[lb] = 1;
        rows.push({ label: lb, val: x.val == null ? "" : String(x.val) });
      });
    }
    const lf = V.listById(listId0);
    if (lf && Array.isArray(lf.fields)) {
      lf.fields.forEach(function (lb) {
        if (!lb || seen[lb]) return;
        seen[lb] = 1;
        rows.push({ label: String(lb), val: "" });
      });
    }
    return rows;
  }

  function taskForm(item, initStatus, initList, initDate) {
    const isNew = !item;
    const listId0 = isNew ? initList || "" : item.listId || "";
    const t = item || { title: "", date: initDate || today(), endDate: "", time: "", endTime: "", place: "", pri: 0, note: "", status: initStatus || "todo" };
    const hasLists = Store.list("lists").length > 0;
    let rows = extraRowsFor(item, listId0);
    let adding = false;
    function trow(label, html) {
      return '<div class="trow"><span class="trow-l">' + U.esc(label) + '</span><span class="trow-r">' + html + "</span></div>";
    }
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "基本", on: true,
        body:
          '<div class="trows">' +
          trow(
            "要做的事",
            '<div class="title-line"><input type="text" id="f-title" placeholder="例如：整理本周会议纪要" value="' + U.esc(t.title) + '">' +
              '<button type="button" class="mini-add" data-x="exadd" title="加一栏（单价、重量这类）">＋</button></div>'
          ) +
          '<div class="extras" id="f-extras"></div>' +
          trow(
            "清单",
            '<select id="f-list">' + UI.pick(LIST_OPTS(), listId0) + "</select>" +
              '<input type="text" id="f-newlist" placeholder="新清单叫什么，例如 周末采购" style="display:none;margin-top:6px">' +
              (hasLists ? "" : '<span class="small muted" style="display:block;margin-top:4px">还没有清单。想归类的话，在上面的下拉里选「新建一张清单」。</span>')
          ) +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("优先级", '<select id="f-pri">' + UI.pick(PRI, t.pri) + "</select>") +
          UI.field("开始日期", '<input type="date" id="f-date" value="' + U.esc(t.date || "") + '">') +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("开始时间（可选）", '<input type="time" id="f-time" value="' + U.esc(t.time || "") + '">') +
          UI.field("结束时间（可选）", '<input type="time" id="f-endtime" value="' + U.esc(t.endTime || "") + '">') +
          "</div>" +
          UI.field("地点（可选）", '<input type="text" id="f-place" placeholder="例如：3 号会议室 / 家里" value="' + U.esc(t.place || "") + '">') +
          UI.field("展示在", showField(t, ["cal", "board", "gantt", "stats"])),
      },
      {
        k: "more", t: "更多",
        body:
          '<div class="form-grid">' +
          UI.field("状态（看板列）", '<select id="f-status">' + UI.pick(STATUS_OPTS, V.taskStatus(t)) + "</select>") +
          UI.field("结束日期（可选）", '<input type="date" id="f-enddate" value="' + U.esc(t.endDate || "") + '">') +
          "</div>" +
          UI.field("备注", '<textarea id="f-note" placeholder="补充说明">' + U.esc(t.note || "") + "</textarea>"),
      },
    ]);

    openForm({
      title: isNew ? "新建待办" : "编辑待办",
      onAgain: isNew ? function () { taskForm(null, initStatus, initList, initDate); } : null,
      againText: "再建一条",
      body: body,
      onMount: function (box) {
        const host = U.$("#f-extras", box);
        const selList = U.$("#f-list", box);
        const inNew = U.$("#f-newlist", box);
        function syncNewList() {
          if (!inNew) return;
          const on = selList && selList.value === "__new__";
          inNew.style.display = on ? "block" : "none";
          if (on) setTimeout(function () { inNew.focus(); }, 30);
        }
        if (selList) {
          selList.addEventListener("change", syncNewList);
          syncNewList();
        }
        function draw() {
          host.innerHTML =
            rows
              .map(function (r, i) {
                return (
                  '<div class="extra-row"><span class="ex-label">' + U.esc(r.label) + "</span>" +
                  '<input type="text" class="ex-input" data-i="' + i + '" placeholder="填数值或说明" value="' + U.esc(r.val) + '">' +
                  '<button type="button" class="mini-x" data-x="exdel" data-i="' + i + '" title="删掉这一栏">×</button></div>'
                );
              })
              .join("") +
            (adding
              ? '<div class="extra-row new"><input type="text" class="ex-label-in" placeholder="栏位名称，例如 单价 / 重量">' +
                '<button type="button" class="btn-mini" data-x="exok">确定</button>' +
                '<button type="button" class="mini-x" data-x="excancel" title="取消">×</button></div>'
              : "");
        }
        host.addEventListener("input", function (e) {
          const tg = e.target;
          if (tg && tg.classList && tg.classList.contains("ex-input")) {
            const i = Number(tg.getAttribute("data-i"));
            if (rows[i]) rows[i].val = tg.value;
          }
        });
        host.addEventListener("click", function (e) {
          const b = e.target.closest ? e.target.closest("button") : null;
          if (!b) return;
          const act = b.getAttribute("data-x");
          const i = Number(b.getAttribute("data-i"));
          if (act === "exdel") {
            rows.splice(i, 1);
            draw();
          } else if (act === "excancel") {
            adding = false;
            draw();
          } else if (act === "exok") {
            const inp = U.$(".ex-label-in", host);
            const lb = (inp && inp.value ? inp.value : "").trim();
            if (!lb) { UI.toast("先填栏位名称", "err"); return; }
            if (rows.some(function (r) { return r.label === lb; })) {
              UI.toast("已经有「" + lb + "」这一栏了", "err");
              return;
            }
            rows.push({ label: lb, val: "" });
            adding = false;
            draw();
            const last = U.$('.ex-input[data-i="' + (rows.length - 1) + '"]', host);
            if (last) last.focus();
          }
        });
        U.$('[data-x="exadd"]', box).onclick = function () {
          adding = true;
          draw();
          const inp = U.$(".ex-label-in", host);
          if (inp) inp.focus();
        };
        const sel = U.$("#f-list", box);
        if (sel) {
          sel.onchange = function () {
            rows = extraRowsFor({ extras: rows }, sel.value);
            adding = false;
            draw();
          };
        }
        draw();
      },
      onSave: function (box) {
        const title = U.$("#f-title", box).value.trim();
        if (!title) { UI.toast("标题不能为空", "err"); return false; }
        const date = U.$("#f-date", box).value;
        const endDate = U.$("#f-enddate", box).value;
        if (endDate && (!date || endDate < date)) {
          UI.toast("结束日期不能早于开始日期", "err");
          return false;
        }
        const status = U.$("#f-status", box).value;
        const doneFlag = status === "done";
        const time = U.$("#f-time", box).value;
        const endTime = U.$("#f-endtime", box).value;
        /* 结束时间只在有开始时间时才有意义；两者同填且结束不晚于开始就拦一下 */
        if (endTime && !time) { UI.toast("先填开始时间，再填结束时间", "err"); return false; }
        if (time && endTime && U.hmToMin(endTime) <= U.hmToMin(time)) {
          UI.toast("结束时间要晚于开始时间", "err");
          return false;
        }
        let listSel = U.$("#f-list", box).value || "";
        /* 选了「新建一张清单」：先把清单建出来，再把这条待办挂上去 */
        if (listSel === "__new__") {
          const inp = U.$("#f-newlist", box);
          const nm = (inp && inp.value ? inp.value : "").trim();
          if (!nm) { UI.toast("给新清单起个名字，或者改选「普通待办」", "err"); return false; }
          const rec = Store.add("lists", { name: nm, color: "accent", fields: [] });
          listSel = rec && rec.id ? rec.id : "";
        }
        const extras = rows
          .filter(function (r) { return r.label && String(r.val || "").trim(); })
          .map(function (r) { return { label: r.label, val: String(r.val).trim() }; });
        const data = {
          title: title,
          date: date,
          endDate: endDate || "",
          time: time,
          endTime: endTime || "",
          place: (U.$("#f-place", box).value || "").trim(),
          pri: Number(U.$("#f-pri", box).value) || 0,
          note: U.$("#f-note", box).value.trim(),
          listId: listSel,
          extras: extras,
          show: readShow(box, ["cal", "board", "gantt", "stats"]),
          status: status,
          done: doneFlag,
          doneAt: doneFlag ? (item && item.done && item.doneAt ? item.doneAt : Date.now()) : 0,
        };
        if (isNew) Store.add("tasks", data);
        else Store.update("tasks", item.id, data);
        if (listSel) {
          const lf = V.listById(listSel);
          if (lf) {
            const old = (lf.fields || []).slice();
            let changed = false;
            rows.forEach(function (r) {
              if (r.label && old.indexOf(r.label) === -1) { old.push(r.label); changed = true; }
            });
            if (changed) Store.update("lists", listSel, { fields: old });
          }
        }
        UI.toast(isNew ? "已添加待办" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("tasks", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  function listForm(item) {
    const isNew = !item;
    const l = item || { name: "", color: "accent", fields: [] };
    const flds = Array.isArray(l.fields) ? l.fields.slice() : [];
    const rcOld = l.rc || {};
    let cols = Array.isArray(rcOld.cols)
      ? rcOld.cols.map(function (c) { return { name: String((c && c.name) || ""), src: String((c && c.src) || "") }; })
      : [];
    function rcv(k) {
      return rcOld[k] == null ? "" : String(rcOld[k]);
    }
    function colChip(c) {
      return (
        '<span class="hdchip" data-src="' + U.esc(c.src || c.name) + '">' +
        '<input type="text" class="rc-col-name" placeholder="列名" value="' + U.esc(c.name) + '">' +
        '<button type="button" class="mini-x" data-x="coldel" title="删掉这一列表头">×</button>' +
        "</span>"
      );
    }

    /* 卡片里的物品预览与合计（新建时没有物品，只显示提示） */
    const listTasks = isNew
      ? []
      : Store.list("tasks").filter(function (t) { return t.listId === l.id && !t.deleted; });
    function isTitleCol(n) { return n === "品名" || n === "名称" || n === "标题"; }
    function isIdxCol(n) { return n === "序号"; }
    function isSubCol(n) { return n === "小计" || n === "金额"; }
    function exVal(t, name) {
      const arr = t.extras || [];
      for (let i = 0; i < arr.length; i++) {
        const x = arr[i];
        if (x && x.label && String(x.label).trim() === String(name).trim()) return x.val == null ? "" : String(x.val);
      }
      for (let j = 0; j < arr.length; j++) {
        const y = arr[j];
        if (y && y.label && String(y.label).length >= 2 && String(name).length >= 2 && String(y.label).indexOf(String(name)) >= 0) {
          return y.val == null ? "" : String(y.val);
        }
      }
      return "";
    }
    function numOf2(s) {
      const m = String(s == null ? "" : s).replace(/,/g, "").match(/-?\d+(\.\d+)?/);
      return m ? Number(m[0]) : null;
    }
    function fmt22(n) {
      return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) : "";
    }
    function cellOf(t, name, i) {
      if (isIdxCol(name)) return String(i + 1);
      if (isTitleCol(name)) return t.title;
      if (isSubCol(name)) {
        const p = numOf2(exVal(t, "单价"));
        const q = numOf2(exVal(t, "数量"));
        if (p == null) return "—";
        return fmt22(p * (q == null ? 1 : q));
      }
      const v = exVal(t, name);
      return v || "—";
    }
    function previewHtml(names) {
      const use = names.length ? names : ["品名"];
      if (!listTasks.length) {
        return {
          items: '<div class="ncard-empty">还没有物品。清单建好以后，一条待办就是这张表里的一行。</div>',
          sum: '<div class="ncard-empty">暂无可统计的数字</div>',
        };
      }
      let rows = "";
      listTasks.forEach(function (t, i) {
        rows += '<div class="nrow" style="grid-template-columns:repeat(' + use.length + ',minmax(0,1fr))">';
        use.forEach(function (n) {
          rows += "<span>" + U.esc(cellOf(t, n, i)) + "</span>";
        });
        rows += "</div>";
      });
      const parts = [];
      use.forEach(function (n) {
        if (isTitleCol(n) || isIdxCol(n)) return;
        const nums = listTasks
          .map(function (t) { return numOf2(cellOf(t, n, 0)); })
          .filter(function (v) { return v != null; });
        if (nums.length && nums.length === listTasks.length) {
          parts.push("<span>" + U.esc(n) + "：" + fmt22(nums.reduce(function (a, b) { return a + b; }, 0)) + "</span>");
        }
      });
      parts.push("<span>件数：" + fmt22(listTasks.length) + "</span>");
      return { items: rows, sum: '<div class="nsum">' + parts.join("") + "</div>" };
    }
    const initNames = cols.map(function (c) { return c.name; }).filter(Boolean);
    const pv = previewHtml(initNames);
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "清单", on: true,
        body:
          '<div class="ncard">' +
          '<div class="ncard-head"><input type="text" id="f-lname" class="ncard-name" placeholder="清单名称，如 食材" value="' + U.esc(l.name) + '">' +
          '<div class="ncard-meta">' + U.cnDate(U.todayStr()) + " " + U.weekdayFull(U.todayStr()) + " · " + listTasks.length + " 条</div></div>" +
          '<div class="ncard-hr"></div>' +
          '<div class="ncard-bar">' +
          '<div id="rc-cols" class="hdwrap">' +
          (cols.length ? cols.map(colChip).join("") : '<span class="hd-note">还没加表头，点右边「＋ 增加」加一列，例如 单价、数量</span>') +
          "</div>" +
          '<button type="button" class="btn btn-sm" data-x="coladd">＋ 增加</button>' +
          "</div>" +
          '<div class="ncard-hr"></div>' +
          '<div class="ncard-items" id="ncard-items">' + pv.items + "</div>" +
          '<div class="ncard-hr"></div>' +
          '<div id="ncard-sum">' + pv.sum + "</div>" +
          "</div>",
      },
      {
        k: "more", t: "更多",
        body:
          '<div class="form-grid">' +
          UI.field("颜色", U.colorPicker("f-lcolor", l.color), "wide") +
          UI.field("单价取哪一栏", '<input type="text" id="rc-pf" placeholder="默认按「单价」找" value="' + U.esc(rcv("pf")) + '">') +
          "</div>" +
          UI.field("存为模版", '<label class="switch"><input type="checkbox" id="f-ltmpl" ' + (l.tmpl ? "checked" : "") + '><span class="small muted">存为模版，以后一键复制一份新的</span></label>') +
          '<p class="small muted">清单只用来分组，里面的待办还是同一批，照常出现在今天、看板、甘特图和同步里。</p>',
      },
    ]);

    openForm({
      title: isNew ? "新建清单" : "编辑清单",
      body: body,
      onMount: function (box) {
        function namesNow() {
          return Array.prototype.slice
            .call(box.querySelectorAll("#rc-cols .rc-col-name"))
            .map(function (i) { return i.value.trim(); })
            .filter(Boolean);
        }
        function refresh() {
          const p = previewHtml(namesNow());
          const it = U.$("#ncard-items", box);
          const sm = U.$("#ncard-sum", box);
          if (it) it.innerHTML = p.items;
          if (sm) sm.innerHTML = p.sum;
        }
        box.addEventListener("input", function (e) {
          if (e.target && e.target.classList && e.target.classList.contains("rc-col-name")) refresh();
        });
        box.addEventListener("click", function (e) {
          if (!e.target.closest) return;
          const colAdd = e.target.closest('[data-x="coladd"]');
          if (colAdd) {
            const box2 = U.$("#rc-cols", box);
            if (box2) {
              const note = box2.querySelector(".hd-note");
              if (note) note.remove();
              box2.insertAdjacentHTML("beforeend", colChip({ name: "", src: "" }));
              const chips = box2.querySelectorAll(".hdchip");
              const last = chips[chips.length - 1];
              if (last) last.querySelector(".rc-col-name").focus();
              refresh();
            }
            return;
          }
          const del = e.target.closest('[data-x="coldel"]');
          if (del) {
            const chip = del.closest(".hdchip");
            if (chip) chip.remove();
            const box2 = U.$("#rc-cols", box);
            if (box2 && !box2.querySelector(".hdchip")) {
              box2.innerHTML = '<span class="hd-note">还没加表头，点右边「＋ 增加」加一列，例如 单价、数量</span>';
            }
            refresh();
            return;
          }
        });
      },
      onSave: function (box) {
        const name = U.$("#f-lname", box).value.trim();
        if (!name) { UI.toast("清单名称不能为空", "err"); return false; }
        const clash = Store.list("lists").find(function (x) {
          return x.name === name && (!item || x.id !== item.id);
        });
        if (clash) { UI.toast("已经有同名清单了", "err"); return false; }
        /* 没在前台编辑的小票字段（抬头、汇总名等）原样保留 */
        const rc = {};
        Object.keys(rcOld).forEach(function (k) {
          if (k !== "cols") rc[k] = rcOld[k];
        });
        const pfEl = U.$("#rc-pf", box);
        const pfv = pfEl ? pfEl.value.trim() : "";
        if (pfv) rc.pf = pfv;
        else delete rc.pf;
        const chips = Array.prototype.slice.call(box.querySelectorAll("#rc-cols .hdchip"));
        const colsOut = [];
        chips.forEach(function (ch) {
          const el = ch.querySelector(".rc-col-name");
          const n = el ? el.value.trim() : "";
          if (!n) return;
          const orig = ch.getAttribute("data-src") || "";
          colsOut.push({ name: n, src: orig && orig === n ? orig : n });
        });
        if (colsOut.length) rc.cols = colsOut;
        /* 表头里能当栏位的那些名字，同步成清单栏位，待办弹窗才会给这几格 */
        if (colsOut.length) {
          colsOut.forEach(function (c) {
            if (isTitleCol(c.name) || isIdxCol(c.name) || isSubCol(c.name)) return;
            if (flds.indexOf(c.name) < 0) flds.push(c.name);
          });
        }
        const data = { name: name, color: U.$("#f-lcolor", box).value, fields: flds.slice(), rc: rc };
        const tmc = U.$("#f-ltmpl", box);
        if (tmc) data.tmpl = !!tmc.checked;
        if (isNew) {
          const rec = Store.add("lists", data);
          V.state.taskList = rec.id;
          V.state.taskOpenList = rec.id;
          V.state.taskTab = "lists";
          V.state.view = "record";
          V.state.recTab = "todo";
        } else {
          Store.update("lists", item.id, data);
        }
        UI.toast(isNew ? "已新建清单" : "已保存", "ok");
      },
      onDelete: isNew
        ? null
        : function (close) {
            UI.confirm('删除清单「' + l.name + "」？里面的待办会变成未归类，不会被删除。", "删除").then(function (ok) {
              if (!ok) return;
              Store.list("tasks").forEach(function (t) {
                if (t.listId === l.id) Store.update("tasks", t.id, { listId: "" });
              });
              Store.remove("lists", l.id);
              if (V.state.taskList === l.id) V.state.taskList = "";
              if (V.state.taskOpenList === l.id) V.state.taskOpenList = "";
              close();
              UI.toast("已删除清单", "ok");
            });
          },
    });
  }

  /* ---------- 清单模版：用一张模版复制出新清单 ---------- */
  function useTmpl(id) {
    const lf = Store.find("lists", id);
    if (!lf) { UI.toast("这张模版已经不在了", "err"); return; }
    const src = Store.list("tasks").filter(function (t) {
      return t.listId === lf.id && !t.deleted;
    });
    const rec = Store.add("lists", {
      name: lf.name + " " + U.shortDate(U.todayStr()),
      color: lf.color || "accent",
      fields: (lf.fields || []).slice(),
      rc: lf.rc || {},
      tmpl: false,
    });
    src.forEach(function (t) {
      Store.add("tasks", {
        title: t.title,
        date: "",
        endDate: "",
        time: "",
        pri: t.pri || 0,
        note: t.note || "",
        listId: rec.id,
        extras: (t.extras || []).slice(),
        status: "todo",
        done: false,
        doneAt: 0,
      });
    });
    V.state.taskOpenList = rec.id;
    V.state.taskList = rec.id;
    V.state.taskTab = "lists";
    V.state.view = "record";
    V.state.recTab = "todo";
    render();
    UI.toast(src.length ? "已按模版新建，复制了 " + src.length + " 条" : "已按模版新建清单", "ok");
  }

  /* ---------- 清单导入 / 导出 ---------- */
  function ensureList(name, color) {
    const n = String(name || "").trim();
    if (!n) return "";
    const found = Store.list("lists").find(function (l) {
      return l.name === n;
    });
    if (found) return found.id;
    return Store.add("lists", { name: n, color: color || "accent" }).id;
  }

  function stripListLine(s) {
    let x = String(s).replace(/\u00a0/g, " ").trim();
    x = x.replace(/^[-*•·]+\s*/, "");
    x = x.replace(/^\[\s*[xX✓]?\s*\]\s*/, "");
    x = x.replace(/^\d+\s*[.、)）]\s*/, "");
    x = x.replace(/^#+\s*/, "");
    return x.trim();
  }

  function exportListFile() {
    const lf = V.state.taskList || "";
    const cur = lf && lf !== "none" ? V.listById(lf) : null;
    if (lf && lf !== "none" && !cur) { UI.toast("这个清单已经不在了", "err"); return; }
    const name = lf === "none" ? "未归类" : cur ? cur.name : "全部待办";
    const tasks = Store.list("tasks")
      .filter(function (t) {
        if (lf === "none") return !V.taskListId(t);
        if (lf) return V.taskListId(t) === lf;
        return true;
      })
      .map(function (t) {
        return {
          title: t.title,
          date: t.date || "",
          endDate: t.endDate || "",
          time: t.time || "",
          pri: t.pri || 0,
          note: t.note || "",
          extras: (t.extras || []).filter(function (x) { return x && x.label; }).map(function (x) {
            return { label: String(x.label), val: x.val == null ? "" : String(x.val) };
          }),
          status: V.taskStatus(t),
          done: !!t.done,
        };
      });
    const payload = {
      type: "timebook-list",
      version: 1,
      list: {
        name: name,
        color: (cur && cur.color) || "accent",
        fields: ((cur && cur.fields) || []).slice(),
        rc: (cur && cur.rc) || {},
      },
      exportedAt: new Date().toISOString(),
      count: tasks.length,
      tasks: tasks,
    };
    U.downloadText("清单-" + name + "-" + today() + ".json", JSON.stringify(payload, null, 2));
    UI.toast("已导出 " + tasks.length + " 条：" + name, "ok", 3000);
  }

  function importListText(text, nameHint) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (e) {
      data = null;
    }
    /* 现在没有「先选中清单再导入」的入口：按文件里的清单名合并或新建 */
    const lf = "";
    let targetId = "";
    let targetName = "";
    let added = 0;

    if (data && data.type === "timebook-list" && Array.isArray(data.tasks)) {
      const fname = (data.list && data.list.name) || nameHint || "导入清单";
      targetId = lf && lf !== "none" ? lf : ensureList(fname, data.list && data.list.color);
      targetName = (V.listById(targetId) || {}).name || fname;
      const inFlds = data.list && Array.isArray(data.list.fields) ? data.list.fields : [];
      if (targetId && inFlds.length) {
        const tgt = V.listById(targetId);
        if (tgt) {
          const old = (tgt.fields || []).slice();
          let changed = false;
          inFlds.forEach(function (f) {
            if (f && old.indexOf(String(f)) === -1) { old.push(String(f)); changed = true; }
          });
          if (changed) Store.update("lists", targetId, { fields: old });
        }
      }
      const inRc = (data.list && data.list.rc) || null;
      if (inRc && targetId) {
        const tgt = V.listById(targetId);
        if (tgt && !(tgt.rc && Object.keys(tgt.rc).length)) Store.update("lists", targetId, { rc: inRc });
      }
      data.tasks.forEach(function (t) {
        if (!t || !t.title) return;
        const ex = Array.isArray(t.extras)
          ? t.extras
              .filter(function (x) { return x && x.label; })
              .map(function (x) { return { label: String(x.label), val: String(x.val == null ? "" : x.val) }; })
          : [];
        Store.add("tasks", {
          title: String(t.title).trim(),
          date: t.date || today(),
          endDate: t.endDate || "",
          time: t.time || "",
          pri: Number(t.pri) || 0,
          note: t.note || "",
          status: t.status === "doing" || t.status === "done" ? t.status : "todo",
          done: !!t.done,
          listId: targetId,
          extras: ex,
        });
        added++;
      });
    } else {
      const lines = String(text)
        .split(/\r?\n/)
        .map(stripListLine)
        .filter(function (x) { return x; });
      if (lf && lf !== "none") {
        targetId = lf;
        targetName = (V.listById(lf) || {}).name || "";
      } else {
        targetId = "";
        targetName = "未归类";
      }
      lines.forEach(function (x) {
        Store.add("tasks", {
          title: x,
          date: today(),
          endDate: "",
          time: "",
          pri: 0,
          note: "",
          status: "todo",
          done: false,
          listId: targetId,
        });
        added++;
      });
    }

    if (!added) { UI.toast("文件里没有可导入的条目", "err"); return; }
    V.state.taskList = "";
    V.state.receipt = false;
    V.state.taskTab = targetId ? "lists" : "tasks";
    V.state.view = "record";
    V.state.recTab = "todo";
    V.state.taskFilter = "all";
    UI.toast("已导入 " + added + " 条到「" + (targetName || "未归类") + "」", "ok", 3200);
  }

  function COLORS_A() {
    /* 与全站统一 20 色板同源，只把字段名换成遗留调用点用的 v/t */
    return U.PALETTE.map(function (p) { return { v: p.k, t: p.t }; });
  }

  function noteForm(item) {
    const isNew = !item;
    const n = item || { title: "", content: "", tags: [], pinned: false };
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "正文", on: true,
        body:
          UI.field("标题", '<input type="text" id="f-title" placeholder="给这条记事一个名字" value="' + U.esc(n.title) + '">') +
          UI.field("内容", '<textarea id="f-content" style="min-height:200px" placeholder="写点什么……">' + U.esc(n.content || "") + "</textarea>"),
      },
      {
        k: "more", t: "标签",
        body:
          '<div class="form-grid">' +
          UI.field("标签（用逗号分隔）", '<input type="text" id="f-tags" placeholder="工作, 想法" value="' + U.esc((n.tags || []).join(", ")) + '">') +
          UI.field("置顶", '<label class="switch"><input type="checkbox" id="f-pin" ' + (n.pinned ? "checked" : "") + '><span class="small muted">置顶显示</span></label>') +
          "</div>",
      },
    ]);

    openForm({
      title: isNew ? "写一条记事" : "编辑记事",
      body: body,
      wide: true,
      onSave: function (box) {
        const title = U.$("#f-title", box).value.trim();
        const content = U.$("#f-content", box).value;
        if (!title && !content.trim()) { UI.toast("标题和内容不能都为空", "err"); return false; }
        const tags = U.$("#f-tags", box).value.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
        const data = { title: title || "无标题", content: content, tags: tags, pinned: U.$("#f-pin", box).checked };
        if (isNew) Store.add("notes", data);
        else Store.update("notes", item.id, data);
        UI.toast(isNew ? "已保存记事" : "已更新", "ok");
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("notes", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  function annivForm(item) {
    const isNew = !item;
    const a = item || { title: "", date: today(), mode: "down", yearly: true, color: "accent", note: "" };
    const MODES = [
      { v: "down", t: "倒数（还有多少天）" },
      { v: "up", t: "正数（已经过了多少天）" },
    ];
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "基本", on: true,
        body:
          UI.field("纪念日名称", '<input type="text" id="f-title" placeholder="例如：结婚纪念日 / 项目启动日" value="' + U.esc(a.title) + '">') +
          '<div class="form-grid">' +
          UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(a.date || "") + '">') +
          UI.field("显示方式", '<select id="f-mode">' + UI.pick(MODES, a.mode) + "</select>") +
          UI.field("每年重复", '<label class="switch"><input type="checkbox" id="f-yearly" ' + (a.yearly ? "checked" : "") + '><span class="small muted">按年循环提醒</span></label>') +
          UI.field("农历循环", '<label class="switch"><input type="checkbox" id="f-lunar" ' + (a.lunar ? "checked" : "") + '><span class="small muted">按农历月日走，需同时开每年重复</span></label>') +
          "</div>",
      },
      { k: "clr", t: "颜色", body: UI.field("颜色", U.colorPicker("f-color", a.color), "wide") },
      { k: "more", t: "更多", body: UI.field("备注", '<input type="text" id="f-note" value="' + U.esc(a.note || "") + '">') },
    ]);

    openForm({
      title: isNew ? "添加纪念日" : "编辑纪念日",
      onAgain: isNew ? function () { annivForm(null); } : null,
      againText: "再建一个",
      body: body,
      /* 农历只在每年循环下才有意义，勾上农历就顺手把每年重复勾上，避免静默失效 */
      onMount: function (box) {
        const yearly = box.querySelector("#f-yearly");
        const lunar = box.querySelector("#f-lunar");
        if (!yearly || !lunar) return;
        lunar.addEventListener("change", function () {
          if (lunar.checked) yearly.checked = true;
        });
        yearly.addEventListener("change", function () {
          if (!yearly.checked) lunar.checked = false;
        });
      },
      onSave: function (box) {
        const title = U.$("#f-title", box).value.trim();
        const date = U.$("#f-date", box).value;
        if (!title) { UI.toast("名称不能为空", "err"); return false; }
        if (!date) { UI.toast("请选择日期", "err"); return false; }
        const yearlyOn = U.$("#f-yearly", box).checked;
        let lunarOn = U.$("#f-lunar", box).checked;
        if (lunarOn && !yearlyOn) {
          lunarOn = false;
          UI.toast("农历需要每年循环，已按公历保存", "err");
        }
        const data = {
          title: title,
          date: date,
          mode: U.$("#f-mode", box).value,
          yearly: yearlyOn,
          lunar: lunarOn,
          color: U.$("#f-color", box).value,
          note: U.$("#f-note", box).value.trim(),
        };
        let newId = null;
        if (isNew) {
          const rec = Store.add("anniv", data);
          newId = rec && rec.id;
        } else {
          Store.update("anniv", item.id, data);
          newId = item.id;
        }
        UI.toast(isNew ? "已添加纪念日" : "已保存", "ok");
        /* 新条目按天数排序可能落到屏幕外，保存后把它滚进视野并闪一下 */
        if (newId) {
          setTimeout(function () {
            const card = document.querySelector('.anniv-card[data-id="' + newId + '"]');
            if (!card) return;
            card.scrollIntoView({ block: "center", behavior: "smooth" });
            card.classList.add("flash");
            setTimeout(function () { card.classList.remove("flash"); }, 1400);
          }, 280);
        }
      },
      onDelete: isNew ? null : function (close) {
        Store.remove("anniv", item.id);
        close();
        UI.toast("已删除");
      },
    });
  }

  /* ---------- 账本表单 ---------- */
  const LEDGER_CATS = {
    expense: ["餐饮", "购物", "居家", "交通", "通讯", "娱乐", "人情", "医疗", "教育", "旅行", "其他"],
    income: ["工资", "兼职", "红包", "退款", "投资收益", "其他"],
  };
  const ACCOUNT_OPTS = [
    { v: "cash", t: "现金" }, { v: "bank", t: "银行卡" }, { v: "alipay", t: "支付宝" },
    { v: "wechat", t: "微信" }, { v: "credit", t: "信用卡" }, { v: "invest", t: "投资账户" }, { v: "other", t: "其他" },
  ];
  const INVEST_OPTS = [
    { v: "stock", t: "股票" }, { v: "fund", t: "基金" }, { v: "crypto", t: "加密资产" }, { v: "other", t: "其他" },
  ];

  function accountSelectHTML(selected) {
    const arr = [{ v: "", t: "未分配" }].concat(Store.list("accounts").map(a => ({ v: a.id, t: a.name })));
    return UI.pick(arr, selected || "");
  }

  function txnForm(item, dateStr) {
    const isNew = !item;
    /* 预填：新建时沿用上一条流水的类型与分类，少点一次下拉 */
    let prev = null;
    if (isNew) {
      const all = Store.list("txns");
      if (all.length) {
        prev = all.slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); }).pop();
      }
    }
    const defDir = prev && prev.dir ? prev.dir : "expense";
    const defCat = prev && prev.category && (LEDGER_CATS[defDir] || []).indexOf(prev.category) >= 0 ? prev.category : (defDir === "income" ? "工资" : "餐饮");
    const t = item || { date: dateStr || today(), dir: defDir, amount: "", category: defCat, accountId: "", note: "" };
    const cats = LEDGER_CATS[t.dir] || LEDGER_CATS.expense;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const micBtn = SR ? '<button type="button" class="btn btn-sm" id="f-mic">🎤 语音记账</button>' : "";
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "记账", on: true,
        body:
          '<div class="form-grid">' +
          UI.field("类型", '<select id="f-dir">' + UI.pick([{ v: "expense", t: "支出" }, { v: "income", t: "收入" }], t.dir) + "</select>") +
          UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(t.date || "") + '">') +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("金额", '<input type="number" id="f-amount" step="0.01" min="0" placeholder="0.00" value="' + U.esc(t.amount) + '">') +
          UI.field("分类", '<select id="f-category">' + UI.pick(cats, t.category) + "</select>") +
          UI.field("账户", '<select id="f-account">' + accountSelectHTML(t.accountId) + "</select>") +
          "</div>",
      },
      {
        k: "more", t: "更多",
        body:
          UI.field("备注" + (micBtn ? " " + micBtn : ""), '<input type="text" id="f-note" placeholder="例如：午餐 / 地铁票" value="' + U.esc(t.note || "") + '">') +
          UI.field("展示在", showField(t, ["cal", "stats"], "日历里进当天账本，统计里算进收支图表；内部转账这类不想进图表的，就把「统计」点掉")),
      },
    ]);

    openForm({
      title: isNew ? "记一笔" : "编辑流水",
      onAgain: isNew ? function () { txnForm(null, dateStr); } : null,
      body: body,
      onMount: function (box) {
        const dirSel = U.$("#f-dir", box), catSel = U.$("#f-category", box);
        dirSel.onchange = function () {
          const list = LEDGER_CATS[dirSel.value] || LEDGER_CATS.expense;
          catSel.innerHTML = UI.pick(list, list.indexOf(catSel.value) >= 0 ? catSel.value : list[0]);
        };
        const mic = U.$("#f-mic", box);
        if (mic) mic.onclick = function () {
          const rec = new SR();
          rec.lang = "zh-CN";
          rec.interimResults = false;
          rec.onresult = function (ev) {
            const text = ev.results[0][0].transcript || "";
            U.$("#f-note", box).value = text;
            const m = text.match(/\d+(\.\d+)?/);
            if (m) U.$("#f-amount", box).value = m[0];
          };
          rec.onerror = function () { UI.toast("语音识别不可用，请手动录入", "err"); };
          rec.start();
          UI.toast("正在听…");
        };
      },
      onSave: function (box) {
        const amount = parseFloat(U.$("#f-amount", box).value);
        if (!amount || amount <= 0) { UI.toast("请输入正确金额", "err"); return false; }
        const data = {
          date: U.$("#f-date", box).value,
          dir: U.$("#f-dir", box).value,
          amount: Math.round(amount * 100) / 100,
          category: U.$("#f-category", box).value,
          accountId: U.$("#f-account", box).value,
          note: U.$("#f-note", box).value.trim(),
          show: readShow(box, ["cal", "stats"]),
        };
        if (!data.date) { UI.toast("请选择日期", "err"); return false; }
        if (isNew) Store.add("txns", data); else Store.update("txns", item.id, data);
        UI.toast(isNew ? "已记账" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) { Store.remove("txns", item.id); close(); UI.toast("已删除"); },
    });
  }

  function giftForm(item) {
    const isNew = !item;
    const g = item || { date: today(), dir: "give", person: "", amount: "", occasion: "", accountId: "", note: "", repaid: false };
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "基本", on: true,
        body:
          '<div class="form-grid">' +
          UI.field("方向", '<select id="f-dir">' + UI.pick([{ v: "give", t: "我送出" }, { v: "receive", t: "我收到" }], g.dir) + "</select>") +
          UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(g.date || "") + '">') +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("对象", '<input type="text" id="f-person" placeholder="姓名 / 称谓" value="' + U.esc(g.person) + '">') +
          UI.field("金额", '<input type="number" id="f-amount" step="0.01" min="0" value="' + U.esc(g.amount) + '">') +
          "</div>" +
          UI.field("事由", '<input type="text" id="f-occasion" placeholder="婚礼 / 生日 / 借款" value="' + U.esc(g.occasion || "") + '">'),
      },
      {
        k: "more", t: "更多",
        body:
          UI.field("账户", '<select id="f-account">' + accountSelectHTML(g.accountId) + "</select>") +
          UI.field("备注", '<input type="text" id="f-note" value="' + U.esc(g.note || "") + '">') +
          UI.field("是否结清", '<label class="switch"><input type="checkbox" id="f-repaid" ' + (g.repaid ? "checked" : "") + '><span class="small muted">已回礼 / 已归还</span></label>'),
      },
    ]);
    openForm({
      title: isNew ? "记人情" : "编辑人情",
      onAgain: isNew ? function () { giftForm(null); } : null,
      body: body,
      onSave: function (box) {
        const person = U.$("#f-person", box).value.trim();
        const amount = parseFloat(U.$("#f-amount", box).value);
        if (!person) { UI.toast("请填写对象", "err"); return false; }
        if (!amount || amount <= 0) { UI.toast("请输入正确金额", "err"); return false; }
        const data = {
          date: U.$("#f-date", box).value, dir: U.$("#f-dir", box).value, person: person,
          amount: Math.round(amount * 100) / 100, occasion: U.$("#f-occasion", box).value.trim(),
          accountId: U.$("#f-account", box).value, note: U.$("#f-note", box).value.trim(),
          repaid: U.$("#f-repaid", box).checked,
        };
        if (isNew) Store.add("gifts", data); else Store.update("gifts", item.id, data);
        UI.toast(isNew ? "已记录人情" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) { Store.remove("gifts", item.id); close(); UI.toast("已删除"); },
    });
  }

  function accountForm(item) {
    const isNew = !item;
    const a = item || { name: "", type: "cash", opening: "", note: "" };
    const body =
      '<div class="form-grid">' +
      UI.field("账户名称", '<input type="text" id="f-name" placeholder="例如：工行储蓄卡 / 支付宝" value="' + U.esc(a.name) + '">') +
      UI.field("类型", '<select id="f-type">' + UI.pick(ACCOUNT_OPTS, a.type) + "</select>") +
      UI.field("期初余额", '<input type="number" id="f-opening" step="0.01" value="' + U.esc(a.opening) + '">') +
      "</div>" +
      UI.field("备注", '<input type="text" id="f-note" value="' + U.esc(a.note || "") + '">');
    openForm({
      title: isNew ? "新账户" : "编辑账户",
      body: body,
      onSave: function (box) {
        const name = U.$("#f-name", box).value.trim();
        if (!name) { UI.toast("请填写账户名称", "err"); return false; }
        const data = { name: name, type: U.$("#f-type", box).value, opening: parseFloat(U.$("#f-opening", box).value) || 0, note: U.$("#f-note", box).value.trim() };
        if (isNew) Store.add("accounts", data); else Store.update("accounts", item.id, data);
        UI.toast(isNew ? "已创建账户" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) { Store.remove("accounts", item.id); close(); UI.toast("已删除"); },
    });
  }

  function investForm(item) {
    const isNew = !item;
    const r = item || { date: today(), name: "", code: "", type: "stock", side: "buy", shares: "", price: "", fee: "", accountId: "", note: "" };
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "基本", on: true,
        body:
          '<div class="form-grid">' +
          UI.field("日期", '<input type="date" id="f-date" value="' + U.esc(r.date || "") + '">') +
          UI.field("方向", '<select id="f-side">' + UI.pick([{ v: "buy", t: "买入" }, { v: "sell", t: "卖出" }], r.side) + "</select>") +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("品种名称", '<input type="text" id="f-name" placeholder="例如：沪深300指数基金" value="' + U.esc(r.name) + '">') +
          UI.field("类型", '<select id="f-type">' + UI.pick(INVEST_OPTS, r.type) + "</select>") +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("份额 / 数量", '<input type="number" id="f-shares" step="0.0001" min="0" value="' + U.esc(r.shares) + '">') +
          UI.field("单价", '<input type="number" id="f-price" step="0.0001" min="0" value="' + U.esc(r.price) + '">') +
          "</div>",
      },
      {
        k: "more", t: "更多",
        body:
          '<div class="form-grid">' +
          UI.field("代码", '<input type="text" id="f-code" value="' + U.esc(r.code || "") + '">') +
          UI.field("手续费", '<input type="number" id="f-fee" step="0.01" min="0" value="' + U.esc(r.fee || 0) + '">') +
          "</div>" +
          UI.field("账户", '<select id="f-account">' + accountSelectHTML(r.accountId) + "</select>") +
          UI.field("备注", '<input type="text" id="f-note" value="' + U.esc(r.note || "") + '">'),
      },
    ]);
    openForm({
      title: isNew ? "记买卖" : "编辑交易",
      onAgain: isNew ? function () { investForm(null); } : null,
      body: body,
      onSave: function (box) {
        const name = U.$("#f-name", box).value.trim();
        const shares = parseFloat(U.$("#f-shares", box).value);
        const price = parseFloat(U.$("#f-price", box).value);
        if (!name) { UI.toast("请填写品种名称", "err"); return false; }
        if (!shares || shares <= 0) { UI.toast("请输入正确份额", "err"); return false; }
        if (!(price >= 0)) { UI.toast("请输入正确单价", "err"); return false; }
        const data = {
          date: U.$("#f-date", box).value, name: name, code: U.$("#f-code", box).value.trim(),
          type: U.$("#f-type", box).value, side: U.$("#f-side", box).value, shares: shares, price: price,
          fee: parseFloat(U.$("#f-fee", box).value) || 0, accountId: U.$("#f-account", box).value, note: U.$("#f-note", box).value.trim(),
        };
        if (isNew) Store.add("invests", data); else Store.update("invests", item.id, data);
        UI.toast(isNew ? "已记录交易" : "已保存", "ok");
      },
      onDelete: isNew ? null : function (close) { Store.remove("invests", item.id); close(); UI.toast("已删除"); },
    });
  }

  function budgetForm(cat) {
    const month = V.state.ledgerMonth || today().slice(0, 7);
    const exist = Store.list("budgets").find(b => b.month === month && b.category === cat);
    const limit = exist ? exist.limit : "";
    const body =
      '<div class="form-grid">' +
      UI.field("月份", '<input type="month" id="f-month" value="' + month + '">') +
      UI.field("分类", '<input type="text" id="f-category" value="' + U.esc(cat) + '" readonly>') +
      UI.field("月度预算", '<input type="number" id="f-limit" step="0.01" min="0" value="' + U.esc(limit) + '">') +
      "</div>";
    openForm({
      title: "设置预算 · " + cat,
      body: body,
      onSave: function (box) {
        const m = U.$("#f-month", box).value;
        const c = U.$("#f-category", box).value.trim();
        const l = parseFloat(U.$("#f-limit", box).value);
        if (!m || !c) { UI.toast("月份和分类不能为空", "err"); return false; }
        if (!(l >= 0)) { UI.toast("请输入正确预算金额", "err"); return false; }
        if (exist) Store.update("budgets", exist.id, { month: m, category: c, limit: l });
        else Store.add("budgets", { month: m, category: c, limit: l });
        UI.toast("预算已保存", "ok");
      },
    });
  }

  const WEEK_OPTS = [
    { v: 1, t: "周一" },
    { v: 2, t: "周二" },
    { v: 3, t: "周三" },
    { v: 4, t: "周四" },
    { v: 5, t: "周五" },
    { v: 6, t: "周六" },
    { v: 7, t: "周日" },
  ];

  /* 自定义时间落在哪一节：先找包含它的节次，落在课间就归到它前面那一节 */
  function periodByTime(t) {
    const ps = Store.settings.periods || [];
    if (!ps.length) return 1;
    const inside = ps.find(function (p) { return t >= p.start && t < p.end; });
    if (inside) return inside.n;
    let best = ps[0].n;
    ps.forEach(function (p) { if (t >= p.start) best = p.n; });
    return best;
  }

  /* 课程取色：直接用全站统一 20 色板（见 util.js 的 U.PALETTE） */
  function courseColorPicker(cur) {
    return U.colorPicker("f-color", cur || "cat-accent");
  }

  function courseForm(item, wd, pd) {
    const isNew = !item;
    const totalWeeks = Store.settings.totalWeeks || 20;
    const periods = Store.settings.periods || [];
    const c = item || {
      name: "",
      teacher: "",
      room: "",
      weekday: wd || ((new Date().getDay() + 6) % 7) + 1,
      period: pd || 1,
      weekType: "all",
      fromWeek: 1,
      toWeek: totalWeeks,
      color: "accent",
    };
    const pdOpts = periods.map(function (p) {
      const label = p.name ? p.name : "第 " + p.n + " 节";
      return { v: p.n, t: label + "  " + p.start + "–" + p.end };
    });
    pdOpts.push({ v: "__custom__", t: "自定义时间…" });
    const pdSel = c.customStart ? "__custom__" : c.period;
    const body = U.segForm("f-seg", [
      {
        k: "base", t: "基本", on: true,
        body:
          UI.field("课程名称", '<input type="text" id="f-name" placeholder="例如：数学" value="' + U.esc(c.name) + '">') +
          '<div class="form-grid">' +
          UI.field("星期", '<select id="f-wd">' + UI.pick(WEEK_OPTS, c.weekday) + "</select>") +
          UI.field("节次", '<select id="f-pd">' + UI.pick(pdOpts, pdSel) + "</select>") +
          "</div>" +
          '<div class="form-grid" id="f-custom" style="display:none">' +
          UI.field("开始时间", '<input type="time" id="f-cstart" value="' + U.esc(c.customStart || "") + '">') +
          UI.field("结束时间", '<input type="time" id="f-cend" value="' + U.esc(c.customEnd || "") + '">') +
          "</div>",
      },
      { k: "clr", t: "颜色", body: UI.field("颜色", courseColorPicker(c.color)) },
      {
        k: "more", t: "更多",
        body:
          '<div class="form-grid">' +
          UI.field("教师", '<input type="text" id="f-teacher" placeholder="可留空" value="' + U.esc(c.teacher || "") + '">') +
          UI.field("地点", '<input type="text" id="f-room" placeholder="例如：A301" value="' + U.esc(c.room || "") + '">') +
          UI.field("单双周", '<select id="f-wtype">' + UI.pick([{ v: "all", t: "每周" }, { v: "odd", t: "单周" }, { v: "even", t: "双周" }], c.weekType) + "</select>") +
          "</div>" +
          '<div class="form-grid">' +
          UI.field("起始周", '<input type="number" min="1" max="30" id="f-from" value="' + (c.fromWeek || 1) + '">') +
          UI.field("结束周", '<input type="number" min="1" max="30" id="f-to" value="' + (c.toWeek || totalWeeks) + '">') +
          "</div>",
      },
    ]);

    openForm({
      title: isNew ? "添加课程" : "编辑课程",
      onAgain: isNew ? function () { courseForm(null, wd, pd); } : null,
      againText: "再排一节",
      body: body,
      wide: true,
      onMount: function (box) {
        const sel = U.$("#f-pd", box);
        const wrap = U.$("#f-custom", box);
        function sync() {
          const on = sel.value === "__custom__";
          wrap.style.display = on ? "" : "none";
          if (on) {
            const st = U.$("#f-cstart", box);
            if (st && !st.value) setTimeout(function () { st.focus(); }, 60);
          }
        }
        sel.onchange = sync;
        sync();
        /* 15 色块：点一个，写入隐藏 input */
        const pick = U.$("#f-color-pick", box);
        const hid = U.$("#f-color", box);
        if (pick) {
          pick.querySelectorAll("button").forEach(function (b) {
            b.onclick = function () {
              pick.querySelectorAll("button").forEach(function (x) { x.classList.remove("on"); });
              b.classList.add("on");
              hid.value = b.getAttribute("data-c");
            };
          });
        }
      },
      onSave: function (box) {
        const name = U.$("#f-name", box).value.trim();
        if (!name) {
          UI.toast("课程名称不能为空", "err");
          return false;
        }
        const from = Number(U.$("#f-from", box).value) || 1;
        const to = Number(U.$("#f-to", box).value) || totalWeeks;
        if (to < from) {
          UI.toast("结束周不能小于起始周", "err");
          return false;
        }
        const pdVal = U.$("#f-pd", box).value;
        let period = Number(pdVal) || 1;
        let customStart = "";
        let customEnd = "";
        if (pdVal === "__custom__") {
          customStart = U.$("#f-cstart", box).value;
          customEnd = U.$("#f-cend", box).value;
          if (!customStart || !customEnd) {
            UI.toast("自定义时间要填开始和结束", "err");
            return false;
          }
          if (customEnd <= customStart) {
            UI.toast("结束时间要晚于开始时间", "err");
            return false;
          }
          period = periodByTime(customStart);
        }
        const data = {
          name: name,
          teacher: U.$("#f-teacher", box).value.trim(),
          room: U.$("#f-room", box).value.trim(),
          weekday: Number(U.$("#f-wd", box).value) || 1,
          period: period,
          customStart: customStart,
          customEnd: customEnd,
          weekType: U.$("#f-wtype", box).value,
          fromWeek: from,
          toWeek: to,
          color: U.$("#f-color", box).value,
        };
        if (isNew) Store.add("courses", data);
        else Store.update("courses", item.id, data);
        UI.toast(isNew ? "已添加课程" : "已保存", "ok");
      },
      onDelete: isNew
        ? null
        : function (close) {
            Store.remove("courses", item.id);
            close();
            UI.toast("已删除");
          },
    });
  }

  /* ---------- 打印课表：全屏横版整张课表 ---------- */
  function openCourseSheet() {
    if (!Store.list("courses").length) {
      UI.toast("课表还是空的，先排几节课再看", "err");
      return;
    }
    const mask = document.createElement("div");
    mask.className = "sheet-mask";
    mask.innerHTML =
      '<div class="sheet-tool"><span>整张课表 · 横版</span><span class="sp"></span>' +
      '<span class="hint">把手机横过来看得更清</span>' +
      '<button class="btn btn-sm btn-shot" data-x="shot">打印</button>' +
      '<button class="btn btn-sm" data-x="close">关闭</button></div>' +
      '<div class="sheet-stage"><div class="sheet-scale"><div class="sheet">' + V.courseSheetHtml() + "</div></div></div>";
    document.body.appendChild(mask);
    document.body.classList.add("modal-lock");

    const stage = mask.querySelector(".sheet-stage");
    const wrap = mask.querySelector(".sheet-scale");
    const sheet = mask.querySelector(".sheet");
    const hint = mask.querySelector(".hint");

    function fit() {
      const w = sheet.offsetWidth || 1200;
      const h = sheet.offsetHeight || 800;
      const k = Math.min((stage.clientWidth - 4) / w, (stage.clientHeight - 4) / h) || 0.1;
      sheet.style.transform = "scale(" + k + ")";
      wrap.style.width = Math.round(w * k) + "px";
      wrap.style.height = Math.round(h * k) + "px";
      hint.textContent = window.innerWidth > window.innerHeight ? "横屏 · 整张课表" : "把手机横过来看得更清";
    }

    function close() {
      window.removeEventListener("resize", fit);
      try {
        if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch (e) {}
      mask.remove();
      document.body.classList.remove("modal-lock");
    }

    mask.querySelector('[data-x="close"]').onclick = close;

    /* 【打印】：把整张课表渲染成 PNG，安卓端走原生桥存进相册，桌面端下载 */
    const shotBtn = mask.querySelector('[data-x="shot"]');
    shotBtn.onclick = function () {
      if (shotBtn.disabled) return;
      shotBtn.disabled = true;
      shotBtn.textContent = "生成中…";
      setTimeout(function () {
        let url = "";
        try { url = V.sheetPng(); } catch (e) { url = ""; }
        shotBtn.textContent = "打印";
        shotBtn.disabled = false;
        if (!url) {
          UI.toast("课表图片生成失败，请重试", "err");
          return;
        }
        const name = "时光簿课表-" + U.todayStr() + ".png";
        if (window.AndroidImage && window.AndroidImage.saveImage) {
          let err = "";
          try { err = String(window.AndroidImage.saveImage(url, name) || ""); }
          catch (e) { err = "保存失败：" + (e && e.message ? e.message : "未知错误"); }
          if (err) UI.toast(err, "err");
          else UI.toast("已保存到相册 Pictures/时光簿", "ok");
          return;
        }
        try {
          const a = document.createElement("a");
          a.href = url;
          a.download = name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          UI.toast("已导出课表图片，见下载文件夹", "ok");
        } catch (e) {
          UI.toast("导出失败", "err");
        }
      }, 30);
    };
    mask.addEventListener("click", function (e) {
      if (e.target === mask) close();
    });
    document.addEventListener("keydown", function esc(e) {
      if (e.key === "Escape") {
        document.removeEventListener("keydown", esc);
        close();
      }
    });
    window.addEventListener("resize", fit);
    fit();
    setTimeout(fit, 60);

    /* 能锁横屏就锁，锁不上就靠提示 */
    try {
      if (screen.orientation && screen.orientation.lock && window.innerWidth < window.innerHeight) { // eslint-disable-line
        screen.orientation.lock("landscape").catch(function () {});
      }
    } catch (e) {}
  }

  /* ---------- 课表模版 ---------- */
  const COURSE_FIELDS = ["name", "weekday", "period", "teacher", "room", "weekType", "fromWeek", "toWeek", "color", "customStart", "customEnd"];

  function courseSnapshot() {
    return Store.list("courses").map(function (c) {
      const o = {};
      COURSE_FIELDS.forEach(function (k) {
        o[k] = k === "weekday" || k === "period" || k === "fromWeek" || k === "toWeek"
          ? Number(c[k]) || 0
          : String(c[k] == null ? "" : c[k]);
      });
      return o;
    });
  }

  function courseRow(t) {
    return {
      name: t.name,
      weekday: t.weekday || 1,
      period: t.period || 1,
      teacher: t.teacher || "",
      room: t.room || "",
      weekType: t.weekType || "all",
      fromWeek: t.fromWeek || 1,
      toWeek: t.toWeek || (Store.settings.totalWeeks || 20),
      color: t.color || "accent",
      customStart: t.customStart || "",
      customEnd: t.customEnd || "",
    };
  }

  function courseTmplsModal() {
    const mine = Store.list("courseTmpls").slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    const now = Store.list("courses").length;
    let body = '<p class="small muted" style="margin-bottom:10px">现在课表里有 ' + now + " 门课。模版存的是整张课表，导入时会替换现有课程。</p>";
    body += '<div class="tmpl-list">';
    body += '<div class="tmpl-row"><div class="tmpl-main"><b>本学期课表（内置）</b>' +
      "<span>周一到周五 · 6 节 + 课后服务</span></div>" +
      '<button class="btn btn-sm" data-ctmpl="__builtin__">补进课表</button></div>';
    if (!mine.length) {
      body += '<p class="small muted" style="margin:10px 0">还没有自己存的模版。点下面「把当前课表存为模版」就能存一份。</p>';
    }
    mine.forEach(function (t) {
      const n = (t.courses || []).length;
      const day = t.createdAt ? U.fmtDate(new Date(t.createdAt)) : "";
      body += '<div class="tmpl-row"><div class="tmpl-main"><b>' + U.esc(t.name) + "</b><span>" +
        n + " 门 · " + day + "</span></div>" +
        '<button class="btn btn-sm" data-ctmpl="' + t.id + '">导入</button>' +
        '<button class="btn btn-sm btn-ghost" data-ctdel="' + t.id + '">删除</button></div>';
    });
    body += "</div>";

    UI.modal({
      title: "课表模版",
      body: body,
      wide: true,
      foot: '<button class="btn" data-x="cancel">关闭</button><button class="btn btn-primary" data-x="save">把当前课表存为模版</button>',
      onMount: function (box, close) {
        const closeBtn = box.querySelector('[data-x="cancel"]');
        if (closeBtn) closeBtn.onclick = function () { close(); };
        box.querySelectorAll("[data-ctmpl]").forEach(function (b) {
          b.onclick = function () {
            const key = b.getAttribute("data-ctmpl");
            close();
            if (key === "__builtin__") {
              UI.confirm("把内置课表补进当前课表？同一天同一节次已经有课会跳过，其他不动。", "补进").then(function (ok) {
                if (!ok) return;
                const n = Store.seedTimetable();
                render();
                UI.toast(n ? "已补进 " + n + " 节课" : "课表已经是满的，没有新格子可填", n ? "ok" : "");
              });
              return;
            }
            const t = Store.find("courseTmpls", key);
            if (t) applyCourseTmpl(t);
          };
        });
        box.querySelectorAll("[data-ctdel]").forEach(function (b) {
          b.onclick = function () {
            const id = b.getAttribute("data-ctdel");
            const t = Store.find("courseTmpls", id);
            UI.confirm("删除模版「" + (t ? t.name : "") + "」？课表本身不受影响。", "删除").then(function (ok) {
              if (!ok) return;
              Store.remove("courseTmpls", id);
              UI.toast("已删除模版");
              box.querySelector('[data-x="cancel"]').click();
              courseTmplsModal();
            });
          };
        });
        const save = box.querySelector('[data-x="save"]');
        if (save) save.onclick = function () {
          close();
          saveCourseTmplForm();
        };
      },
    });
  }

  function saveCourseTmplForm() {
    const list = courseSnapshot();
    if (!list.length) {
      UI.toast("课表还是空的，先排几节课再存模版", "err");
      return;
    }
    const def = "课表 " + U.todayStr();
    UI.modal({
      title: "存为课表模版",
      body: UI.field("模版名称", '<input type="text" id="ct-name" value="' + U.esc(def) + '">') +
        '<p class="small muted" style="margin-top:8px">会把现在的 ' + list.length + " 门课一起存进去，包括星期、节次、单双周、起止周、颜色和自定义时间。</p>",
      foot: '<button class="btn" data-x="cancel">取消</button><button class="btn btn-primary" data-x="save">保存</button>',
      onMount: function (box, close) {
        const cancel = box.querySelector('[data-x="cancel"]');
        if (cancel) cancel.onclick = function () { close(); };
        const input = U.$("#ct-name", box);
        if (input) setTimeout(function () { input.focus(); input.select(); }, 60);
        box.querySelector('[data-x="save"]').onclick = function () {
          const name = (U.$("#ct-name", box).value || "").trim();
          if (!name) {
            UI.toast("模版名称不能为空", "err");
            return;
          }
          Store.add("courseTmpls", { name: name, courses: list });
          close();
          UI.toast("已存为模版，可在「课表模版」里导入", "ok");
          courseTmplsModal();
        };
      },
    });
  }

  function applyCourseTmpl(t) {
    const rows = (t.courses || []).map(courseRow);
    if (!rows.length) {
      UI.toast("这个模版里没有课程", "err");
      return;
    }
    UI.confirm("导入「" + t.name + "」会用这 " + rows.length + " 门课替换现在的课表，现有课程会被删掉。要继续吗？", "导入").then(function (ok) {
      if (!ok) return;
      Store.list("courses").forEach(function (c) {
        Store.remove("courses", c.id);
      });
      rows.forEach(function (r) {
        Store.add("courses", r);
      });
      render();
      UI.toast("已导入 " + rows.length + " 门课", "ok");
    });
  }
  function pomoReset(mode) {
    App.pomo.mode = mode || App.pomo.mode;
    const min = App.pomo.mode === "focus" ? Store.settings.pomodoro : Store.settings.rest;
    App.pomo.left = Math.max(1, min) * 60;
    App.pomo.total = App.pomo.left;
    App.pomo.running = false;
    clearInterval(App.pomo.timer);
    App.pomo.timer = 0;
  }

  function pomoToggle() {
    if (App.pomo.running) {
      App.pomo.running = false;
      clearInterval(App.pomo.timer);
      App.pomo.timer = 0;
      updatePomoUI();
      render();
      refreshPomoModal();
      return;
    }
    App.pomo.running = true;
    App.pomo.timer = setInterval(function () {
      App.pomo.left -= 1;
      if (App.pomo.left <= 0) {
        clearInterval(App.pomo.timer);
        App.pomo.timer = 0;
        App.pomo.running = false;
        if (App.pomo.mode === "focus") {
          Store.add("focus", { startTs: Date.now() - App.pomo.total * 1000, min: Math.round(App.pomo.total / 60), label: "番茄专注" });
          UI.toast("专注完成，休息一下吧", "ok", 3200);
        } else {
          UI.toast("休息结束，继续 Focus", "ok", 3200);
        }
        U.beep();
        pomoReset(App.pomo.mode === "focus" ? "rest" : "focus");
        render();
        return;
      }
      updatePomoUI();
    }, 1000);
    render();
    refreshPomoModal();
  }

  function updatePomoUI() {
    const t = U.$("#pomo-time");
    if (!t) return;
    const mm = Math.floor(App.pomo.left / 60);
    const ss = App.pomo.left % 60;
    t.textContent = U.pad(mm) + ":" + U.pad(ss);
    const bar = U.$("#pomo-bar");
    if (bar) bar.style.width = ((App.pomo.total - App.pomo.left) / App.pomo.total * 100).toFixed(1) + "%";
    /* 日视图页头那个「计时」按钮上也挂着一份剩余时间，跟着一起走 */
    const head = U.$("#pm-time");
    if (head) head.textContent = U.pad(mm) + ":" + U.pad(ss);
  }

  /* 番茄钟现在住在弹层里，状态一变（开始/暂停/切换模式）要把弹层内容重画一遍，
     否则按钮上还写着「开始」 */
  function refreshPomoModal() {
    const body = U.$(".modal-mask .modal-body");
    if (body && body.querySelector("#pomo-time") && V.pomoPanel) body.innerHTML = V.pomoPanel();
  }

  /* ---------- 提醒 ---------- */
  function dueWithin(timeStr, minutes) {
    if (!timeStr) return false;
    const d = new Date();
    const nowMin = d.getHours() * 60 + d.getMinutes();
    const t = U.hmToMin(timeStr);
    return nowMin >= t && nowMin - t <= (minutes || 10);
  }

  /* 安卓端把提醒发到系统通知栏。桌面端没有这个桥，直接返回 false */
  function sysNotify(id, title, body) {
    try {
      if (!window.AndroidNotify) return false;
      return AndroidNotify.notify(String(id), String(title), String(body)) === "";
    } catch (e) {
      return false;
    }
  }
  /* 留一个出口给调试和「测试通知」按钮用 */
  App.sysNotify = sysNotify;

  /* ---------- 系统闹钟（App 被杀也能到点响） ---------- */
  /* 网页层的定时器在 App 被杀或长时间后台时会被系统停掉，所以真正到点那次交给
     安卓的 AlarmManager：这里只负责把「未来要响什么」推过去，原生侧排闹钟、到点发通知 */
  function hasAlarmBridge() {
    return !!(window.AndroidAlarm && window.AndroidAlarm.sync);
  }

  /* 拼出未来 8 天内的提醒计划。key 要稳定：同一条提醒重复同步必须是同一个 key，
     否则原生侧会当成新提醒再响一次 */
  function buildRemindPlans() {
    const now = Date.now();
    const horizon = now + 8 * 86400000;
    const t = today();
    const out = [];
    /* 提前量与静默标记只影响「系统通知」这一层，应用内弹窗照旧按准点判断 */
    const lead = Math.max(0, +Store.settings.leadMin || 0);
    const quiet = Store.settings.remindSound === false;

    /* 免打扰时段：落在区间里的提醒照常排进系统，但改用静默渠道，不响不震。
       起止相同视为未设，跨午夜（22:00 到 07:00）按 m >= from || m < to 判断 */
    const dndOn = Store.settings.dndOn === true;
    const dndFrom = U.hmToMin(Store.settings.dndFrom || "22:00");
    const dndTo = U.hmToMin(Store.settings.dndTo || "07:00");
    function inDnd(ts) {
      if (!dndOn || dndFrom === dndTo) return false;
      const d = new Date(ts);
      const m = d.getHours() * 60 + d.getMinutes();
      return dndFrom < dndTo ? m >= dndFrom && m < dndTo : m >= dndFrom || m < dndTo;
    }

    /* 待办：既有日期又有具体时刻才提醒，跟到点窗口的判断保持一致。
       同一分钟到点的合并成一条：系统对同一应用短时间内连发多条会限流静音，
       实测十分钟内六条就把后面几条全静掉了 */
    const byAt = {};
    Store.list("tasks").forEach(function (x) {
      if (x.done || !x.date || !x.time) return;
      const raw = new Date(x.date + "T" + x.time + ":00").getTime();
      if (!isFinite(raw)) return;
      /* key 里的日期时刻仍是任务原本的时间，改提前量不会让已发标记错位，
         撤通知时按原 key 也还能命中 */
      let at = raw - lead * 60000;
      /* 提前量越过了现在（比如 3 分钟后开始的任务配了提前 5 分钟）：退回准点。
         早先的写法是钳到 now+1.5 秒，结果所有「提前量已过」的任务 at 全撞在同一秒，
         被合并成一条「15 条待办到点」，而且 now 一直在变会让 key 抖动。 */
      if (at <= now) at = raw;
      if (at <= now) return;
      if (at > horizon) return;
      (byAt[at] = byAt[at] || []).push(x);
    });
    Object.keys(byAt).forEach(function (k) {
      const at = +k;
      /* 按 id 排序，保证同一天的合并结果每次都一样，key 才不会抖动导致重复排闹钟 */
      const group = byAt[k].sort(function (a, b) {
        return String(a.id) < String(b.id) ? -1 : 1;
      });
      if (group.length === 1) {
        const one = group[0];
        out.push({
          key: "t:" + one.id + ":" + one.date + ":" + one.time,
          at: at,
          title: "待办提醒",
          body: one.title,
          q: quiet || inDnd(at)
        });
        return;
      }
      /* 合并后的 key 用 ~id~ 把每条 id 包起来，原生侧按 id 撤通知时能命中 */
      out.push({
        key: "g:" + at + ":" + group.map(function (x) { return "~" + x.id + "~"; }).join(""),
        at: at,
        title: group.length + " 条待办到点",
        body: group.slice(0, 3).map(function (x) { return x.title; }).join("、") +
          (group.length > 3 ? " 等 " + group.length + " 条" : ""),
        q: quiet || inDnd(at)
      });
    });

    /* 纪念日：提前 ahead 天的那天早上 9 点提醒一次；key 用「提醒那一天」的日期，
       这样第二天再同步还是同一个 key，不会重复响 */
    if (Store.settings.annivRemind !== false && window.V && typeof V.annivInfo === "function") {
      const ahead = +Store.settings.annivAhead || 7;
      Store.list("anniv").forEach(function (a) {
        if ((a.mode || "down") === "up") return;
        let info;
        try {
          info = V.annivInfo(a);
        } catch (e) {
          return;
        }
        const days = info && typeof info.days === "number" ? info.days : -1;
        if (days < 0) return;
        const gap = days - ahead;
        const d = new Date(t + "T00:00:00");
        d.setDate(d.getDate() + Math.max(0, gap));
        d.setHours(9, 0, 0, 0);
        const at = d.getTime();
        if (!isFinite(at) || at <= now || at > horizon) return;
        const ymd = d.getFullYear() + "-" + U.pad(d.getMonth() + 1) + "-" + U.pad(d.getDate());
        out.push({
          key: "anniv:" + a.id + ":" + ymd,
          at: at,
          title: "纪念日提醒",
          body: days <= ahead ? a.title + " 就在眼前" : a.title + " 还有 " + ahead + " 天",
          q: quiet || inDnd(at)
        });
      });
    }
    /* 每日收尾提醒：连着排 8 天，每天一条。到点时汇总当天完成/未完成，
       没记待办的那天就催一句写日记，避免空提醒 */
    if (Store.settings.dailyReview === true) {
      const hmRaw = String(Store.settings.dailyReviewAt || "21:30");
      const hmParts = hmRaw.split(":");
      const rvH = Math.min(23, Math.max(0, +hmParts[0] || 0));
      const rvM = Math.min(59, Math.max(0, +hmParts[1] || 0));
      const allTasks = Store.list("tasks");
      for (let i = 0; i < 8; i++) {
        const d = new Date(t + "T00:00:00");
        d.setDate(d.getDate() + i);
        d.setHours(rvH, rvM, 0, 0);
        const at = d.getTime();
        if (!isFinite(at) || at <= now || at > horizon) continue;
        const ymd = d.getFullYear() + "-" + U.pad(d.getMonth() + 1) + "-" + U.pad(d.getDate());
        let left = 0;
        let fin = 0;
        allTasks.forEach(function (x) {
          if (String(x.date || "") !== ymd) return;
          if (x.done) fin++;
          else left++;
        });
        let body;
        if (!left && !fin) body = "今天没记待办，顺手写两句日记收个尾？";
        else if (!left) body = "今天的 " + fin + " 件待办都完成了";
        else body = "今天还剩 " + left + " 件没做完" + (fin ? "，已完成 " + fin + " 件" : "");
        out.push({
          key: "daily:" + ymd + ":" + U.pad(rvH) + ":" + U.pad(rvM),
          at: at,
          title: "每日收尾",
          body: body,
          q: quiet || inDnd(at)
        });
      }
    }

    return out;
  }

  /* 数据一改就重排，但编辑过程中会连续触发，攒 300ms 只排一次 */
  let remindSyncTimer = 0;
  function syncReminders() {
    if (!hasAlarmBridge()) return;
    clearTimeout(remindSyncTimer);
    remindSyncTimer = setTimeout(function () {
      try {
        /* 关掉「系统通知」时推一份空计划过去：原生 sync 会先撤掉上一轮排的全部闹钟，
           再按空表排，等于把系统这一层彻底关掉，而不只是不再新增 */
        const plans = Store.settings.sysRemind === false ? [] : buildRemindPlans();
        const r = AndroidAlarm.sync(JSON.stringify(plans));
        if (r) console.warn("排闹钟失败：" + r);
      } catch (e) {
        console.warn("排闹钟异常", e);
      }
    }, 300);
  }
  /* 调试出口 */
  App.syncReminders = syncReminders;
  App.remindPlans = buildRemindPlans;
  App.hasAlarmBridge = hasAlarmBridge;

  /* ---------- 版本号 ---------- */
  /* 「关于」显示安装包自己的 versionName。网页层没有构建时注入，
     只能问原生；问不到再退到 Tauri 的 app.getVersion()，两者都没有就显示空 */
  let appVer = "";
  function appVersion() {
    if (appVer) return appVer;
    /* 桥是 MainActivity 里 addJavascriptInterface(NotifBridge(this), "AndroidNotify") 注册的，
       名字是 AndroidNotify，不是 AndroidBar —— 写错名字会静默拿到空串 */
    try {
      if (window.AndroidNotify && typeof AndroidNotify.version === "function") {
        appVer = String(AndroidNotify.version() || "");
      }
    } catch (e) {}
    return appVer;
  }
  function fillVersionDom() {
    const el = document.getElementById("app-ver");
    if (!el) return;
    const v = appVersion();
    if (v) {
      el.textContent = v;
      return;
    }
    try {
      if (window.__TAURI__ && __TAURI__.app && __TAURI__.app.getVersion) {
        __TAURI__.app.getVersion().then(function (v2) {
          if (!v2) return;
          appVer = String(v2);
          const e2 = document.getElementById("app-ver");
          if (e2) e2.textContent = appVer;
        }).catch(function () {});
      }
    } catch (e) {}
  }
  App.appVersion = appVersion;
  App.fillVersionDom = fillVersionDom;

  /* ---------- 提醒链路自检 ---------- */
  /* 这五项只有原生知道：通知总开关、渠道响铃级别、电池豁免、精确闹钟权限、已排条数。
     拿不到桥时返回 null，设置页就整条隐藏，不显示一堆「未知」 */
  function remindStatus() {
    try {
      if (!(window.AndroidAlarm && typeof AndroidAlarm.status === "function")) return null;
      const raw = AndroidAlarm.status();
      const o = raw ? JSON.parse(raw) : null;
      /* 原生抛异常时会回一个 {}，缺 notif 就当没拿到，避免设置页显示一堆假的「已开」 */
      if (!o || typeof o.notif !== "boolean") return null;
      return o;
    } catch (e) {
      return null;
    }
  }
  App.remindStatus = remindStatus;

  /* 一键重排：先清掉系统里那批，再按当前设置重新推一遍 */
  function remindReschedule() {
    let ok = false;
    try {
      if (window.AndroidAlarm && AndroidAlarm.cancelAll) {
        AndroidAlarm.cancelAll();
        ok = true;
      }
    } catch (e) {}
    syncReminders();
    return ok;
  }
  App.remindReschedule = remindReschedule;

  function openSystemPanel(kind) {
    try {
      if (window.AndroidAlarm && typeof AndroidAlarm.openSystem === "function") {
        return AndroidAlarm.openSystem(kind);
      }
    } catch (e) {}
    return false;
  }
  App.openSystemPanel = openSystemPanel;

  /* 待办被完成、改时间或删掉后，把通知栏里那条已经弹出去的提醒一并撤掉。
     数据改了不等于通知栏该留着，昨天那条「还信用卡」不该在还完之后还挂着 */
  /* 按某条待办当时的日期时刻还原出它那条提醒的 key。
     同一分钟还有别的待办时当初走的是合并提醒，所以要把同刻未完成的一起拼进去，
     否则拼出来的 key 和当初发出去的对不上，撤了个空 */
  function remindKeyForTask(id, date, time) {
    if (!id || !date || !time) return "";
    const at = new Date(date + "T" + time + ":00").getTime();
    if (!isFinite(at)) return "";
    /* find 不过滤已删除，刚删掉的那条也算得进去；list 只给未删除的 */
    const self = Store.find("tasks", id);
    const others = Store.list("tasks")
      .filter(function (x) {
        return x.id !== id && !x.done && x.date === date && x.time === time;
      })
      .map(function (x) {
        return x.id;
      });
    const ids = (self ? [id] : []).concat(others).sort();
    if (ids.length <= 1) return "t:" + id + ":" + date + ":" + time;
    return "g:" + at + ":" + ids.map(function (x) { return "~" + x + "~"; }).join("");
  }
  App.remindKeyForTask = remindKeyForTask;

  let taskTouchTimer = 0;
  const taskTouchMap = new Map();
  window.addEventListener("tb:task-touch", function (e) {
    if (!hasAlarmBridge()) return;
    const d = e && e.detail;
    if (!d || !d.id) return;
    taskTouchMap.set(String(d.id), { id: String(d.id), date: d.date || "", time: d.time || "" });
    clearTimeout(taskTouchTimer);
    taskTouchTimer = setTimeout(function () {
      const items = Array.from(taskTouchMap.values());
      taskTouchMap.clear();
      items.forEach(function (it) {
        const key = remindKeyForTask(it.id, it.date, it.time);
        if (!key) return;
        try {
          /* cancelKey 按 key 精确撤；没有这个方法的老包退回按 id 扫活动通知 */
          if (AndroidAlarm.cancelKey) AndroidAlarm.cancelKey(key);
          else if (AndroidAlarm.cancelTask) AndroidAlarm.cancelTask(it.id);
        } catch (err) {
          console.warn("撤通知失败", err);
        }
      });
    }, 250);
  });

  /* 从通知点进来：把页面带到那条待办所在的日子，切到日视图、滚到它并闪一下 */
  function openRemindKey(key) {
    if (!key) return false;
    /* 每日收尾：没有具体待办可定位，直接落到那天的日历·日，让用户看当天还剩什么 */
    if (key.indexOf("daily:") === 0) {
      const ymdRaw = key.slice(6, 16);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(ymdRaw) ? ymdRaw : today();
      V.state.calSel = day;
      V.state.planDate = day;
      const dd = new Date(day + "T00:00:00");
      if (isFinite(dd.getTime())) {
        V.state.calY = dd.getFullYear();
        V.state.calM = dd.getMonth();
      }
      V.state.view = "calendar";
      V.state.calMode = "day";
      App.renderNow();
      const left = Store.list("tasks").filter(function (x) {
        return String(x.date || "") === day && !x.done;
      }).length;
      UI.toast(left ? "今天还剩 " + left + " 件没做完" : "今天的待办都做完了", "ok", 4000);
      return true;
    }
    const m = /^t:([^:]+):/.exec(key);
    const id = m ? m[1] : "";
    const task = id ? Store.find("tasks", id) : null;
    if (!task) {
      /* 合并提醒或那条待办已经被删：只给一句提示，不做跳转 */
      UI.toast("有一条到点的提醒", "ok", 3000);
      return false;
    }
    if (task.date) {
      V.state.calSel = task.date;
      V.state.planDate = task.date;
      const d = new Date(task.date + "T00:00:00");
      if (isFinite(d.getTime())) {
        V.state.calY = d.getFullYear();
        V.state.calM = d.getMonth();
      }
    }
    V.state.view = "calendar";
    V.state.calMode = "day";
    App.renderNow();
    UI.toast("来自提醒：" + task.title, "ok", 4000);
    setTimeout(function () {
      /* 日视图里待办落在时间轴上，块是 .tl-block；别的视图才是列表行 .sw-row */
      const el = document.querySelector(
        '.tl-block[data-id="' + id + '"], .sw-row[data-id="' + id + '"]'
      );
      if (!el) return;
      try {
        el.scrollIntoView({ block: "center" });
      } catch (e) {}
      el.classList.add("hl-flash");
      setTimeout(function () {
        el.classList.remove("hl-flash");
      }, 2600);
    }, 260);
    return true;
  }
  App.openRemindKey = openRemindKey;

  /* 启动时问一次原生：这次是不是从通知点进来的 */
  function pullRemindKey() {
    if (!window.AndroidAlarm || !window.AndroidAlarm.lastKey) return;
    let key = "";
    try {
      key = AndroidAlarm.lastKey() || "";
    } catch (e) {
      key = "";
    }
    if (key) openRemindKey(key);
  }
  App.pullRemindKey = pullRemindKey;

  /* 通知上的「完成」「推迟 10 分钟」由原生先记账——那会儿页面很可能没起来，改不了数据。
     这里把账取回来落到数据上，每次回到前台都要走一遍 */
  function pullRemindOps() {
    if (!window.AndroidAlarm || !AndroidAlarm.takeOps) return;
    let raw = "";
    try {
      raw = AndroidAlarm.takeOps() || "";
    } catch (e) {
      return;
    }
    if (!raw || raw === "[]") return;
    let ops;
    try {
      ops = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!Array.isArray(ops) || !ops.length) return;
    let doneN = 0;
    let snN = 0;
    ops.forEach(function (o) {
      const m = /^t:([^:]+):/.exec((o && o.key) || "");
      const id = m ? m[1] : "";
      if (!id) return;
      if (o.act === "done") {
        const t = Store.find("tasks", id);
        if (t && !t.done) {
          Store.update("tasks", id, { done: true, status: "done", doneAt: Date.now() });
          doneN++;
        }
        return;
      }
      if (o.act === "snooze") snN++;
    });
    const bits = [];
    if (doneN) bits.push(doneN + " 条待办已标完成");
    if (snN) bits.push(snN + " 条提醒十分钟后再响");
    if (bits.length) UI.toast(bits.join("，"), "ok", 4000);
    /* 标完成会再触发一次撤通知，那条早被原生撤过了，撤空无副作用 */
  }
  App.pullRemindOps = pullRemindOps;

  /* App 还在后台时点通知不会重走 boot，回到前台再问一次 */
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible") return;
    pullRemindKey();
    pullRemindOps();
  });

  function checkReminders() {
    if (!Store.settings.remind) return;
    const t = today();
    Store.list("tasks")
      .filter((x) => !x.done && x.date === t && dueWithin(x.time, 10))
      .forEach(function (x) {
        const key = "t:" + x.id + ":" + t + ":" + x.time;
        if (Store.isFired(key)) return;
        Store.markFired(key);
        UI.toast("待办提醒：" + x.title, "ok", 4000);
        U.beep();
      });

    /* 纪念日：有自己的开关和提前天数，不再跟待办提醒共用一个开关 */
    if (Store.settings.annivRemind !== false && window.V && typeof V.annivInfo === "function") {
      const ahead = +Store.settings.annivAhead || 7;
      const soon = Store.list("anniv")
        .filter(function (a) { return (a.mode || "down") !== "up"; })
        .map(function (a) { return { a: a, d: V.annivInfo(a).days }; })
        .filter(function (x) { return x.d >= 0 && x.d <= ahead; })
        .sort(function (x, y) { return x.d - y.d; });
      if (soon.length) {
        const key = "anniv-soon:" + t + ":" + ahead;
        if (!Store.isFired(key)) {
          Store.markFired(key);
          const td = soon.filter(function (x) { return x.d === 0; });
          let msg;
          if (td.length) msg = "纪念日：" + td[0].a.title + " 就是今天";
          else {
            msg = "纪念日：" + soon.slice(0, 2).map(function (x) {
              return x.a.title + " " + x.d + " 天后";
            }).join("、") + (soon.length > 2 ? " 等 " + soon.length + " 个" : "");
          }
          UI.toast(msg, "ok", 5000);
          U.beep();
          /* 有系统闹钟桥时这条提醒由原生按天排、到点自己发，
             这里再发一遍就成了两条同样的通知 */
          if (!hasAlarmBridge()) sysNotify("anniv-soon:" + t, "纪念日提醒", msg.replace(/^纪念日：/, ""));
        }
      }

      /* 补报：App 那天没开、当天提醒没发出去的，开机后补一句 */
      const missKey = "anniv-missed:" + t;
      if (!Store.isFired(missKey)) {
        const back = function (n) {
          const d = new Date(t + "T00:00:00");
          d.setDate(d.getDate() - n);
          const mm = d.getMonth() + 1, dd = d.getDate();
          return d.getFullYear() + "-" + (mm < 10 ? "0" + mm : mm) + "-" + (dd < 10 ? "0" + dd : dd);
        };
        const missed = [];
        for (let k = 1; k <= 3; k++) {
          const ds = back(k);
          const md = ds.slice(5);
          if (Store.isFired("anniv-soon:" + ds + ":" + ahead)) continue;
          Store.list("anniv").forEach(function (a) {
            const hit = a.yearly ? String(a.date || "").slice(5) === md : a.date === ds;
            if (hit) missed.push({ k: k, title: a.title });
          });
        }
        if (missed.length) {
          Store.markFired(missKey);
          const m = missed[0];
          const when = m.k === 1 ? "昨天" : m.k === 2 ? "前天" : m.k + " 天前";
          const line = "补报：" + when + "是 " + m.title +
            (missed.length > 1 ? " 等 " + missed.length + " 个日子" : "");
          UI.toast(line, "ok", 6000);
          sysNotify("anniv-missed:" + t, "错过的纪念日", when + "是 " + m.title +
            (missed.length > 1 ? " 等 " + missed.length + " 个日子" : ""));
        }
      }
    }
  }

  /* ---------- 同步调用 ---------- */
  function hasTauri() {
    return !!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
  }

  /* 把本机前端的增量记录刷新到本机后端副本；失败不阻断主流程。
   分批推送并用水位 lastLocalPush 断点续传，避免照片 base64 把一次请求撑爆 */
  let uploadTimer = 0;
  function uploadLocalNow() {
    if (!hasTauri()) return Promise.resolve();
    const plan = Store.pushPlan("lastLocalPush");
    let i = 0;
    const step = function () {
      if (i >= plan.batches.length) return Promise.resolve();
      const batch = plan.batches[i];
      i++;
      return window.__TAURI__.core
        .invoke("sync_upload", { records: batch, device: Store.settings.device })
        .then(function (r) {
          if (!r || !r.ok) throw new Error("本机副本写入失败");
          return step();
        });
    };
    return step()
      .then(function () {
        Store.markPushed("lastLocalPush", plan.maxTs);
      })
      .catch(function () {});
  }
  function scheduleUpload() {
    clearTimeout(uploadTimer);
    uploadTimer = setTimeout(uploadLocalNow, 1500);
  }

  function refreshSyncInfo() {
    if (!hasTauri()) return Promise.resolve();
    return window.__TAURI__.core
      .invoke("sync_status")
      .then(function (info) {
        App.syncInfo = info || {};
        // 本机服务地址仅用于展示，不自动覆盖“要连接的对方地址”
        render();
        return info;
      })
      .catch(function () {});
  }

  function doSync() {
    const base = Store.normalizeUrl(Store.settings.syncUrl);
    if (!base) return Promise.reject(new Error("请先在设置里填写同步服务器地址"));
    App.syncing = true;
    render();
    const finish = function () { App.syncing = false; render(); };
    const plan = Store.pushPlan("lastPushAt");

    /* 发一批：优先走 Rust 直连，失败回退 WebView fetch。
       pull 只在拉取阶段为 true；cursor 用于把大批量下行分页 */
    const sendBatch = function (records, pull, cursor) {
      if (!hasTauri()) return Store.syncBatch(base, records, pull, cursor);
      const payload = {
        url: base,
        pass: Store.settings.syncPass || "",
        device: Store.settings.device,
        since: pull ? Store.meta.lastSyncAt || 0 : 0,
        pull: !!pull,
        paged: !!pull,
        cursorTs: cursor ? cursor.ts : 0,
        cursorId: cursor ? cursor.id : "",
        records: records
      };
      return window.__TAURI__.core
        .invoke("sync_push", payload)
        .then(function (d) {
          if (d && d.ok) return d;
          if (d && d.auth) throw new Error(d.error || "口令不正确");
          return Store.syncBatch(base, records, pull, cursor);
        })
        .catch(function (e) {
          const msg = (e && e.message) || "";
          if (msg.indexOf("口令") >= 0) throw e;
          return Store.syncBatch(base, records, pull, cursor);
        });
    };

    const pushAll = function () {
      if (!plan.count) return Promise.resolve();
      let i = 0;
      const step = function () {
        if (i >= plan.batches.length) return Promise.resolve();
        const batch = plan.batches[i];
        i++;
        return sendBatch(batch, false, null).then(step);
      };
      return step();
    };

    // 先把本机增量刷新到本机后端副本，避免对端拉到陈旧副本
    return uploadLocalNow()
      .then(pushAll)
      .then(function () { return Store.syncPages(sendBatch); })
      .then(function (r) {
        Store.meta.lastSyncAt = r.serverTime || Date.now();
        Store.meta.lastSyncAtLocal = Date.now();
        Store.markPushed("lastPushAt", plan.maxTs);
        finish();
        return { changed: r.changed, pages: r.pages, batches: plan.batches.length };
      })
      .catch(function (e) {
        finish();
        throw e;
      });
  }

  function syncNow(silent) {
    if (!Store.settings.syncUrl) {
      if (!silent) UI.toast("请先填写同步服务器地址", "err");
      return;
    }
    doSync()
      .then(function (r) {
        if (!silent) {
          const tail = r.batches > 1 ? "（分 " + r.batches + " 批上传）" : "";
          UI.toast("同步完成：拉取 " + r.changed + " 条更新" + tail, "ok");
        }
        refreshSyncInfo();
        render();
      })
      .catch(function (e) {
        if (!silent) UI.toast(e.message || "同步失败", "err", 3600);
      });
  }

  function renderDeviceList(items) {
    const el = U.$("#sync-device-list");
    if (!el) return;
    App.devices = items || [];
    if (!App.devices.length) {
      el.innerHTML = '<p class="small muted">未发现其他设备，请确认对方已启动同步服务并在同一 WiFi。</p>';
      return;
    }
    el.innerHTML = App.devices.map(function (d, i) {
      const label = d.device ? U.esc(d.device) : "设备 " + (i + 1);
      const addr = U.esc(d.url);
      let badge;
      if (d.status === "ok") badge = '<span class="chip green">可连接 · ' + d.records + ' 条记录</span>';
      else if (d.status === "auth") badge = '<span class="chip">需口令</span>';
      else badge = '<span class="chip">不可达</span>';
      return '<div class="device-item" data-url="' + addr + '">' +
        '<div class="di-main"><b>' + label + '</b><span class="small muted">' + addr + '</span></div>' + badge +
        "</div>";
    }).join("");
  }

  /* WebView fetch 兜底探测：Rust 直连不可用时再用浏览器网络栈判一次 */
  function fallbackProbe(c) {
    return Store.testServer(c.url)
      .then(function (info) {
        return Object.assign({}, c, { status: "ok", records: info.records || 0, device: info.device || "" });
      })
      .catch(function (e) {
        const msg = (e && e.message) || "";
        const status = msg.indexOf("401") >= 0 ? "auth" : "fail";
        return Object.assign({}, c, { status: status, records: 0, device: "" });
      });
  }

  /* 优先由 Rust 后端直连探测（绕开 WebView 网络策略），失败再回退 WebView fetch */
  function probeCandidate(c) {
    if (!hasTauri()) return fallbackProbe(c);
    const pass = Store.settings.syncPass || "";
    return window.__TAURI__.core
      .invoke("sync_probe", { url: c.url, pass: pass })
      .then(function (r) {
        if (r && r.ok) return Object.assign({}, c, { status: "ok", records: r.records || 0, device: r.device || "" });
        if (r && r.auth) return Object.assign({}, c, { status: "auth", records: 0, device: "" });
        return fallbackProbe(c);
      })
      .catch(function () { return fallbackProbe(c); });
  }

  /* ---------- 点击处理 ---------- */
  document.addEventListener("click", function (e) {
    if (dragMoved) {
      dragMoved = false;
      return;
    }
    const drop = U.$("#newDrop");
    if (!e.target.closest(".fab-menu") && !e.target.closest(".new-menu") && drop && !drop.hidden) closeNewDrop(drop);
    ["#pickDrop", "#moreDrop", "#fabDrop"].forEach(function (sel) {
      const d = U.$(sel);
      const inWrap = sel === "#fabDrop" ? e.target.closest(".tab-add") : e.target.closest(".cal-topbar");
      if (d && !inWrap && !d.hidden) d.hidden = true;
    });
    const goEl = e.target.closest("[data-go]");
    if (goEl) {
      V.state.view = goEl.getAttribute("data-go");
      if (location.hash !== "#" + V.state.view) location.hash = V.state.view;
      render();
      return;
    }
    const devItem = e.target.closest(".device-item");
    if (devItem) {
      const url = devItem.getAttribute("data-url");
      if (url) {
        Store.setSetting("syncUrl", url);
        const input = U.$("#set-sync-url");
        if (input) input.value = url;
        UI.toast("已选择设备：" + url, "ok");
        refreshSyncInfo();
      }
      return;
    }
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.getAttribute("data-act");
    const id = el.getAttribute("data-id");
    if (el.closest("#newDrop") && drop) closeNewDrop(drop);

    // 手账模块的交互交给 record.js 处理
    if (window.R && R.handle(act, el, id)) return;

    switch (act) {
      case "stats-month-prev":
        statsMonthTurn(-1);
        break;
      case "stats-month-next":
        statsMonthTurn(1);
        break;
      case "open-settings":
        V.state.view = "settings";
        if (location.hash !== "#settings") location.hash = "settings";
        render();
        break;
      case "new-menu":
        if (drop) {
          if (drop.hidden) openNewDrop(drop); else closeNewDrop(drop);
        }
        break;
      case "new-task":
        taskForm(null, null, el.getAttribute("data-l") || "", el.getAttribute("data-date") || "");
        break;
      case "edit-task":
        taskForm(Store.find("tasks", id));
        break;
      case "del-task":
        UI.confirm("删除这条待办？").then(function (ok) {
          if (!ok) return;
          const dRow = el.closest ? el.closest(".task-row, .td-row") : null;
          const doDel = function () { Store.remove("tasks", id); UI.toast("已删除"); };
          /* 删之前让它往左退半步再淡掉，列表不会凭空少一行 */
          if (dRow) {
            dRow.classList.add("row-removing");
            setTimeout(doDel, 180);
          } else {
            doDel();
          }
        });
        break;
      case "toggle-task": {
        const t = Store.find("tasks", id);
        if (!t) break;
        const next = !t.done;
        const rw = el.closest ? el.closest(".task-row") : null;
        const apply = function () {
          Store.update("tasks", id, {
            done: next,
            status: next ? "done" : t.status === "doing" ? "doing" : "todo",
            doneAt: next ? Date.now() : 0,
          });
        };
        /* 勾上：先让这一行走完「打勾 → 划线 → 淡下去」，再把状态落库重绘；
           撤销：勾先缩掉，再回到未完成区 */
        if (rw && next) {
          if (rw.classList.contains("task-finishing")) break;
          rw.classList.add("task-finishing");
          const rwCk = rw.querySelector(".check");
          if (rwCk) rwCk.classList.add("on");
          setTimeout(function () { apply(); UI.toast("完成一条"); App.render(); }, 250);
        } else if (rw && !next) {
          if (rw.classList.contains("task-unfinishing")) break;
          rw.classList.add("task-unfinishing");
          setTimeout(function () { apply(); App.render(); }, 150);
        } else {
          apply();
        }
        break;
      }
      /* 待办行左滑露出的动作：改到明天 / 恢复 / 删除 */
      case "sw-morrow": {
        const mw = el.closest ? el.closest(".sw-row") : null;
        const toMorrow = function () {
          Store.update("tasks", id, { date: U.addDays(U.todayStr(), 1) });
          UI.toast("改到明天");
          App.render();
        };
        if (mw) { mw.classList.add("sw-shift"); setTimeout(toMorrow, 170); }
        else toMorrow();
        break;
      }
      case "sw-undo": {
        const uw = el.closest ? el.closest(".task-row") : null;
        const backTodo = function () {
          Store.update("tasks", id, { done: false, status: "todo", doneAt: 0 });
          App.render();
        };
        if (uw && uw.classList) {
          if (uw.classList.contains("task-unfinishing")) break;
          uw.classList.add("task-unfinishing");
          setTimeout(backTodo, 150);
        } else backTodo();
        break;
      }
      case "sw-del": {
        UI.confirm("删除这条待办？").then(function (ok) {
          if (!ok) return;
          const w = el.closest ? el.closest(".sw-row") : null;
          const dr = w ? w.querySelector(".task-row") : null;
          const doDel = function () { Store.remove("tasks", id); App.render(); };
          if (dr) { dr.classList.add("row-removing"); setTimeout(doDel, 180); }
          else doDel();
        });
        break;
      }
      case "del-list": {
        const lid = el.getAttribute("data-l") || "";
        const lrec = Store.find("lists", lid);
        const own = Store.list("tasks").filter(function (t) { return t.listId === lid; });
        const nm = lrec ? (lrec.name || lrec.title || "这张清单") : "这张清单";
        UI.confirm("删除清单「" + nm + "」？清单里的 " + own.length + " 条记录会一起删掉，不能恢复。").then(function (ok) {
          if (!ok) return;
          own.forEach(function (t) { Store.remove("tasks", t.id); });
          Store.remove("lists", lid);
          UI.toast("已删除清单");
        });
        break;
      }
      case "complete-list": {
        const lid = el.getAttribute("data-l") || "";
        let n = 0;
        Store.list("tasks").forEach(function (t) {
          if (t.listId === lid && !t.done) {
            Store.update("tasks", t.id, { done: true, status: "done", doneAt: Date.now() });
            n++;
          }
        });
        UI.toast(n ? "已完成整张清单 · " + n + " 项" : "这张清单已经全部完成了");
        render();
        break;
      }
      case "new-task-col":
        taskForm(null, el.getAttribute("data-st") || "todo");
        break;
      case "task-tab":
        V.state.taskTab = el.getAttribute("data-v") === "lists" ? "lists" : "tasks";
        if (V.state.taskTab === "tasks") V.state.receipt = false;
        render();
        break;
      case "receipt-list":
        V.state.taskList = el.getAttribute("data-l") || "";
        V.state.taskOpenList = V.state.taskList;
        V.state.receipt = true;
        V.state.taskTab = "lists";
        V.state.view = "record";
        V.state.recTab = "todo";
        render();
        break;
      case "open-list":
        V.state.taskOpenList = el.getAttribute("data-l") || "";
        V.state.receipt = false;
        V.state.taskTab = "lists";
        V.state.view = "record";
        V.state.recTab = "todo";
        render();
        break;
      case "close-list":
        V.state.taskOpenList = "";
        V.state.receipt = false;
        V.state.view = "record";
        V.state.recTab = "todo";
        render();
        break;
      case "export-one":
        V.state.taskList = el.getAttribute("data-l") || "";
        exportListFile();
        break;
      case "task-list":
        V.state.taskList = el.getAttribute("data-l") || "";
        render();
        break;
      case "task-view":
        V.state.receipt = !V.state.receipt;
        render();
        break;
      case "new-list":
        listForm(null);
        break;
      case "edit-list":
        listForm(Store.find("lists", el.getAttribute("data-id")));
        break;
      case "use-tmpl":
        useTmpl(el.getAttribute("data-id"));
        break;
      case "export-list":
        exportListFile();
        break;
      case "import-list": {
        const inp = U.$("#import-list-file");
        if (inp) inp.click();
        break;
      }
      case "board-move": {
        const to = el.getAttribute("data-to");
        if (!to) break;
        Store.update("tasks", id, {
          status: to,
          done: to === "done",
          doneAt: to === "done" ? Date.now() : 0,
        });
        break;
      }
      case "gantt-prev":
        V.state.ganttStart = U.addDays(
          V.state.ganttStart || U.addDays(today(), -3),
          -(V.state.ganttSpan || 14)
        );
        ganttTurnDir = -1;
        render();
        break;
      case "gantt-next":
        V.state.ganttStart = U.addDays(
          V.state.ganttStart || U.addDays(today(), -3),
          V.state.ganttSpan || 14
        );
        ganttTurnDir = 1;
        render();
        break;
      case "gantt-today": {
        const back = U.diffDays(today(), V.state.ganttStart || today());
        ganttTurnDir = back === 0 ? 0 : back > 0 ? 1 : -1;
        V.state.ganttStart = U.addDays(today(), -3);
        render();
        break;
      }
      case "gantt-span":
        V.state.ganttSpan = Number(el.getAttribute("data-span")) === 28 ? 28 : 14;
        render();
        break;
      case "gantt-sec": {
        const sec = el.getAttribute("data-sec");
        if (!V.state.ganttCollapsed) V.state.ganttCollapsed = { done: true };
        V.state.ganttCollapsed[sec] = !V.state.ganttCollapsed[sec];
        render();
        break;
      }
      case "new-note":
        noteForm(null);
        break;
      case "edit-note":
        noteForm(Store.find("notes", id));
        break;
      case "new-anniv":
        annivForm(null);
        break;
      case "edit-anniv":
        annivForm(Store.find("anniv", id));
        break;
      case "del-anniv": {
        e.stopPropagation();
        delAnnivWithUndo(id);
        break;
      }
      case "anniv-past-all":
        e.stopPropagation();
        V.state.annivPastAll = !V.state.annivPastAll;
        render();
        break;
      case "set-anniv-ahead":
        Store.setSetting("annivAhead", +el.getAttribute("data-v") || 7);
        render();
        break;
      case "anniv-menu": {
        e.stopPropagation();
        const a = Store.find("anniv", id);
        if (!a) break;
        UI.modal({
          title: U.esc(a.title || "纪念日"),
          head: '<span class="small muted">' + U.cnDate(a.date) + (a.yearly ? " · 每年" : "") + "</span>",
          foot: null,
          body: '<div class="act-list">' +
            '<button type="button" class="act-row" data-x="edit">编辑这条</button>' +
            '<button type="button" class="act-row danger" data-x="del">删除这条</button>' +
            "</div>",
          onMount: function (box, close) {
            const ed = U.$('[data-x="edit"]', box);
            const dl = U.$('[data-x="del"]', box);
            if (ed) ed.onclick = function () { close(); annivForm(Store.find("anniv", a.id)); };
            if (dl) dl.onclick = function () { close(); delAnnivWithUndo(a.id); };
          },
        });
        break;
      }
      case "task-filter":
        V.state.taskFilter = el.getAttribute("data-f");
        /* 换筛选是整列内容换掉，这一帧改播「一条接一条落定」，读起来有先后 */
        listInAt = Date.now();
        render();
        break;
      case "new-course":
        courseForm(
          null,
          Number(el.getAttribute("data-wd")) || 0,
          Number(el.getAttribute("data-pd")) || 0
        );
        break;
      case "print-course":
        openCourseSheet();
        break;
      case "course-tmpls":
        courseTmplsModal();
        break;
      case "load-demo":
        UI.confirm("把这张课表（周一到周五 × 6 节 + 课后服务）加进课表？同一天同一节次已经有课会跳过，其他不动。", "载入").then(function (ok) {
          if (!ok) return;
          const n = Store.seedTimetable();
          render();
          UI.toast(n ? "已添加 " + n + " 节课" : "课表已经是满的，没有新格子可填", n ? "ok" : "");
        });
        break;
      case "edit-course":
        courseForm(Store.find("courses", id));
        break;
      case "course-prev":
        V.state.courseOffset = (V.state.courseOffset || 0) - 1;
        render();
        break;
      case "course-next":
        V.state.courseOffset = (V.state.courseOffset || 0) + 1;
        render();
        break;
      case "course-this":
        V.state.courseOffset = 0;
        render();
        break;
      case "go-term": {
        const cur = Store.settings;
        openForm({
          title: "课程表学期设置",
          body:
            UI.field("第 1 周周一（学期开始）", '<input type="date" id="f-term" value="' + U.esc(cur.termStart || "") + '">') +
            UI.field("学期总周数", '<input type="number" min="1" max="30" id="f-weeks" value="' + (cur.totalWeeks || 20) + '">') +
            '<p class="small muted" style="margin-top:8px">改开学日期后，「第几周」会自动重算。</p>',
          onSave: function (box) {
            const term = U.$("#f-term", box).value;
            const weeks = Number(U.$("#f-weeks", box).value) || 20;
            if (!term) {
              UI.toast("请选择开学第一周的周一", "err");
              return false;
            }
            Store.setSetting("termStart", term);
            Store.setSetting("totalWeeks", U.clamp(weeks, 1, 30));
            V.state.courseOffset = 0;
            UI.toast("已保存课程表设置", "ok");
            render();
          },
        });
        break;
      }
      case "toggle-sec": {
        const sec = el.getAttribute("data-sec");
        if (!sec) break;
        /* secCollapse[sec] 为 true 表示「已折叠」，所以取反才是「现在摊开着」 */
        const wasOpen = !V.state.secCollapse[sec];
        V.state.secCollapse[sec] = wasOpen;
        secArrowAt = { sec: sec, opened: !wasOpen };
        /* 记住折叠状态，下次打开应用还保持这样 */
        try { Store.setSetting("secCollapse", JSON.stringify(V.state.secCollapse)); } catch (e) {}
        /* 收起：条目逆着展开的顺序往上退一步，退完再折。
           和展开对称，不再点了就整块消失 */
        if (wasOpen) {
          const b0 = document.querySelector('.card.sec[data-sec="' + sec + '"] .card-body');
          const ks = b0 ? b0.children : null;
          if (ks && ks.length && !reduceMotion()) {
            const kn = Math.min(ks.length, 9);
            let last = 0;
            for (let i = 0; i < kn; i++) {
              const k = ks[i];
              if (typeof k.animate !== "function") continue;
              const d = (kn - 1 - i) * 16;
              last = Math.max(last, d);
              try {
                k.animate(
                  [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-5px)" }],
                  { duration: 130, delay: d, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }
                );
              } catch (e) {}
            }
            setTimeout(render, 150 + last);
            break;
          }
        }
        render();
        /* 设置页展开时，条目一条压一条落下；统计页的折头自己有一套，不重复 */
        if (!wasOpen) {
          setTimeout(function () {
            const body = document.querySelector('.card.sec[data-sec="' + sec + '"] .card-body');
            if (!body) return;
            const kids = body.children;
            if (reduceMotion()) return;
            for (let i = 0; i < kids.length && i < 9; i++) {
              const k = kids[i];
              if (!k.animate) continue;
              try {
                k.animate(
                  [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }],
                  { duration: 260, delay: i * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
                );
              } catch (e) {}
            }
          }, 110);
        }
        break;
      }
      /* 弹窗里的轻量折叠（打卡类别等）：只切 DOM，不重绘整页 */
      case "fold-any": {
        const wrap = el.closest(".fold-any");
        if (wrap) {
          const next = !wrap.classList.contains("open");
          wrap.classList.toggle("open", next);
          if (U.foldAnim) U.foldAnim(U.$(".fold-body", wrap), next, 240);
        }
        break;
      }
      case "cal-pick": {
        const d = U.$("#pickDrop");
        if (d) d.hidden = !d.hidden;
        break;
      }
      case "fab-menu": {
        const d = U.$("#fabDrop");
        if (d) d.hidden = !d.hidden;
        break;
      }
      case "more-menu": {
        const d = U.$("#moreDrop");
        if (d) d.hidden = !d.hidden;
        break;
      }
      case "cal-search":
        UI.toast("搜索请到「手账 · 搜索」", "info");
        break;
      case "cal-mode": {
        const cv = el.getAttribute("data-v");
        const allowed = ["month", "agenda", "week", "year", "day", "timetable", "tasks", "notes", "plan", "anniv", "ledger", "lists"];
        V.state.calMode = allowed.indexOf(cv) >= 0 ? cv : "month";
        V.state.calDir = "fade";
        const fd = U.$("#fabDrop");
        if (fd) fd.hidden = true;
        render();
        break;
      }
      case "cal-toggle": {
        const tv = el.getAttribute("data-v");
        if (tv === "week") {
          V.state.calMode = V.state.calMode === "week" ? "month" : "week";
        } else if (tv === "lunar") {
          V.state.showLunar = !V.state.showLunar;
        } else if (tv === "history") {
          V.state.showHistory = !V.state.showHistory;
        }
        V.state.calDir = "fade";
        render();
        break;
      }
      case "cal-prev":
        V.state.calDir = "prev";
        if (V.state.calM === 0) { V.state.calM = 11; V.state.calY--; } else V.state.calM--;
        render();
        break;
      case "cal-next":
        V.state.calDir = "next";
        if (V.state.calM === 11) { V.state.calM = 0; V.state.calY++; } else V.state.calM++;
        render();
        break;
      case "cal-today":
        V.state.calDir = "none";
        V.state.calY = new Date().getFullYear();
        V.state.calM = new Date().getMonth();
        V.state.calSel = today();
        render();
        /* 跳转要让人看见落在了哪一格：格子轻微落定，数字外扩两圈 */
        setTimeout(function () {
          const c = document.querySelector(".cal-grid .day-cell.today") || document.querySelector(".day-cell.today");
          if (!c) return;
          c.classList.add("found");
          setTimeout(function () { c.classList.remove("found"); }, 1600);
        }, 110);
        break;
      case "week-prev":
        V.state.calDir = "prev";
        V.state.weekOffset = (V.state.weekOffset || 0) - 1;
        render();
        break;
      case "week-next":
        V.state.calDir = "next";
        V.state.weekOffset = (V.state.weekOffset || 0) + 1;
        render();
        break;
      case "week-today":
        V.state.calDir = "none";
        V.state.weekOffset = 0;
        render();
        break;
      case "year-prev":
        V.state.calDir = "prev";
        V.state.calY--;
        render();
        break;
      case "year-next":
        V.state.calDir = "next";
        V.state.calY++;
        render();
        break;
      case "year-today":
        V.state.calDir = "none";
        V.state.calY = new Date().getFullYear();
        render();
        break;
      case "year-open": {
        const ds = el.getAttribute("data-date");
        V.state.calSel = ds;
        const d = U.parseYMD(ds);
        V.state.calY = d.getFullYear();
        V.state.calM = d.getMonth();
        V.state.calMode = "month";
        V.state.calDir = "none";
        render();
        break;
      }
      case "cal-sel": {
        /* 上一格选中的是哪天：优先读 DOM 上真正高亮的那一格（.sel 或今天），
           比 state 更靠得住，重绘后 state 与界面可能短暂不同步 */
        const selCell = document.querySelector(".day-cell.sel") || document.querySelector(".day-cell.today");
        const prevSel = selCell ? selCell.getAttribute("data-date") : V.state.calSel;
        const nextSel = el.getAttribute("data-date");
        V.state.calSel = nextSel;
        /* 日历·日的时间轴跟着选中那一天走，不能只记 calSel，否则点 12 号看到的还是旧日期 */
        V.state.planDate = nextSel;
        V.state.calDir = "none";
        /* 记下是往前跳还是往后跳，摘要区据此从左右对应的一侧进来 */
        calDayDir = prevSel && nextSel && prevSel !== nextSel ? (U.diffDays(nextSel, prevSel) > 0 ? 1 : -1) : 0;
        render();
        break;
      }
      case "go-plan":
        V.state.planDate = today();
        V.state.view = "calendar";
        V.state.calMode = "day";
        render();
        break;
      case "plan-prev":
        V.state.planDate = U.addDays(V.state.planDate, -1);
        planDayDir = -1;
        render();
        break;
      case "plan-next":
        V.state.planDate = U.addDays(V.state.planDate, 1);
        planDayDir = 1;
        render();
        break;
      case "plan-today": {
        const back = V.state.planDate > today() ? -1 : 1;
        V.state.planDate = today();
        planDayDir = back;
        render();
        break;
      }
      case "pomo-toggle":
        pomoToggle();
        break;
      case "pomo-reset":
        pomoReset();
        render();
        refreshPomoModal();
        break;
      case "pomo-mode":
        pomoReset(App.pomo.mode === "focus" ? "rest" : "focus");
        render();
        refreshPomoModal();
        break;
      case "plan-pomo":
        /* 日视图里番茄钟原来占一张 88px 折页卡，现在收成页头一个小按钮 + 这层弹窗 */
        UI.modal({ title: "专注计时", body: V.pomoPanel(), foot: null });
        break;
      case "plan-untimed":
        UI.modal({ title: "没排时间的", body: V.planUntimedList(), foot: null });
        break;
      case "set-theme":
        Store.setSetting("theme", el.getAttribute("data-v"));
        applyTheme();
        render();
        break;
      case "set-tone":
        Store.setSetting("tone", el.getAttribute("data-v"));
        applyTheme();
        render();
        break;
      case "set-wkstart":
        Store.setSetting("weekStart", el.getAttribute("data-v") === "sun" ? "sun" : "mon");
        render();
        break;
      case "set-lead": {
        const v = Math.max(0, Number(el.getAttribute("data-v")) || 0);
        Store.setSetting("leadMin", v);
        syncReminders();
        UI.toast(v ? "已改为提前 " + v + " 分钟响铃" : "已改为准点响铃", "ok");
        render();
        break;
      }
      case "set-homeview": {
        const v = el.getAttribute("data-v") || "calendar";
        Store.setSetting("homeView", v);
        const label = { record: "手账", calendar: "日历", board: "看板", gantt: "甘特", stats: "统计" }[v] || "日历";
        UI.toast("下次打开先进入「" + label + "」", "ok");
        render();
        break;
      }
      case "set-density": {
        Store.setSetting("density", el.getAttribute("data-v") === "compact" ? "compact" : "normal");
        applyTheme();
        render();
        break;
      }
      case "save-dnd": {
        const fromEl = U.$("#set-dnd-from");
        const toEl = U.$("#set-dnd-to");
        const from = fromEl && fromEl.value ? fromEl.value : "22:00";
        const to = toEl && toEl.value ? toEl.value : "07:00";
        Store.setSetting("dndFrom", from);
        Store.setSetting("dndTo", to);
        syncReminders();
        UI.toast(from === to ? "起止时间相同，免打扰不会生效" : "免打扰 " + from + " – " + to, from === to ? "err" : "ok");
        render();
        break;
      }
      case "open-trash":
        V.state.trashOpen = true;
        render();
        window.scrollTo(0, 0);
        break;
      case "trash-back":
        V.state.trashOpen = false;
        render();
        break;
      case "trash-restore": {
        const k = el.getAttribute("data-kind");
        const id = el.getAttribute("data-id");
        if (Store.restore(k, id)) {
          UI.toast("已还原，回到原来的页面就能看到", "ok");
          render();
        }
        break;
      }
      case "trash-purge": {
        const k = el.getAttribute("data-kind");
        const id = el.getAttribute("data-id");
        UI.confirm("彻底删除这条记录？只抹掉这台机器上的副本，对端若还有会同步回来。", "彻底删").then(function (ok) {
          if (!ok) return;
          if (Store.purgeOne(k, id)) {
            UI.toast("已彻底删除", "ok");
            render();
          }
        });
        break;
      }
      case "trash-clear": {
        const list = Store.trash();
        UI.confirm("清空回收站里的 " + list.length + " 条记录？清掉之后没法还原。", "清空").then(function (ok) {
          if (!ok) return;
          list.forEach(function (t) { Store.purgeOne(t.kind, t.id); });
          UI.toast("已清空 " + list.length + " 条", "ok");
          render();
        });
        break;
      }
      case "remind-recheck":
        render();
        break;
      case "remind-reschedule":
        remindReschedule();
        UI.toast("已按当前设置重排全部提醒", "ok");
        setTimeout(render, 700);
        break;
      case "open-notif-settings":
        if (!openSystemPanel("notif")) UI.toast("这台设备打不开系统通知设置", "err");
        break;
      case "open-battery-settings":
        if (!openSystemPanel("battery")) UI.toast("这台设备打不开电池优化设置", "err");
        break;
      case "set-bg":
        Store.setSetting("bg", el.getAttribute("data-v"));
        applyBg();
        render();
        break;
      case "pick-custom-bg": {
        const file = U.$("#set-bg-file");
        if (file) file.click();
        break;
      }
      case "save-pomo": {
        const p = Number(U.$("#set-pomo").value) || 25;
        const r = Number(U.$("#set-rest").value) || 5;
        Store.setSetting("pomodoro", U.clamp(p, 5, 120));
        Store.setSetting("rest", U.clamp(r, 1, 60));
        pomoReset(App.pomo.mode);
        UI.toast("已保存专注时长", "ok");
        render();
        break;
      }
      case "save-sync": {
        const url = Store.normalizeUrl(U.$("#set-sync-url").value);
        const dev = U.$("#set-device").value.trim() || "我的设备";
        const pass = U.$("#set-sync-pass").value.trim();
        Store.setSetting("syncUrl", url);
        Store.setSetting("device", dev);
        Store.setSetting("syncPass", pass);
        if (hasTauri()) {
          window.__TAURI__.core.invoke("sync_set_pass", { pass: pass }).catch(function () {});
        }
        UI.toast("已保存同步设置", "ok");
        render();
        break;
      }
      case "test-sync": {
        const url = Store.normalizeUrl(U.$("#set-sync-url").value);
        const pass = U.$("#set-sync-pass").value.trim();
        Store.setSetting("syncPass", pass);
        UI.toast("正在连接…");
        const done = function (info) {
          UI.toast("连接成功，服务器上已有 " + (info.records || 0) + " 条记录", "ok", 3000);
        };
        const fail = function (err) { UI.toast((err && err.message) || "连接失败", "err", 3600); };
        if (hasTauri() && url) {
          window.__TAURI__.core
            .invoke("sync_probe", { url: url, pass: pass })
            .then(function (r) {
              if (r && r.ok) done({ records: r.records || 0 });
              else if (r && r.auth) fail(new Error("口令不正确，同步被拒绝（401）"));
              else Store.testServer(url).then(done).catch(fail);
            })
            .catch(function () { Store.testServer(url).then(done).catch(fail); });
        } else {
          Store.testServer(url).then(done).catch(fail);
        }
        break;
      }
      case "scan-sync": {
        if (!hasTauri()) { UI.toast("当前环境不支持扫描设备", "err"); break; }
        const listEl = U.$("#sync-device-list");
        if (listEl) listEl.innerHTML = '<p class="small muted">扫描中…</p>';
        UI.toast("正在扫描局域网…");
        window.__TAURI__.core.invoke("sync_discover")
          .then(function (cands) {
            const list = Array.isArray(cands) ? cands : [];
            if (!list.length) { renderDeviceList([]); return; }
            const tasks = list.map(probeCandidate);
            Promise.all(tasks).then(renderDeviceList);
          })
          .catch(function () {
            if (listEl) listEl.innerHTML = '<p class="small muted">扫描失败，请重试。</p>';
          });
        break;
      }
      case "sync-now":
        syncNow(false);
        break;
      case "refresh-history":
        App.historyRefresh = true;
        loadHistory(true);
        break;
      case "sync-toggle":
        if (!hasTauri()) { UI.toast("当前环境不支持启动服务", "err"); break; }
        window.__TAURI__.core
          .invoke(App.syncInfo.running ? "sync_stop" : "sync_start")
          .then(function (info) {
            App.syncInfo = info || {};
            UI.toast(info.running ? "同步服务已启动" : "同步服务已停止", "ok");
            render();
          })
          .catch(function () { UI.toast("操作失败", "err"); });
        break;
      case "export":
        U.downloadText("时光簿备份-" + today() + ".json", Store.exportJSON());
        UI.toast("已导出备份", "ok");
        break;
      case "backup-now": {
        const onPhone = bkKind() === "android";
        bkWrite().then(function (r) {
          if (!r) { UI.toast("这个环境不支持存到本机", "err"); return; }
          if (!r.ok) { UI.toast("备份失败：" + r.msg, "err"); return; }
          UI.toast(onPhone ? "已存到手机" : "已存到本机", "ok");
          render();
        });
        break;
      }
      case "backup-open":
        App.backupOpen();
        break;
      case "backup-restore": {
        const list = (bkCache.rows || []).slice();
        if (!list.length) { UI.toast("还没有本机备份", "err"); break; }
        const t = list[0];
        const when = backupTimeText(t.at);
        UI.confirm("用 " + when + " 的备份覆盖现在的数据？当前数据会先自动存一份，但界面上的改动会回到那次备份的状态。", "恢复").then(function (ok) {
          if (!ok) return;
          /* 覆盖前先把眼下的数据存一份，误点了还能退回来 */
          bkWrite().then(function () {
            return bkRead(t.name);
          }).then(function (text) {
            if (!text) { UI.toast("这份备份读不出来", "err"); return; }
            try {
              Store.replaceAll(text);
              UI.toast("已恢复到 " + when, "ok");
              render();
              if (typeof syncReminders === "function") syncReminders();
            } catch (e2) {
              UI.toast("恢复失败：" + (e2.message || "内容损坏"), "err");
            }
          });
        });
        break;
      }
      case "import": {
        const input = U.$("#import-file");
        if (input) input.click();
        break;
      }
      case "clear":
        UI.confirm("确定清空全部记录？此操作不可恢复。").then(function (ok) {
          if (!ok) return;
          Store.purge();
          UI.toast("已清空", "ok");
          render();
        });
        break;
      case "ledger-tab":
        V.state.ledgerTab = el.getAttribute("data-v") || "dash";
        render();
        break;
      case "new-txn":
        txnForm(null);
        break;
      case "edit-txn":
        txnForm(Store.find("txns", id));
        break;
      case "del-txn":
        e.stopPropagation();
        UI.confirm("删除这笔流水？").then(function (ok) {
          if (!ok) return;
          U.rowOutThen(el, ".ledger-row", 180, function () { Store.remove("txns", id); UI.toast("已删除"); render(); });
        });
        break;
      case "new-gift":
        giftForm(null);
        break;
      case "edit-gift":
        giftForm(Store.find("gifts", id));
        break;
      case "del-gift":
        e.stopPropagation();
        UI.confirm("删除这条人情记录？").then(function (ok) {
          if (!ok) return;
          U.rowOutThen(el, ".ledger-row", 180, function () { Store.remove("gifts", id); UI.toast("已删除"); render(); });
        });
        break;
      case "gift-repaid": {
        const g = Store.find("gifts", id);
        if (g) { Store.update("gifts", id, { repaid: !g.repaid }); render(); }
        break;
      }
      case "new-account":
        accountForm(null);
        break;
      case "edit-account":
        accountForm(Store.find("accounts", id));
        break;
      case "del-account":
        e.stopPropagation();
        UI.confirm("删除这个账户？账户下的流水仍会保留。").then(function (ok) {
          if (!ok) return;
          U.rowOutThen(el, ".ledger-row", 180, function () { Store.remove("accounts", id); UI.toast("已删除"); render(); });
        });
        break;
      case "new-invest":
        investForm(null);
        break;
      case "edit-invest":
        investForm(Store.find("invests", id));
        break;
      case "del-invest":
        e.stopPropagation();
        UI.confirm("删除这条交易记录？").then(function (ok) {
          if (!ok) return;
          U.rowOutThen(el, ".ledger-row", 180, function () { Store.remove("invests", id); UI.toast("已删除"); render(); });
        });
        break;
      case "edit-budget":
        budgetForm(el.getAttribute("data-cat") || "");
        break;
      default:
        break;
    }
  });

  /* 统计页换月：月份文字像步进器一样换位——旧值朝一个方向让开，
     新值从反方向顶上来，眼睛看到的是「换了一格」，而不是文字凭空变了 */
  function statsMonthTurn(dir) {
    const lab0 = U.$(".ms-label");
    const before = lab0 ? lab0.textContent : "";
    if (!V.statsShift(dir)) return;
    render();
    /* render 有 30ms 防抖，等重绘落定后再拿新节点做动画 */
    setTimeout(function () {
      /* 换月之后，四张指标卡跟着月份数字的节奏依次落定，
         数字本身由 tickNumbers 滚过去，卡片只负责「换了新一批」这一下 */
      const kpis = document.querySelectorAll(".stats-kpi > .kpi");
      const kn = Math.min(kpis.length, 8);
      for (let ki = 0; ki < kn; ki++) {
        const k = kpis[ki];
        if (typeof k.animate !== "function") continue;
        k.animate(
          [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
          { duration: 220, delay: ki * 26, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" }
        );
      }
      const lab = U.$(".ms-label");
      if (!lab || typeof lab.animate !== "function") return;
      if (!before || before === lab.textContent) return;
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const box = lab.parentElement;
      if (box) {
        const rb = box.getBoundingClientRect();
        const rl = lab.getBoundingClientRect();
        if (rl.width) {
          if (getComputedStyle(box).position === "static") box.style.position = "relative";
          const ghost = document.createElement("span");
          ghost.className = "ms-label ms-ghost";
          ghost.textContent = before;
          ghost.style.cssText = "position:absolute;left:" + (rl.left - rb.left) + "px;top:" + (rl.top - rb.top) +
            "px;width:" + rl.width + "px;pointer-events:none;margin:0";
          box.appendChild(ghost);
          ghost.animate(
            [
              { opacity: 1, transform: "translateY(0)" },
              { opacity: 0, transform: "translateY(" + (dir > 0 ? -20 : 20) + "px)" }
            ],
            { duration: 240, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }
          );
          setTimeout(function () { if (ghost.parentNode) ghost.parentNode.removeChild(ghost); }, 320);
        }
      }
      lab.animate(
        [
          { opacity: 0, transform: "translateY(" + (dir > 0 ? 20 : -20) + "px)" },
          { opacity: 1, transform: "translateY(0)" }
        ],
        { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }, 90);
  }

  /* ---------- 手账二级标签的滑动下划线 ---------- */
  /* 手账二级标签的下划线：一根滑动的线，从上一格滑到新一格。
     走三段——起点 → 拉长盖住两格之间的整段 → 收到新格宽度。
     重绘会重建标签，位置记在模块变量里，重绘后接着上一格走；
     位置没变（同一页重绘）就只对位，不做动画。 */
  let recUlPos = null;
  function syncRecUl() {
    const bar = document.querySelector(".rec-tabs");
    if (!bar) { recUlPos = null; return; }
    const on = bar.querySelector(".rec-tab.on");
    if (!on) return;
    const tl = on.offsetLeft + 11;
    const tw = Math.max(6, on.offsetWidth - 22);
    let ul = bar.querySelector("i.rec-ul");
    if (!ul) {
      ul = document.createElement("i");
      ul.className = "rec-ul";
      bar.appendChild(ul);
      bar.classList.add("has-ul");
    }
    const from = recUlPos || { left: tl, width: tw };
    const same = Math.abs(from.left - tl) < 0.6 && Math.abs(from.width - tw) < 0.6;
    recUlPos = { left: tl, width: tw };
    if (same) {
      ul.style.left = tl + "px";
      ul.style.width = tw + "px";
      return;
    }
    const reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (reduce || typeof ul.animate !== "function") {
      ul.style.left = tl + "px";
      ul.style.width = tw + "px";
      return;
    }
    const spanL = Math.min(from.left, tl);
    const spanW = Math.max(from.left + from.width, tl + tw) - spanL;
    ul.style.left = tl + "px";
    ul.style.width = tw + "px";
    ul.animate(
      [
        { left: from.left + "px", width: from.width + "px", offset: 0 },
        { left: spanL + "px", width: spanW + "px", offset: 0.45 },
        { left: tl + "px", width: tw + "px", offset: 1 }
      ],
      { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" }
    );
  }

  /* 进甘特时：每根条从左往右擦出来，按行的顺序错峰，最多十档 */
  /* 进度条：数据变了就从上一次的宽度滑到新宽度，不要每次从零重画。
     第一次出现仍然走 CSS 里那条从零生长的入场。 */
  const barMem = new Map();
  function syncBars() {
    const bars = document.querySelectorAll(".prog > i, .lprog > i, .pomo-bar > i");
    const seen = {};
    for (let i = 0; i < bars.length; i++) {
      const el = bars[i];
      const pct = parseFloat(el.style.width);
      if (!isFinite(pct)) continue;
      const host = el.closest("[data-id]");
      let key;
      if (host && host.getAttribute("data-id")) {
        key = host.getAttribute("data-id") + "|" + (el.parentNode.className || "bar");
      } else {
        const c = el.parentNode.className || "bar";
        seen[c] = (seen[c] || 0) + 1;
        key = c + "#" + seen[c];
      }
      const prev = barMem.get(key);
      barMem.set(key, pct);
      if (prev == null || pct <= 0.5 || Math.abs(prev - pct) < 0.6) continue;
      if (typeof el.animate !== "function") continue;
      /* 宽度插值而不是缩放：圆角不会被拉伸，涨和缩都成立 */
      el.style.animation = "none";
      try {
        el.animate(
          [{ width: prev + "%" }, { width: pct + "%" }],
          { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" }
        );
      } catch (err) {}
    }
  }

  function ganttBarsIn() {
    const bars = document.querySelectorAll(".g-bar");
    if (!bars.length) return;
    const reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (reduce) return;
    for (let i = 0; i < bars.length; i++) {
      bars[i].style.animationDelay = Math.min(i, 10) * 22 + "ms";
      bars[i].classList.add("gbar-in");
    }
  }

  function calSwipeMode(dir) {
    if (V.state.view !== "calendar") return;
    const cur = CAL_MODES.indexOf(V.state.calMode);
    if (cur < 0) return;
    const next = cur + dir;
    if (next < 0 || next >= CAL_MODES.length) return;
    V.state.calMode = CAL_MODES[next];
    V.state.calDir = dir > 0 ? "next" : "prev";
    // 手势切换直接渲染，跳过 30ms 防抖，减少松手到画面变化的延迟
    doRender();
  }

  /* 滑到尽头时的「拉得住、但拉不远」：位移按 0.34 阻尼，最多露出 64px，松手弹回。
     有阻尼的回弹比毫无反应更好懂——它在说「这里已经是头了」。 */
  let calEdgeOn = false;
  function calEdgeShift(dx) {
    const idx = CAL_MODES.indexOf(V.state.calMode);
    if (idx < 0) return 0;
    if (idx === 0 && dx > 0) return dx * 0.34;
    if (idx === CAL_MODES.length - 1 && dx < 0) return dx * 0.34;
    return 0;
  }
  function calEdgeRelease() {
    if (!calEdgeOn) return;
    calEdgeOn = false;
    const h = U.$("#view");
    if (!h) return;
    const cur = h.style.transform;
    h.style.transform = "";
    if (cur && typeof h.animate === "function") {
      h.animate(
        [{ transform: cur }, { transform: "translate3d(0,0,0)" }],
        { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" }
      );
    }
  }

  document.addEventListener("touchstart", function (e) {
    /* 手账：左右滑动切换本子（内容不满屏时空白区同样可滑，故不限制在 #view 内）
       待办行自己有左滑抽屉，起手落在行上时交给抽屉，别再当成翻本子 */
    if (V.state.view === "record") {
      if (e.target.closest(".rec-tabs") || e.target.closest(".sw-row") || e.target.closest(".list-task") ||
          e.target.closest(".cv-scroll") ||
          e.target.closest(".course-wrap") || e.target.closest(".timeline") ||
          e.target.closest("input") || e.target.closest("select") || e.target.closest("textarea") ||
          e.target.closest(".modal-mask") || e.target.closest(".tabbar") || e.target.closest(".fab-wrap")) return;
      const t0 = e.touches[0];
      recTouch = { x: t0.clientX, y: t0.clientY, axis: null };
      return;
    }
    if (V.state.view !== "calendar") return;
    if (CAL_MODES.indexOf(V.state.calMode) < 0) return;
    if (e.target.closest(".tabbar")) return;
    const holder = U.$("#view");
    if (holder && !holder.contains(e.target)) return;
    const t = e.touches[0];
    calTouch = { x: t.clientX, y: t.clientY, axis: null };
  }, { passive: true });

  /* 方向锁：起手 10px 内判一次轴，定下来就不再改。
     竖向起手 → 认定用户在滚动，后面怎么抖都不翻页；
     横向起手 → 认定要翻视图，纵向再怎么动也不打断。
     45° 附近的模糊区等到 16px 再按占优的一边定，避免手一抖就锁死。 */
  function lockSwipeAxis(g, x, y) {
    if (!g || g.axis) return;
    const ax = Math.abs(x - g.x);
    const ay = Math.abs(y - g.y);
    if (ax < 10 && ay < 10) return;
    if (ax > ay * 1.2) g.axis = "x";
    else if (ay > ax * 1.2) g.axis = "y";
    else if (ax > 16 || ay > 16) g.axis = ax >= ay ? "x" : "y";
  }

  document.addEventListener("touchmove", function (e) {
    if (!recTouch && !calTouch) return;
    const t = e.touches[0];
    if (!t) return;
    if (recTouch) lockSwipeAxis(recTouch, t.clientX, t.clientY);
    if (calTouch) lockSwipeAxis(calTouch, t.clientX, t.clientY);
    /* 日历滑到头：让整页跟手往尽头方向让一点，越拉越沉手 */
    if (calTouch && calTouch.axis === "x") {
      const h = U.$("#view");
      const over = calEdgeShift(t.clientX - calTouch.x);
      if (h && over) {
        const clamped = Math.max(-64, Math.min(64, over));
        h.style.transform = "translate3d(" + clamped + "px,0,0)";
        calEdgeOn = true;
      } else if (h && calEdgeOn) {
        h.style.transform = "";
        calEdgeOn = false;
      }
    }
  }, { passive: true });

  document.addEventListener("touchcancel", function () {
    calEdgeRelease();
    recTouch = null;
    calTouch = null;
  }, { passive: true });

  document.addEventListener("touchend", function (e) {
    if (recTouch) {
      const t = e.changedTouches[0];
      const dx = t.clientX - recTouch.x;
      const dy = t.clientY - recTouch.y;
      /* 方向锁生效时以锁的结果为准：竖向起手一律不翻本子；
         没锁上（几乎没动）时回落到原来的位移比例判定。 */
      lockSwipeAxis(recTouch, t.clientX, t.clientY);
      const axis = recTouch.axis;
      recTouch = null;
      if (axis === "y") return;
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (V.recSwipe) V.recSwipe(dx < 0 ? 1 : -1);
      return;
    }
    calEdgeRelease();
    if (!calTouch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - calTouch.x;
    const dy = t.clientY - calTouch.y;
    lockSwipeAxis(calTouch, t.clientX, t.clientY);
    const axis = calTouch.axis;
    calTouch = null;
    if (axis === "y") return;
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    calSwipeMode(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* ---------- 看板：鼠标拖动换列 ---------- */
  document.addEventListener("pointerdown", function (e) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const card = e.target.closest ? e.target.closest(".board-card") : null;
    if (!card) return;
    if (e.target.closest("[data-act='board-move']")) return;
    const r = card.getBoundingClientRect();
    dragCard = card;
    dragFrom = { x: e.clientX, y: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top };
    dragSize = { w: r.width, h: r.height };
    dragMoved = false;
  });

  document.addEventListener("pointermove", function (e) {
    if (!dragCard) return;
    if (!dragMoved) {
      if (Math.abs(e.clientX - dragFrom.x) < 6 && Math.abs(e.clientY - dragFrom.y) < 6) return;
      dragMoved = true;
      dragCard.classList.add("dragging");
      dragCard.style.width = dragSize.w + "px";
      dragCard.style.height = dragSize.h + "px";
      document.body.classList.add("dragging-card");
    }
    dragCard.style.left = e.clientX - dragFrom.ox + "px";
    dragCard.style.top = e.clientY - dragFrom.oy + "px";
    U.$$(".board-col").forEach(function (c) {
      c.classList.remove("drop-hot");
    });
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const col = hit && hit.closest ? hit.closest(".board-col") : null;
    if (col) col.classList.add("drop-hot");
  });

  document.addEventListener("pointerup", function (e) {
    if (!dragCard) return;
    const card = dragCard;
    const moved = dragMoved;
    dragCard = null;
    if (!moved) return;
    document.body.classList.remove("dragging-card");
    card.classList.remove("dragging");
    card.removeAttribute("style");
    U.$$(".board-col").forEach(function (c) {
      c.classList.remove("drop-hot");
    });
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const col = hit && hit.closest ? hit.closest(".board-col") : null;
    const to = col && col.getAttribute("data-st");
    const from = card.getAttribute("data-st");
    const id = card.getAttribute("data-id");
    if (id && to && to !== from) {
      Store.update("tasks", id, {
        status: to,
        done: to === "done",
        doneAt: to === "done" ? Date.now() : 0,
      });
      const name = { todo: "待处理", doing: "进行中", done: "已完成" }[to] || to;
      UI.toast("已移到「" + name + "」");
    }
    setTimeout(function () {
      dragMoved = false;
    }, 260);
  });

  /* ---------- 看板：手指长按提起卡片，拖着走，松手落到目标列 ----------
     长按 300ms 才算拖，此前移动超过 8px 就交回页面滚动；
     松手用一次飞入动画交代落点，动画收尾后再写数据，列里不会先跳再变。 */
  let boardTouch = null;
  let boardRafId = 0;
  let boardSuppressClick = 0;
  const boardPos = { x: 0, y: 0 };

  function boardColAt(x, y) {
    const hit = document.elementFromPoint(x, y);
    return hit && hit.closest ? hit.closest(".board-col") : null;
  }

  function boardCleanStyle(card) {
    if (card.getAnimations) {
      card.getAnimations().forEach(function (a) { try { a.cancel(); } catch (err) {} });
    }
    card.classList.remove("dragging");
    card.style.position = "";
    card.style.left = "";
    card.style.top = "";
    card.style.width = "";
    card.style.height = "";
    card.style.transform = "";
  }

  document.addEventListener("pointerdown", function (e) {
    if (e.pointerType === "mouse") return;
    /* 上一根手指还没收尾就又按下：先把旧的收拾干净，避免卡片挂在半空 */
    if (boardTouch) {
      clearTimeout(boardTouch.timer);
      if (boardTouch.active) {
        if (boardTouch.ph && boardTouch.ph.parentNode) boardTouch.ph.parentNode.removeChild(boardTouch.ph);
        boardCleanStyle(boardTouch.el);
        document.body.classList.remove("dragging-card");
        U.$$(".board-col").forEach(function (c) { c.classList.remove("drop-hot"); });
      }
      boardTouch = null;
    }
    const card = e.target.closest ? e.target.closest(".board-card") : null;
    if (!card) return;
    if (e.target.closest("[data-act='board-move']")) return;
    const r = card.getBoundingClientRect();
    boardTouch = {
      el: card, active: false, sx: e.clientX, sy: e.clientY,
      ox: e.clientX - r.left, oy: e.clientY - r.top,
      w: r.width, h: r.height, left: r.left, top: r.top,
      col: null, timer: 0
    };
    boardTouch.timer = setTimeout(function () {
      if (!boardTouch || boardTouch.active) return;
      const t = boardTouch;
      t.active = true;
      const c = t.el;
      /* 原位先留一个虚线空位，卡片被提起时下面的卡不往上跳 */
      const ph = document.createElement("div");
      ph.className = "board-ph";
      ph.style.height = t.h + "px";
      if (c.parentNode) c.parentNode.insertBefore(ph, c);
      t.ph = ph;
      c.style.position = "fixed";
      c.style.left = t.left + "px";
      c.style.top = t.top + "px";
      c.style.width = t.w + "px";
      c.style.height = t.h + "px";
      c.classList.add("dragging");
      document.body.classList.add("dragging-card");
      if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) {} }
    }, 300);
  }, { passive: true });

  document.addEventListener("pointermove", function (e) {
    if (!boardTouch) return;
    const t = boardTouch;
    if (!t.active) {
      if (Math.abs(e.clientX - t.sx) > 8 || Math.abs(e.clientY - t.sy) > 8) {
        clearTimeout(t.timer);
        boardTouch = null;
      }
      return;
    }
    boardPos.x = e.clientX - t.ox;
    boardPos.y = e.clientY - t.oy;
    if (boardRafId) return;
    boardRafId = requestAnimationFrame(function () {
      boardRafId = 0;
      if (!boardTouch || !boardTouch.active) return;
      const g = boardTouch;
      g.el.style.transform = "translate3d(" + (boardPos.x - g.left) + "px," + (boardPos.y - g.top) + "px,0) rotate(1.2deg) scale(1.02)";
      const col = boardColAt(boardPos.x + g.ox, boardPos.y + g.oy);
      if (col !== g.col) {
        U.$$(".board-col").forEach(function (c) { c.classList.remove("drop-hot"); });
        if (col) col.classList.add("drop-hot");
        g.col = col;
      }
    });
  }, { passive: true });

  /* 提起之后不许页面跟着滚：touchmove 在拖拽期间拦下 */
  document.addEventListener("touchmove", function (e) {
    if (boardTouch && boardTouch.active && e.cancelable) e.preventDefault();
  }, { passive: false });

  function boardFly(card, fromDx, fromDy, target, fromLeft, fromTop, fromW, done) {
    const dx = target.left - fromLeft;
    const dy = target.top - fromTop;
    const k = fromW ? Math.max(0.6, Math.min(1.4, target.width / fromW)) : 1;
    let ended = false;
    const end = function () {
      if (ended) return;
      ended = true;
      done();
    };
    try {
      const a = card.animate(
        [
          { transform: "translate3d(" + fromDx + "px," + fromDy + "px,0) rotate(1.2deg) scale(1.02)" },
          { transform: "translate3d(" + dx + "px," + dy + "px,0) rotate(0deg) scale(" + k.toFixed(3) + ")" }
        ],
        { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" }
      );
      a.onfinish = end;
    } catch (err) {
      end();
      return;
    }
    /* 动画被合成器丢掉时兜底收尾，卡片不会挂在半空 */
    setTimeout(end, 400);
  }

  document.addEventListener("pointerup", function (e) {
    if (!boardTouch) return;
    const t = boardTouch;
    clearTimeout(t.timer);
    if (!t.active) { boardTouch = null; return; }
    boardTouch = null;
    if (boardRafId) { cancelAnimationFrame(boardRafId); boardRafId = 0; }
    const card = t.el;
    /* 松手的位置才是落点：手指停在 A 列上就归 A 列，不受最后一次 move 影响 */
    const col = boardColAt(e.clientX, e.clientY) || t.col;
    const to = col && col.getAttribute("data-st");
    const from = card.getAttribute("data-st");
    const id = card.getAttribute("data-id");
    document.body.classList.remove("dragging-card");
    U.$$(".board-col").forEach(function (c) { c.classList.remove("drop-hot"); });
    const curDx = boardPos.x - t.left;
    const curDy = boardPos.y - t.top;
    let target = { left: t.left, top: t.top, width: t.w };
    const moving = !!(to && to !== from && col);
    if (moving) {
      const body = col.querySelector(".bc-body") || col;
      const br = body.getBoundingClientRect();
      const cards = Array.from(body.querySelectorAll(".board-card"));
      const last = cards[cards.length - 1];
      let top = br.top;
      if (last) top = last.getBoundingClientRect().bottom + 8;
      top = Math.max(br.top, Math.min(top, br.bottom - t.h));
      target = { left: br.left, top: top, width: br.width };
    }
    boardFly(card, curDx, curDy, target, t.left, t.top, t.w, function () {
      if (t.ph && t.ph.parentNode) t.ph.parentNode.removeChild(t.ph);
      boardCleanStyle(card);
      if (moving && id) {
        Store.update("tasks", id, {
          status: to,
          done: to === "done",
          doneAt: to === "done" ? Date.now() : 0,
        });
        const name = { todo: "待处理", doing: "进行中", done: "已完成" }[to] || to;
        UI.toast("已移到「" + name + "」");
      }
    });
    boardSuppressClick = Date.now();
  });

  document.addEventListener("pointercancel", function () {
    if (!boardTouch) return;
    clearTimeout(boardTouch.timer);
    const t = boardTouch;
    if (t.active) {
      if (t.ph && t.ph.parentNode) t.ph.parentNode.removeChild(t.ph);
      boardCleanStyle(t.el);
      document.body.classList.remove("dragging-card");
      U.$$(".board-col").forEach(function (c) { c.classList.remove("drop-hot"); });
    }
    boardTouch = null;
  });

  /* 拖过一次之后松手，不要再顺手打开那张卡的详情 */
  document.addEventListener("click", function (e) {
    if (Date.now() - boardSuppressClick > 420) return;
    if (!e.target.closest || !e.target.closest(".board-card")) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  document.addEventListener("change", function (e) {
    if (e.target.id === "import-list-file" && e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const hint = file.name.replace(/\.(json|txt|md)$/i, "");
      U.readFile(file)
        .then(function (text) {
          importListText(text, hint);
          render();
        })
        .catch(function () {
          UI.toast("导入失败：文件读不出来", "err");
        });
      e.target.value = "";
    }
    if (e.target.id === "import-file" && e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      U.readFile(file)
        .then(function (text) {
          Store.importJSON(text);
          UI.toast("已导入并合并数据", "ok");
          render();
        })
        .catch(function () {
          UI.toast("导入失败：文件格式不正确", "err");
        });
      e.target.value = "";
    }
  });

  /* 账本筛选条件（下拉 / 月份选择）变更 */
  document.addEventListener("change", function (e) {
    const fl = e.target.closest ? e.target.closest("[data-act]") : null;
    if (!fl) return;
    const act = fl.getAttribute("data-act");
    if (act === "ledger-month") { V.state.ledgerMonth = fl.value; render(); }
    else if (act === "ledger-dir") { V.state.ledgerDir = fl.value; render(); }
    else if (act === "ledger-account") { V.state.ledgerAccount = fl.value; render(); }
  });

  /* ---------- 历史上的今天 ---------- */
  let historyCache = null;

  function renderHistory(cache) {
    const box = U.$("#history-body");
    if (!box) return;
    const dateEl = U.$("#history-date");
    if (dateEl) dateEl.textContent = cache.dateText || "";
    if (!cache.events || !cache.events.length) {
      box.textContent = "今天暂无记录";
      return;
    }
    box.innerHTML = cache.events.map(function (ev) {
      const year = U.esc(ev.year);
      const title = U.esc(ev.title);
      const desc = U.esc(ev.desc);
      const link = U.esc(ev.link);
      return '<div class="hp-item"><div class="hp-year">' + year + "</div>" +
        '<div class="hp-main"><a class="hp-title" href="' + link + '" target="_blank" rel="noopener">' + title + "</a>" +
        (desc ? '<div class="hp-desc">' + desc + "</div>" : "") + "</div></div>";
    }).join("");
  }

  function loadHistory(force) {
    const body = U.$("#history-body");
    if (!body) return;
    const todayStr = today();
    // 同日缓存复用：非强制重抓且缓存就是今天，直接渲染，不重复请求
    if (!force && historyCache && historyCache.date === todayStr) {
      renderHistory(historyCache);
      return;
    }
    body.textContent = "加载中…";
    fetch("https://tmini.net/api/today?type=json")
      .then(function (r) { return r.json(); })
      .then(function (j) {
        const events = (j && j.events || []).slice(0, 10).map(function (ev) {
          return { year: ev.year || "", title: ev.title || "", desc: ev.desc || "", link: ev.link || "" };
        });
        historyCache = { date: todayStr, dateText: (j && j.date) || "", events: events };
        Store.noteHistoryFetch(true);
        renderHistory(historyCache);
        if (App.historyRefresh) { App.historyRefresh = false; render(); }
      })
      .catch(function () {
        Store.noteHistoryFetch(false);
        const box = U.$("#history-body");
        if (box) {
          box.textContent = (historyCache && historyCache.date === todayStr) ? "网络不可用，已显示上次缓存" : "网络不可用，事件加载失败";
        }
        if (App.historyRefresh) { App.historyRefresh = false; render(); }
      });
  }

  /* 手账的三个汇总本子直接复用主模块的表单（避免同一张表单写两遍） */
  V.openTaskForm = taskForm;
  V.openTxnForm = txnForm;

  window.addEventListener("tb:data", function () {
    applyBg();
    render();
    scheduleUpload();
    /* 待办、纪念日、提醒设置一改，系统的闹钟计划要跟着重排 */
    syncReminders();
  });

  /* ---------- 桌面端快捷键（宽屏 + 鼠标键盘场景；手机没键盘，这段不触发） ---------- */
  function isDesktopWide() {
    return window.innerWidth >= 881;
  }

  function inEditable(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    return !!el.isContentEditable;
  }

  function bindDesktopKeys() {
    document.addEventListener("keydown", function (e) {
      if (!isDesktopWide()) return;
      if (document.querySelector(".modal-mask")) return; // 弹窗自己处理按键
      const key = e.key || "";
      const mod = e.ctrlKey || e.metaKey;

      /* Ctrl/⌘ + 1..5：切主视图（日历 / 手账 / 看板 / 甘特 / 统计） */
      if (mod && !e.shiftKey && key >= "1" && key <= "5") {
        const idx = Number(key) - 1;
        const btn = document.querySelectorAll(".tab-item")[idx];
        if (btn) {
          e.preventDefault();
          btn.click();
        }
        return;
      }

      /* Ctrl/⌘ + K：直接进手账的搜索页 */
      if (mod && !e.shiftKey && (key === "k" || key === "K")) {
        e.preventDefault();
        V.state.view = "record";
        V.state.recTab = "search";
        render();
        const box = U.$("#view input");
        if (box) setTimeout(function () { box.focus(); }, 40);
        return;
      }

      /* Ctrl/⌘ + Tab：在手账里往后翻一页；加 Shift 往前翻 */
      if (mod && key === "Tab") {
        if (V.state.view !== "record" || inEditable(document.activeElement)) return;
        if (typeof V.recSwipe === "function" && V.recSwipe(e.shiftKey ? -1 : 1)) e.preventDefault();
      }
    });
  }

  /* ---------- 启动 ---------- */
  /* 时间块并入待办：老库里排过的块一次性转成带起止时间与地点的待办。
     转过的记一个设置标记，之后不再重复；原 blocks 记录原样留着当备份，不再参与任何界面 */
  function mergeBlocksIntoTasks() {
    if (Store.settings.blocksMergedV) return;
    const list = Store.list("blocks");
    list.forEach(function (b) {
      Store.add("tasks", {
        title: b.title || "未命名",
        date: b.date || "",
        endDate: "",
        time: b.start || "",
        endTime: b.end || "",
        place: b.place || "",
        note: "",
        pri: 0,
        listId: b.listId || "",
        extras: [],
        show: ["cal", "stats", "board", "gantt"],
        status: "todo",
        done: false,
        doneAt: 0,
      });
    });
    Store.setSetting("blocksMergedV", list.length ? Date.now() : "none");
  }

  async function boot() {
    applyTheme();
    applyBg();
    pomoReset("focus");
    /* 先把本机备份列出来，设置页才能一次画对（桌面这条是异步的） */
    try { await bkRefresh(); } catch (e) {}
    // 历史版本可能把本机回环地址存成了对方目标地址，启动时清掉，避免误连自己
    const loopback = /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i;
    if (loopback.test(Store.settings.syncUrl || "")) Store.setSetting("syncUrl", "");
    // 1.2.97 之前排过的「时间块」并入待办，只搬一次
    mergeBlocksIntoTasks();
    // 冷启动按设置里的「首屏默认视图」落地，默认还是日历月历，不沿用上一次会话残留状态
    const hv = String(Store.settings.homeView || "calendar");
    const hvOk = { record: 1, calendar: 1, board: 1, gantt: 1, stats: 1 };
    V.state.view = hvOk[hv] ? hv : "calendar";
    if (V.state.view === "calendar") V.state.calMode = "month";
    render();
    /* 每次冷启动都把未来提醒重排一遍：这条兜住了「上次排的闹钟被系统清掉」的情况 */
    syncReminders();
    /* 从通知点进来时，首屏画完再切到那条待办，否则会被上面固定月历的赋值盖掉 */
    setTimeout(pullRemindKey, 420);
    /* 通知按钮点过的动作也在这时候落库，比拉 key 稍晚一点，等首屏渲染完 */
    setTimeout(pullRemindOps, 520);
    /* 本机自动备份放到首屏之后，别跟渲染抢主线程 */
    setTimeout(function () { backupAuto(); }, 1500);
    refreshSyncInfo();
    if (hasTauri()) {
      uploadLocalNow();
      setTimeout(refreshSyncInfo, 800);
    }
    setInterval(checkReminders, 30000);
    setInterval(function () {
      if (Store.settings.autoSync && Store.settings.syncUrl) syncNow(true);
    }, 60000);
    const sd = U.$("#sideDate");
    if (sd) sd.textContent = U.cnDate(today());
    bindDesktopKeys();
    /* 主区一滚动，顶栏压出浅影；用 rAF 合并，滚动时不额外读布局。
       顺带让页头标题跟着上收一点，滚动有纵深 */
    (function bindTopShadow() {
      const mainEl = U.$(".main");
      const topEl = U.$(".topbar");
      if (!mainEl || !topEl) return;
      let queued = 0;
      let headEl = null;
      const sync = function () {
        queued = 0;
        const y = mainEl.scrollTop;
        topEl.classList.toggle("scrolled", y > 6);
        if (!headEl || !headEl.isConnected) headEl = mainEl.querySelector(".page-head h2");
        if (!headEl) return;
        const p = Math.min(y, 120) / 120;
        if (p > 0) {
          headEl.style.transform = "translate3d(0," + (-14 * p).toFixed(1) + "px,0)";
          headEl.style.opacity = (1 - p * 0.35).toFixed(3);
        } else {
          headEl.style.transform = "";
          headEl.style.opacity = "";
        }
      };
      mainEl.addEventListener("scroll", function () {
        if (!queued) queued = requestAnimationFrame(sync);
      }, { passive: true });
      sync();
    })();

    /* 列表行：按住先压一下，按住不动再托起来；划走或松手立刻落回 */
    (function bindRowPress() {
      const SEL = ".td-row, .task-row, .list-task, .ledger-row, .lg-row, .sr-row, .dp-row";
      let el = null, hold = 0, sx = 0, sy = 0;
      const drop = function (fast) {
        clearTimeout(hold);
        hold = 0;
        const cur = el;
        el = null;
        if (!cur) return;
        cur.classList.remove("row-press");
        if (!cur.classList.contains("row-lift")) return;
        if (fast) cur.classList.remove("row-lift");
        else setTimeout(function () { cur.classList.remove("row-lift"); }, 40);
      };
      document.addEventListener("pointerdown", function (e) {
        if (e.pointerType === "mouse") return;
        const t = e.target && e.target.closest ? e.target.closest(SEL) : null;
        if (!t) return;
        if (el && el !== t) drop(true);
        clearTimeout(hold);
        el = t; sx = e.clientX; sy = e.clientY;
        t.classList.add("row-press");
        hold = setTimeout(function () {
          if (el !== t) return;
          t.classList.remove("row-press");
          t.classList.add("row-lift");
          try { if (navigator.vibrate) navigator.vibrate(8); } catch (err) {}
        }, 300);
      }, { passive: true });
      document.addEventListener("pointermove", function (e) {
        if (!el) return;
        if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) drop(true);
      }, { passive: true });
      document.addEventListener("pointerup", function () { if (el) drop(false); }, { passive: true });
      document.addEventListener("pointercancel", function () { if (el) drop(true); }, { passive: true });
    })();

    /* 待办行左滑：动作层从右边随手指推进，卡片只让一小步
       跟手时不用 transition，松手交给一条带回弹的曲线；拉过头越拉越沉 */
    (function swipeRows() {
      let OPEN = 116;              /* 按这一行动作层的实际宽度定，58px × 个数 */
      let wrap = null, row = null, acts = null, pid = null;
      let sx = 0, sy = 0, base = 0, axis = null, cur = 0, moved = false, captured = false;
      let samples = [], queued = false, openWrap = null, lastSwipe = 0;

      function rubber(v) {
        if (v > 0) return v * 0.3;
        if (v >= -OPEN) return v;
        const out = -OPEN - v;
        return -OPEN - (1 - 1 / ((out * 0.55) / 220 + 1)) * 220;
      }
      function paint(v) {
        const p = Math.min(1.12, Math.max(0, -v / OPEN));
        wrap.style.setProperty("--p", p.toFixed(3));
        acts.style.transform = "translateX(" + ((1 - p) * OPEN).toFixed(1) + "px)";
      }
      /* open / close 走同一套落点，区别只在方向 */
      function settle(w, r, a, open, dur) {
        const t = "transform " + (dur || 260) + "ms cubic-bezier(.34,1.56,.64,1)";
        a.style.transition = t;
        w.style.setProperty("--p", open ? "1" : "0");
        w.classList.toggle("sw-open", open);
        w.classList.remove("sw-swiping");
        a.style.transform = "translateX(" + (open ? 0 : OPEN) + "px)";
        if (open) {
          openWrap = w;
          try { if (navigator.vibrate) navigator.vibrate(6); } catch (err) {}
        } else {
          if (openWrap === w) openWrap = null;
          setTimeout(function () {
            if (!document.contains(a)) return;
            if (!w.classList.contains("sw-open")) {
              a.style.transition = ""; a.style.transform = "";
            }
          }, 280);
        }
      }
      function closeWrap(w) {
        if (!w || !document.contains(w)) { if (openWrap === w) openWrap = null; return; }
        const r = w.querySelector(".task-row, .td-row");
        const a = w.querySelector(".sw-acts");
        if (!r || !a) { if (openWrap === w) openWrap = null; return; }
        const aw = a.offsetWidth;
        if (aw) OPEN = aw;
        settle(w, r, a, false, 240);
      }

      document.addEventListener("pointerdown", function (e) {
        const t = e.target && e.target.closest ? e.target.closest(".sw-row") : null;
        if (!t) return;
        if (e.target.closest(".sw-act")) return;
        if (openWrap && openWrap !== t) closeWrap(openWrap);
        if (wrap === t) return;
        const r = t.querySelector(".task-row, .td-row");
        const a = t.querySelector(".sw-acts");
        if (!r || !a) return;
        if (a.offsetWidth) OPEN = a.offsetWidth;
        wrap = t; row = r; acts = a; pid = e.pointerId;
        sx = e.clientX; sy = e.clientY;
        base = t.classList.contains("sw-open") ? -OPEN : 0;
        cur = base; axis = null; moved = false; captured = false; samples.length = 0;
        a.style.transition = "none";
      }, { passive: true });

      document.addEventListener("pointermove", function (e) {
        if (!wrap || e.pointerId !== pid) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!axis) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
          if (axis === "y") {
            row.style.transition = ""; row.style.transform = "";
            acts.style.transition = ""; acts.style.transform = "";
            wrap = null; row = null; acts = null;
            return;
          }
          try { wrap.setPointerCapture(pid); captured = true; } catch (err) {}
          wrap.classList.add("sw-swiping");
        }
        moved = true;
        samples.push({ t: performance.now(), x: e.clientX });
        while (samples.length > 6) samples.shift();
        cur = base + dx;
        if (!queued) {
          queued = true;
          requestAnimationFrame(function () {
            queued = false;
            if (row && wrap) paint(rubber(cur));
          });
        }
        if (e.cancelable) e.preventDefault();
      }, { passive: false });

      function end(e) {
        if (!wrap || e.pointerId !== pid) return;
        const w = wrap, r = row, a = acts;
        wrap = null; row = null; acts = null;
        if (captured) { try { w.releasePointerCapture(pid); } catch (err) {} }
        captured = false;
        let vel = 0;
        if (samples.length > 1) {
          const a0 = samples[0], b0 = samples[samples.length - 1];
          vel = (b0.x - a0.x) / Math.max(b0.t - a0.t, 1);
        }
        if (moved) lastSwipe = Date.now();
        const v = Math.min(0, cur);
        let open;
        if (!base) open = v < -OPEN * 0.4 || vel < -0.4;
        else open = !(v > -OPEN * 0.6 || vel > 0.4);
        if (!moved) open = !!base;
        settle(w, r, a, open);
      }
      document.addEventListener("pointerup", end);
      document.addEventListener("pointercancel", end);

      /* 刚滑过就别当成点击；行开着时点行 = 先收起 */
      document.addEventListener("click", function (e) {
        const t = e.target && e.target.closest ? e.target.closest(".sw-row") : null;
        if (!t) return;
        if (e.target.closest(".sw-act")) return;
        const justSwiped = Date.now() - lastSwipe < 320;
        /* 刚滑完带出来的那次 click 只吞掉，不拿来收行——否则一松手就自己关回去 */
        if (justSwiped) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (openWrap === t) {
          e.stopPropagation();
          e.preventDefault();
          closeWrap(t);
        }
      }, true);
    })();
    window.addEventListener("resize", U.debounce(function () {
      if (V.state.view === "stats") V.drawCharts();
    }, 200));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();

