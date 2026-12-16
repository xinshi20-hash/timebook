/* ui.js —— 弹窗 / 提示 */
(function () {
  const UI = {};
  let modalDepth = 0;

  /* 记住最后一次按下的位置：弹窗遮罩要从这个点长出来，关的时候再缩回去。
     只记两个数字，listener 是 passive 的，不拖滚动。 */
  let tapX = 0, tapY = 0, tapAt = 0;
  document.addEventListener("pointerdown", function (e) {
    tapX = e.clientX;
    tapY = e.clientY;
    tapAt = Date.now();
  }, { passive: true, capture: true });

  /* 软键盘高度：WebView 上键盘常常是悬浮覆盖，不挤压布局。
     这里用 visualViewport 反推出键盘占掉的高度写进 --kb，
     表单弹窗据此把底部内边距抬起来，保证整张卡落在键盘上方。 */
  let kbWired = false;
  UI.watchKeyboard = function () {
    if (kbWired || !window.visualViewport) return;
    kbWired = true;
    const vv = window.visualViewport;
    function sync() {
      const kh = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty("--kb", kh + "px");
      /* 部分 WebView 的 100vh 不随键盘重算，这里直接给出真实可视高度 */
      document.documentElement.style.setProperty("--vvh", Math.round(vv.height) + "px");
    }
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    sync();
  };

  UI.toast = function (msg, type, ms) {
    const root = U.$("#toast-root");
    if (!root) return;
    const el = document.createElement("div");
    el.className = "toast" + (type ? " " + type : "");
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () {
      el.style.transition = "opacity .25s";
      el.style.opacity = "0";
      setTimeout(function () {
        el.remove();
      }, 260);
    }, ms || 2400);
  };

  /* 带一个动作按钮的提示条：删除后悔药就靠它，超时自动消失 */
  UI.toastAction = function (msg, btnText, cb, ms) {
    const root = U.$("#toast-root");
    if (!root) return;
    const el = document.createElement("div");
    el.className = "toast ok undo-toast";
    el.innerHTML = '<span class="undo-msg"></span><button class="undo-btn" type="button"></button>';
    el.querySelector(".undo-msg").textContent = msg;
    const b = el.querySelector(".undo-btn");
    b.textContent = btnText || "撤销";
    root.appendChild(el);
    let done = false;
    const close = function () {
      if (done) return;
      done = true;
      el.style.transition = "opacity .25s";
      el.style.opacity = "0";
      setTimeout(function () { el.remove(); }, 260);
    };
    b.onclick = function () {
      if (done) return;
      close();
      if (cb) cb();
    };
    setTimeout(close, ms || 5000);
  };

  UI.modal = function (opts) {
    UI.watchKeyboard();
    const root = U.$("#modal-root");
    const prevFocus = document.activeElement;
    const mask = document.createElement("div");
    mask.className = "modal-mask" + (opts.cls ? " " + opts.cls : "");
    mask.innerHTML =
      '<div class="modal' + (opts.wide ? " wide" : "") + (opts.cls ? " " + opts.cls : "") + '">' +
      '<div class="modal-head"><h3>' + (opts.title || "") + "</h3>" + (opts.head || "") + "</div>" +
      '<div class="modal-body">' + (opts.body || "") + "</div>" +
      (opts.foot === null ? "" : '<div class="modal-foot">' + (opts.foot || "") + "</div>") +
      "</div>";
    root.appendChild(mask);
    /* 从触点扩散：遮罩以刚才按下的位置为圆心张开，卡片朝该点方向微微推入。
       超过 900ms 才开窗（比如键盘回车、程序触发）就不做，避免从左上角凭空长出来 */
    if (Date.now() - tapAt < 900) {
      const w = window.innerWidth, h = window.innerHeight;
      const far = Math.hypot(Math.max(tapX, w - tapX), Math.max(tapY, h - tapY)) + 12;
      mask.style.setProperty("--mx", tapX + "px");
      mask.style.setProperty("--my", tapY + "px");
      mask.style.setProperty("--mr", far + "px");
      mask.classList.add("grow-in");
      const el = U.$(".modal", mask);
      if (el) {
        /* 卡片朝触点方向挪 6px 再归位，读起来像「从这里展开」而不是「在中间弹出」 */
        const bx = Math.max(-8, Math.min(8, (tapX - w / 2) * 0.05));
        const by = Math.max(-8, Math.min(8, (tapY - h / 2) * 0.05));
        el.style.setProperty("--px", bx.toFixed(1) + "px");
        el.style.setProperty("--py", by.toFixed(1) + "px");
        el.classList.add("from-tap");
      }
    }
    modalDepth++;
    document.body.classList.add("modal-lock");

    let closing = false;
    function close() {
      /* 连点遮罩或重复调 close 时只关一次 */
      if (closing) return;
      closing = true;
      /* 先让弹窗里的输入框失焦，否则关窗后软键盘还赖在屏幕上 */
      const act = document.activeElement;
      if (act && act.blur && mask.contains(act)) act.blur();
      modalDepth = Math.max(0, modalDepth - 1);
      if (modalDepth === 0) document.body.classList.remove("modal-lock");
      if (opts.onClose) opts.onClose();
      /* 退场走和进场对称的一条路径：淡出同时往下沉一点，再摘掉节点 */
      mask.classList.add("leaving");
      setTimeout(function () {
        mask.remove();
        if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
      }, 190);
    }

    mask.addEventListener("click", function (e) {
      if (e.target === mask) close();
    });
    mask.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const box = U.$(".modal", mask);
      const focusables = box ? box.querySelectorAll("input, textarea, select, button, [tabindex]") : [];
      if (!focusables.length) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    const box = U.$(".modal", mask);
    const firstInput = box.querySelector("input, textarea, select");
    /* 日期、下拉这类控件不该一进来就抢焦点，否则软键盘立刻弹出来挡住半屏；
       业务层也可以显式传 noFocus 关掉自动聚焦 */
    const skipFocus = opts.noFocus || (firstInput && (firstInput.type === "date" || firstInput.tagName === "SELECT"));
    if (firstInput && !skipFocus) setTimeout(function () { firstInput.focus(); }, 40);

    if (opts.onMount) opts.onMount(box, close);
    if (U.segBind) U.segBind(box);
    /* 任何弹窗里的 20 色块统一在这里绑一次 */
    if (U.bindPickers) U.bindPickers(box);
    /* 颜色栏默认折叠成「+ 颜色」，点一下才展开 20 个圆点 */
    if (U.foldColor) U.foldColor(box);
    return { el: box, close: close };
  };

  UI.confirm = function (text, okText) {
    return new Promise(function (resolve) {
      /* close() 会触发 onClose 再 resolve(false)，先定结果再关，才不会被覆盖 */
      let done = false;
      function finish(v) {
        if (done) return;
        done = true;
        resolve(v);
      }
      const m = UI.modal({
        title: "确认操作",
        body: '<p class="muted" style="font-size:13px">' + U.esc(text) + "</p>",
        foot:
          '<button class="btn" data-x="no">取消</button>' +
          '<button class="btn btn-primary" data-x="yes">' + (okText || "确定") + "</button>",
        onMount: function (box, close) {
          U.$('[data-x="no"]', box).onclick = function () { finish(false); close(); };
          U.$('[data-x="yes"]', box).onclick = function () { finish(true); close(); };
        },
        onClose: function () { finish(false); },
      });
      return m;
    });
  };

  /* cls 可选：传 "wide" 让这一栏在 .form-grid 里独占一整行（色块网格需要） */
  UI.field = function (label, html, cls) {
    return '<div class="field' + (cls ? " " + cls : "") + '"><label>' + label + "</label>" + html + "</div>";
  };

  UI.pick = function (arr, value) {
    return arr
      .map(function (o) {
        const v = typeof o === "string" ? o : o.v;
        const t = typeof o === "string" ? o : o.t;
        return '<option value="' + U.esc(v) + '"' + (String(value) === String(v) ? " selected" : "") + ">" + U.esc(t) + "</option>";
      })
      .join("");
  };

  window.UI = UI;
})();
