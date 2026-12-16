/* store.js —— 数据层：本地存储 + 局域网同步 */
(function () {
  const KEY = "timebook.data.v1";
  const KINDS = ["notes", "tasks", "events", "anniv", "blocks", "focus", "courses", "courseTmpls", "lists", "accounts", "txns", "budgets", "gifts", "invests",
    "weights", "sleeps", "ratings", "stickies", "habits", "habitChecks", "convs", "diaries", "photos"];
  const KIND_OF = {
    notes: "note",
    tasks: "task",
    events: "event",
    anniv: "anniv",
    blocks: "block",
    focus: "focus",
    courses: "course",
    courseTmpls: "courseTmpl",
    lists: "list",
    accounts: "account",
    txns: "txn",
    budgets: "budget",
    gifts: "gift",
    invests: "invest",
    weights: "weight",
    sleeps: "sleep",
    ratings: "rating",
    stickies: "sticky",
    habits: "habit",
    habitChecks: "habitCheck",
    convs: "conv",
    diaries: "diary",
    photos: "photo",
  };
  const ARR_OF = {
    note: "notes",
    task: "tasks",
    event: "events",
    anniv: "anniv",
    block: "blocks",
    focus: "focus",
    course: "courses",
    courseTmpl: "courseTmpls",
    list: "lists",
    account: "accounts",
    txn: "txns",
    budget: "budgets",
    gift: "gifts",
    invest: "invests",
    weight: "weights",
    sleep: "sleeps",
    rating: "ratings",
    sticky: "stickies",
    habit: "habits",
    habitCheck: "habitChecks",
    conv: "convs",
    diary: "diaries",
    photo: "photos",
  };

  /* 回收站里每条记录的中文类别名 */
  const KIND_LABEL = {
    notes: "记事", tasks: "待办", events: "日程", anniv: "纪念日", blocks: "时间块",
    focus: "专注", courses: "课程", courseTmpls: "课表模版", lists: "清单",
    accounts: "账户", txns: "收支", budgets: "预算", gifts: "礼物", invests: "投资",
    weights: "体重", sleeps: "睡眠", ratings: "评分", stickies: "便签",
    habits: "打卡", habitChecks: "打卡记录", convs: "对话", diaries: "日记", photos: "照片",
  };

  /* 回收站里拿什么当标题：各集合字段不一样，按常见字段挨个试，全空就退回类别名 */
  function trashTitle(kind, x) {
    const pick = [x.title, x.name, x.text, x.content, x.body, x.note, x.memo, x.label, x.desc];
    for (let i = 0; i < pick.length; i++) {
      const v = pick[i];
      if (typeof v === "string" && v.trim()) return v.trim().slice(0, 40);
    }
    if (kind === "txns" && x.amount != null) return (x.type === "in" ? "收入 " : "支出 ") + x.amount;
    if (kind === "weights" && x.kg != null) return x.kg + " kg";
    if (kind === "focus" && x.minutes != null) return "专注 " + x.minutes + " 分钟";
    if (kind === "habitChecks" && x.date) return x.date + " 打卡";
    return KIND_LABEL[kind] || kind;
  }

  function mondayOf(d) {
    const x = new Date(d);
    const off = (x.getDay() + 6) % 7;
    x.setDate(x.getDate() - off);
    return U.fmtDate(x);
  }

  /* 学校作息：每天 6 节课 + 课后服务（按用户提供的作息表） */
  const DEFAULT_PERIODS = [
    { n: 1, start: "08:20", end: "08:55" },
    { n: 2, start: "09:15", end: "09:50" },
    { n: 3, start: "10:25", end: "11:00" },
    { n: 4, start: "11:15", end: "11:50" },
    { n: 5, start: "13:30", end: "14:05" },
    { n: 6, start: "14:40", end: "15:15" },
    { n: 7, start: "15:30", end: "17:30", name: "课后服务" },
  ];

  /* 早期版本用的 8 节课示例，命中这段签名就整体换成新作息 */
  const LEGACY_PERIODS_SIG = "08:00-08:45|08:55-09:40|10:00-10:45|10:55-11:40|13:30-14:15|14:25-15:10|15:30-16:15|16:25-17:10";

  function migratePeriods(d) {
    const s = d.settings;
    if (!s || !Array.isArray(s.periods) || s.periods.length !== 8) return;
    const sig = s.periods.map(function (p) { return p.start + "-" + p.end; }).join("|");
    if (sig !== LEGACY_PERIODS_SIG) return;
    const old = s.periods.slice();
    s.periods = DEFAULT_PERIODS.map(function (p) { return Object.assign({}, p); });
    /* 旧第 7、8 节已经不存在，把那些课并到课后服务并记住原来的时间，避免丢课 */
    (d.courses || []).forEach(function (c) {
      const p = old[(c.period || 1) - 1];
      if (!p || (c.period || 1) < 7) return;
      c.period = 7;
      c.customStart = p.start;
      c.customEnd = p.end;
    });
  }

  /* 整张课表：7 行（第 1-6 节 + 课后服务）× 周一到周五，取自用户提供的作息表 */
  const DEMO_TABLE = [
    ["数学", "外语", "语文", "数学", "外语"],
    ["语文", "体育与健康", "造型·美术", "语文", "语文"],
    ["校本课程（体育与健康）", "造型·美术", "语文", "体育与健康", "唱游·音乐"],
    ["综合实践活动", "语文", "劳动", "语文", "数学"],
    ["唱游·音乐", "道德与法治", "校本课程（班队活动）", "科学", "体育与健康"],
    ["科学", "语文", "体育与健康", "道德与法治", "“博·乐”时光"],
    ["课后服务", "课后服务", "课后服务", "课后服务（体育活动课）", "课后服务"],
  ];
  /* 15 门课一对一配色，15 色互不相同，方便一眼分辨 */
  const DEMO_COLORS = {
    "数学": "blue",
    "语文": "rose",
    "外语": "cyan",
    "体育与健康": "green",
    "校本课程（体育与健康）": "lime",
    "造型·美术": "purple",
    "唱游·音乐": "magenta",
    "科学": "teal",
    "道德与法治": "indigo",
    "综合实践活动": "accent",
    "劳动": "olive",
    "校本课程（班队活动）": "brown",
    "“博·乐”时光": "amber",
    "课后服务": "slate",
    "课后服务（体育活动课）": "red",
  };

  function courseRecord(name, weekday, period, weeks) {
    const now = Date.now();
    return {
      id: U.uid(), createdAt: now, deleted: false, updatedAt: now,
      name: name, teacher: "", room: "",
      weekday: weekday, period: period,
      customStart: "", customEnd: "",
      weekType: "all", fromWeek: 1, toWeek: weeks,
      color: DEMO_COLORS[name] || "slate",
    };
  }

  /* 新库直接铺满整张课表；旧库交给「课表模版」里的内置课表或自己存的模版补进 */
  function seedCourses(d) {
    const weeks = d.settings.totalWeeks || 20;
    DEMO_TABLE.forEach(function (row, i) {
      row.forEach(function (name, j) {
        if (!name) return;
        d.courses.push(courseRecord(name, j + 1, i + 1, weeks));
      });
    });
  }

  /* 示例记录：每个有新建功能的页面铺几条，方便同步与功能走查。
     只在集合为空时补；整库只做一次（meta.demoSeedV） */
  const DEMO_IMG =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">' +
        '<rect width="320" height="320" fill="#DFE8F4"/>' +
        '<circle cx="160" cy="128" r="44" fill="#426CA2" opacity="0.45"/>' +
        '<rect x="96" y="196" width="128" height="10" rx="5" fill="#426CA2" opacity="0.28"/>' +
        '<text x="160" y="250" font-size="19" text-anchor="middle" fill="#586D7F">示例照片</text>' +
        "</svg>"
    );

  function seedDemo(d) {
    /* 回归测试用空库口径时把它关掉，示例数据不参与断言 */
    if (window.__TB_NO_DEMO) {
      d.meta.demoSeedV = Date.now();
      return;
    }
    const today = U.todayStr();
    const day = function (n) { return U.addDays(today, n); };
    const now = Date.now();
    function mk(o) {
      return Object.assign({ id: U.uid(), createdAt: now, deleted: false, updatedAt: now }, o);
    }

    if (!d.diaries.length) {
      d.diaries.push(mk({ date: today, title: "今天的三件小事", mood: "good", weather: "晴",
        text: "早起把窗推开，风是凉的。上午把要做的事列了一遍，下午一件件划掉。晚上读了几页书，心里很安静。" }));
      d.diaries.push(mk({ date: day(-1), title: "", mood: "plain", weather: "多云",
        text: "今天走了一万步，脚有点酸，但睡得着。" }));
      d.diaries.push(mk({ date: day(-2), title: "周末的厨房", mood: "great", weather: "晴",
        text: "煮了一锅汤，切菜的时候听电台。汤滚了很久，屋子里都是味道。" }));
    }

    if (!d.blocks.length) {
      d.blocks.push(mk({ date: today, start: "09:00", end: "10:30", title: "集中写方案", color: "blue" }));
      d.blocks.push(mk({ date: today, start: "14:00", end: "15:00", title: "和同事对进度", color: "teal" }));
      d.blocks.push(mk({ date: day(-1), start: "20:00", end: "21:00", title: "运动", color: "green" }));
    }

    if (!d.lists.length) {
      d.lists.push(mk({ name: "本周采购", color: "lime", fields: ["数量", "预算"], tmpl: false }));
    }

    if (!d.tasks.length) {
      const l = d.lists[0];
      const lid = l ? l.id : "";
      d.tasks.push(mk({ date: today, title: "买菜：番茄 / 鸡蛋 / 面条", note: "顺路去菜场", time: "17:30", done: false, listId: lid }));
      d.tasks.push(mk({ date: today, title: "给窗台的绿萝换土", note: "新土在阳台", time: "18:20", done: false, listId: lid }));
      d.tasks.push(mk({ date: day(1), title: "取三号柜的快递", note: "", time: "", done: false, listId: lid }));
      d.tasks.push(mk({ date: today, title: "回电话给房东", note: "问一下水电", time: "10:00", done: false, listId: "" }));
      d.tasks.push(mk({ date: day(2), title: "把旧书整理出去", note: "", time: "", done: false, listId: "" }));
      d.tasks.push(mk({ date: day(-1), title: "交电费", note: "", time: "", done: true, listId: "", doneAt: now }));
    }

    if (!d.txns.length) {
      d.txns.push(mk({ date: today, dir: "expense", amount: 38.5, category: "餐饮", note: "午饭" }));
      d.txns.push(mk({ date: day(-1), dir: "expense", amount: 126, category: "日用", note: "洗衣液和纸巾" }));
      d.txns.push(mk({ date: day(-2), dir: "income", amount: 800, category: "兼职", note: "改稿费" }));
    }

    if (!d.anniv.length) {
      d.anniv.push(mk({ date: "2019-05-20", title: "在一起的日子", yearly: true, mode: "up", note: "" }));
      d.anniv.push(mk({ date: "1994-10-01", title: "妈妈的生日", yearly: true, mode: "up", note: "" }));
      d.anniv.push(mk({ date: day(9), title: "体检预约", yearly: false, mode: "down", note: "空腹" }));
    }

    /* 体重、睡眠已经并入打卡的“记数值”习惯，不再演示这两类原始记录；
       否则清空后一重启又会冒出几条假数据 */

    if (!d.stickies.length) {
      d.stickies.push(mk({ text: "冰箱里有昨天剩的汤，记得热一下", color: "gold" }));
      d.stickies.push(mk({ text: "给妈妈打电话，问她腰还疼不疼", color: "rose" }));
      d.stickies.push(mk({ text: "书单：城南旧事 / 我们仨", color: "green" }));
    }

    if (!d.habits.length) {
      d.habits.push(mk({ name: "早起", color: "amber" }));
      d.habits.push(mk({ name: "喝水 8 杯", color: "cyan" }));
      d.habits.push(mk({ name: "散步 30 分钟", color: "green" }));
    }
    if (!d.habitChecks.length && d.habits.length) {
      d.habits.slice(0, 3).forEach(function (h, hi) {
        [0, 1, 3].forEach(function (back) {
          if (hi === 1 && back === 3) return;
          d.habitChecks.push(mk({ habitId: h.id, date: day(-back) }));
        });
      });
    }

    if (!d.photos.length) {
      d.photos.push(mk({ date: today, note: "窗台上的新叶子", img: DEMO_IMG, score: 8 }));
      d.photos.push(mk({ date: day(-1), note: "傍晚的天空", img: DEMO_IMG, score: 9 }));
      d.photos.push(mk({ date: day(-2), note: "厨房的一角", img: DEMO_IMG, score: 6 }));
    }

  }

  function defaults() {
    const d = {
      v: 1,
      notes: [],
      tasks: [],
      events: [],
      anniv: [],
      blocks: [],
      focus: [],
      courses: [],
      courseTmpls: [],
      lists: [],
      accounts: [],
      txns: [],
      budgets: [],
      gifts: [],
      invests: [],
      weights: [],
      sleeps: [],
      ratings: [],
      stickies: [],
      habits: [],
      habitChecks: [],
      convs: [],
      diaries: [],
      photos: [],
      settings: {
        theme: "light",
        tone: "warm",
        bg: "spring",
        customBg: "",
        syncUrl: "",
        syncPass: "",
        device: "我的电脑",
        autoSync: true,
        pomodoro: 25,
        rest: 5,
        dayStart: 6,
        weekStart: "mon",
        remind: true,
        sysRemind: true,
        remindSound: true,
        leadMin: 0,
        annivRemind: true,
        annivAhead: 7,
        /* 2026-12 新增：首屏视图、免打扰时段、界面密度、减少动效 */
        homeView: "calendar",
        dndOn: false,
        dndFrom: "22:00",
        dndTo: "07:00",
        density: "normal",
        reduceMotion: false,
        /* 每日收尾提醒：到点汇总当天还剩几件没做完 */
        dailyReview: false,
        dailyReviewAt: "21:30",
        /* 本机自动备份：每天第一次打开时存一份，保留最近 7 份 */
        autoBackup: true,
        backupKeep: 7,
        weightGoal: 0,
        sleepGoal: 8,
        termStart: mondayOf(new Date()),
        totalWeeks: 20,
        periods: DEFAULT_PERIODS.map(function (p) { return Object.assign({}, p); }),
      },
      meta: { lastSyncAt: 0, lastPushAt: 0, lastLocalPush: 0, deviceId: U.uid(), createdAt: Date.now(), historyFetchAt: 0, historyFetchDate: "", historyOk: false, fired: {} },
    };
    seedCourses(d);
    seedDemo(d);
    d.meta.demoSeedV = Date.now();
    return d;
  }

  let db = load();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      const parsed = JSON.parse(raw);
      const base = defaults();
      /* 必须在合并 base.meta 之前读：base 是刚生成的样例库，已带 demoSeedV 标记 */
      const hadSeed = !!(parsed.meta && parsed.meta.demoSeedV);
      KINDS.forEach(function (k) {
        if (!Array.isArray(parsed[k])) parsed[k] = [];
      });
      parsed.settings = Object.assign(base.settings, parsed.settings || {});
      parsed.meta = Object.assign(base.meta, parsed.meta || {});
      migratePeriods(parsed);
      if (!(parsed.courses || []).filter(function (c) { return !c.deleted; }).length) seedCourses(parsed);
      /* 已有库第一次升级上来：把示例记录补进空的集合，之后不再重复 */
      if (!hadSeed) {
        seedDemo(parsed);
        parsed.meta.demoSeedV = Date.now();
        try {
          localStorage.setItem(KEY, JSON.stringify(parsed));
        } catch (e) {}
      }
      return parsed;
    } catch (e) {
      return defaults();
    }
  }

  let saveTimer = 0;
  function save(silent) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(KEY, JSON.stringify(db));
      } catch (e) {
        console.warn("保存失败", e);
      }
    }, 60);
    if (!silent) notify();
  }

  function notify() {
    window.dispatchEvent(new CustomEvent("tb:data"));
  }

  /* 待办被改状态、改时间或删掉时单独喊一声，带上改动之前的日期与时刻：
     通知栏里那条提醒的 key 是用旧的日期时刻拼出来的，用新值去撤必然撤空。
     撤不撤由上层决定，存储层只负责报信 */
  function touchTask(id, old) {
    try {
      window.dispatchEvent(
        new CustomEvent("tb:task-touch", {
          detail: { id: id, date: (old && old.date) || "", time: (old && old.time) || "" },
        })
      );
    } catch (e) {}
  }

  const Store = {
    KINDS: KINDS,
    get db() {
      return db;
    },
    get settings() {
      return db.settings;
    },
    get meta() {
      return db.meta;
    },

    list: function (kind) {
      return (db[kind] || []).filter(function (x) {
        return !x.deleted;
      });
    },

    find: function (kind, id) {
      return (db[kind] || []).find(function (x) {
        return x.id === id;
      }) || null;
    },

    /* 把整张课表补进课表：同一天同一节次已经有课就跳过，返回新增条数 */
    seedTimetable: function () {
      const weeks = db.settings.totalWeeks || 20;
      const exist = {};
      (db.courses || []).filter(function (x) { return !x.deleted; }).forEach(function (c) {
        exist[c.weekday + "-" + c.period] = true;
      });
      let n = 0;
      DEMO_TABLE.forEach(function (row, i) {
        row.forEach(function (name, j) {
          if (!name) return;
          const key = (j + 1) + "-" + (i + 1);
          if (exist[key]) return;
          db.courses.unshift(courseRecord(name, j + 1, i + 1, weeks));
          exist[key] = true;
          n++;
        });
      });
      if (n) save();
      return n;
    },

    add: function (kind, item) {
      const now = Date.now();
      const rec = Object.assign({ id: U.uid(), createdAt: now, deleted: false }, item, {
        updatedAt: now,
      });
      db[kind].unshift(rec);
      save();
      return rec;
    },

    update: function (kind, id, patch) {
      const rec = (db[kind] || []).find(function (x) {
        return x.id === id;
      });
      if (!rec) return null;
      const old = { date: rec.date, time: rec.time };
      Object.assign(rec, patch, { updatedAt: Date.now() });
      if (
        kind === "tasks" &&
        patch &&
        (patch.done !== undefined || patch.date !== undefined || patch.time !== undefined)
      ) {
        touchTask(id, old);
      }
      save();
      return rec;
    },

    remove: function (kind, id) {
      const rec = (db[kind] || []).find(function (x) {
        return x.id === id;
      });
      if (!rec) return;
      const old = { date: rec.date, time: rec.time };
      rec.deleted = true;
      rec.updatedAt = Date.now();
      if (kind === "tasks") touchTask(id, old);
      save();
    },

    /* 回收站：删除只是打标记，记录原样留在库里。这里把打标记的挑出来，
       让用户能看出删了什么、哪天删的，再决定恢复还是彻底清掉 */
    trash: function () {
      const out = [];
      KINDS.forEach(function (k) {
        (db[k] || []).forEach(function (x) {
          if (!x.deleted) return;
          out.push({
            kind: k,
            kindLabel: KIND_LABEL[k] || k,
            id: x.id,
            title: trashTitle(k, x),
            at: x.updatedAt || x.createdAt || 0,
          });
        });
      });
      out.sort(function (a, b) {
        return b.at - a.at;
      });
      return out;
    },

    restore: function (kind, id) {
      const rec = (db[kind] || []).find(function (x) {
        return x.id === id;
      });
      if (!rec || !rec.deleted) return false;
      rec.deleted = false;
      rec.updatedAt = Date.now();
      save();
      return true;
    },

    /* 只从这台机器的库里抹掉，不再参与同步；对端若有副本，下次同步还会回来 */
    purgeOne: function (kind, id) {
      const arr = db[kind] || [];
      const i = arr.findIndex(function (x) {
        return x.id === id;
      });
      if (i < 0) return false;
      arr.splice(i, 1);
      save();
      return true;
    },

    purge: function () {
      KINDS.forEach(function (k) {
        db[k] = [];
      });
      db.meta.lastSyncAt = 0;
      save();
    },

    setSetting: function (key, value) {
      db.settings[key] = value;
      save();
    },

    /* 推进同步水位（meta 里的 lastPushAt / lastLocalPush），只进不退 */
    markPushed: function (slot, ts) {
      if (!slot) return;
      const t = ts || 0;
      if ((db.meta[slot] || 0) < t) db.meta[slot] = t;
      save(true);
    },

    exportJSON: function () {
      return JSON.stringify(db, null, 2);
    },

    importJSON: function (text) {
      const data = JSON.parse(text);
      if (!data || typeof data !== "object") throw new Error("文件内容不是有效的时光簿数据");
      KINDS.forEach(function (k) {
        if (Array.isArray(data[k])) {
          data[k].forEach(function (item) {
            if (item && item.id) {
              Store.upsertRecord(Object.assign({ kind: KIND_OF[k] }, item));
            }
          });
        }
      });
      if (data.settings) {
        const keep = { syncUrl: db.settings.syncUrl, device: db.settings.device };
        db.settings = Object.assign(db.settings, data.settings, keep);
      }
      save();
    },

    /* 整库替换，给「从备份恢复」用。
       导入（importJSON）是合并语义，恢复要的是「回到那一刻」，所以这里清空重填；
       同步地址、同步密码与设备名单独保住，免得恢复完连不上对端 */
    replaceAll: function (text) {
      const data = JSON.parse(text);
      if (!data || typeof data !== "object") throw new Error("备份内容不是有效的时光簿数据");
      const keepSync = {
        syncUrl: db.settings.syncUrl,
        syncPass: db.settings.syncPass,
        device: db.settings.device,
      };
      const next = defaults();
      KINDS.forEach(function (k) {
        if (Array.isArray(data[k])) next[k] = data[k];
      });
      next.settings = Object.assign(next.settings, data.settings || {}, keepSync);
      next.meta = Object.assign(next.meta, data.meta || {});
      migratePeriods(next);
      db = next;
      save();
      const counts = {};
      KINDS.forEach(function (k) { counts[k] = next[k].length; });
      return counts;
    },

    /* ---------- 同步 ---------- */
    /* sinceTs 为 0 或省略时导出全部；否则只导出 updatedAt 更晚的记录。
       照片的 base64 也在记录里，全量导出的请求体会随照片数量线性膨胀，
       所以上行必须走增量，见 pushPlan。 */
    buildRecords: function (sinceTs) {
      const out = [];
      const since = sinceTs || 0;
      KINDS.forEach(function (k) {
        (db[k] || []).forEach(function (item) {
          if (!item || !item.id) return;
          if (since > 0 && (item.updatedAt || 0) <= since) return;
          out.push(Object.assign({}, item, { kind: KIND_OF[k] }));
        });
      });
      return out;
    },

    /* 把记录切成多批，单批不超过 maxChars 个字符、maxCount 条。
       照片 base64 是纯 ASCII，字符数约等于字节数，用它当体积上界足够准。 */
    splitBatches: function (records, maxChars, maxCount) {
      const limit = maxChars || 1200000;
      const cap = maxCount || 200;
      const batches = [];
      let cur = [];
      let size = 0;
      (records || []).forEach(function (r) {
        let len = 512;
        try {
          len = JSON.stringify(r).length;
        } catch (e) {
          len = 4096;
        }
        if (cur.length && (size + len > limit || cur.length >= cap)) {
          batches.push(cur);
          cur = [];
          size = 0;
        }
        cur.push(r);
        size += len;
      });
      if (cur.length) batches.push(cur);
      return batches;
    },

    /* 生成上行计划：slot 是 meta 里记水位用的字段名，
       maxTs 取本批快照里最大的 updatedAt，全部批次成功后才写回，
       这样同步过程中新写入的记录不会被漏掉。 */
    pushPlan: function (slot) {
      const since = db.meta[slot] || 0;
      const records = Store.buildRecords(since);
      let maxTs = since;
      records.forEach(function (r) {
        const t = r.updatedAt || 0;
        if (t > maxTs) maxTs = t;
      });
      const batches = Store.splitBatches(records);
      return { batches: batches.length ? batches : [[]], maxTs: maxTs, count: records.length };
    },

    upsertRecord: function (rec) {
      const kind = rec.kind;
      const arrName = ARR_OF[kind];
      if (!arrName || !rec.id) return false;
      const arr = db[arrName];
      const idx = arr.findIndex(function (x) {
        return x.id === rec.id;
      });
      const incoming = Object.assign({}, rec);
      delete incoming.kind;
      const incTs = incoming.updatedAt || 0;
      if (idx === -1) {
        if (incoming.deleted) return false;
        arr.push(incoming);
        return true;
      }
      const local = arr[idx];
      if ((local.updatedAt || 0) >= incTs) return false;
      arr[idx] = Object.assign({}, local, incoming);
      return true;
    },

    applyRecords: function (records) {
      let changed = 0;
      (records || []).forEach(function (r) {
        if (Store.upsertRecord(r)) changed++;
      });
      if (changed) save();
      return changed;
    },

    /* 落地远端返回的增量数据，刷新最后同步时间；供 Rust 直连与 WebView fetch 两条路径复用 */
    applyRemote: function (data) {
      const changed = Store.applyRecords((data && data.records) || []);
      db.meta.lastSyncAt = (data && data.serverTime) || Date.now();
      db.meta.lastSyncAtLocal = Date.now();
      save(true);
      notify();
      return { changed: changed, total: (data && data.total) || 0 };
    },

    normalizeUrl: function (url) {
      let u = String(url || "").trim();
      if (!u) return "";
      if (!/^https?:\/\//i.test(u)) u = "http://" + u;
      return u.replace(/\/+$/, "");
    },

    syncHeaders: function () {
      const h = { "Content-Type": "application/json" };
      h["X-Sync-Pass"] = db.settings.syncPass || "";
      return h;
    },

    testServer: function (url) {
      const base = Store.normalizeUrl(url);
      if (!base) return Promise.reject(new Error("请先填写同步服务器地址"));
      const ctrl = new AbortController();
      const timer = setTimeout(function () {
        ctrl.abort();
      }, 6000);
      return fetch(base + "/api/info", { signal: ctrl.signal, headers: Store.syncHeaders() })
        .then(function (res) {
          clearTimeout(timer);
          if (res.status === 401) throw new Error("口令不正确，同步被拒绝（401）");
          if (!res.ok) throw new Error("服务器返回 " + res.status);
          return res.json();
        })
        .catch(function () {
          clearTimeout(timer);
          throw new Error("连接失败：请确认电脑端已启动同步服务，且两台设备在同一 WiFi");
        });
    },

    /* 发一批记录到 `/api/sync`；pull 为 true 时才请求对方返回增量记录，
       cursor 用于把大批量下行分成多页拉取 */
    syncBatch: function (base, records, pull, cursor) {
      const url = base || Store.normalizeUrl(db.settings.syncUrl);
      if (!url) return Promise.reject(new Error("请先在设置里填写同步服务器地址"));
      const payload = {
        since: pull ? db.meta.lastSyncAt || 0 : 0,
        pull: !!pull,
        paged: !!pull,
        device: db.settings.device,
        records: records || [],
      };
      if (pull && cursor) {
        payload.cursorTs = cursor.ts || 0;
        payload.cursorId = cursor.id || "";
      }
      const ctrl = new AbortController();
      const timer = setTimeout(function () {
        ctrl.abort();
      }, 30000);
      return fetch(url + "/api/sync", {
        method: "POST",
        headers: Store.syncHeaders(),
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      })
        .then(function (res) {
          clearTimeout(timer);
          if (res.status === 401) throw new Error("口令不正确，同步被拒绝（401）");
          if (!res.ok) throw new Error("服务器返回 " + res.status);
          return res.json();
        })
        .catch(function (e) {
          clearTimeout(timer);
          const msg = (e && e.message) || "";
          if (msg.indexOf("口令") >= 0 || msg.indexOf("服务器返回") >= 0) throw e;
          throw new Error("同步失败：网络不通或电脑端服务未启动");
        });
    },

    /* 按页拉取对方增量，直到 nextCursor 为空。
       send(records, pull, cursor) 由调用方提供，负责走 Rust 直连还是 fetch。
       每拉一页就落地一次，避免几百条记录（含照片）同时堆在内存里。 */
    syncPages: function (send) {
      let changed = 0;
      let serverTime = 0;
      let pages = 0;
      let cursor = null;
      const step = function () {
        pages++;
        if (pages > 500) return Promise.resolve({ changed: changed, serverTime: serverTime, pages: pages });
        return send([], true, cursor).then(function (d) {
          changed += Store.applyRecords((d && d.records) || []);
          if (!serverTime && d && d.serverTime) serverTime = d.serverTime;
          const nc = d && d.nextCursor;
          if (nc && typeof nc.ts === "number") {
            cursor = { ts: nc.ts, id: nc.id || "" };
            return step();
          }
          return { changed: changed, serverTime: serverTime, pages: pages };
        });
      };
      return step();
    },

    sync: function () {
      const base = Store.normalizeUrl(db.settings.syncUrl);
      if (!base) return Promise.reject(new Error("请先在设置里填写同步服务器地址"));
      const plan = Store.pushPlan("lastPushAt");
      const send = function (records, pull, cursor) {
        return Store.syncBatch(base, records, pull, cursor);
      };
      const pushAll = function () {
        if (!plan.count) return Promise.resolve();
        let i = 0;
        const step = function () {
          if (i >= plan.batches.length) return Promise.resolve();
          const batch = plan.batches[i];
          i++;
          return send(batch, false, null).then(step);
        };
        return step();
      };
      return pushAll()
        .then(function () { return Store.syncPages(send); })
        .then(function (r) {
          db.meta.lastSyncAt = r.serverTime || Date.now();
          db.meta.lastSyncAtLocal = Date.now();
          Store.markPushed("lastPushAt", plan.maxTs);
          save(true);
          notify();
          return { changed: r.changed, pages: r.pages, batches: plan.batches.length };
        });
    },

    lastSyncText: function () {
      const t = db.meta.lastSyncAtLocal;
      if (!t) return "尚未同步";
      return U.relTime(t) + "同步过";
    },

    noteHistoryFetch: function (ok) {
      db.meta.historyFetchAt = Date.now();
      db.meta.historyFetchDate = U.todayStr();
      db.meta.historyOk = !!ok;
      save(true);
    },

    isFired: function (key) {
      return !!(db.meta.fired && db.meta.fired[key]);
    },
    markFired: function (key) {
      const fired = (db.meta.fired = db.meta.fired || {});
      const today = U.todayStr();
      Object.keys(fired).forEach(function (k) {
        const parts = k.split(":");
        if (parts[2] && parts[2] < today) delete fired[k];
      });
      fired[key] = true;
      save(true);
    },
  };

  window.Store = Store;
})();

