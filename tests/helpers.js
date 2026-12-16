// 回归测试公共加载器：模拟浏览器全局环境并加载前端脚本（非打包产物）
const path = require("path");
const jsDir = path.join(__dirname, "..", "src", "js");

function audioContextStub() {
  this.state = "running";
  this.createOscillator = () => ({ connect() {}, start() {}, stop() {} });
  this.createGain = () => ({ connect() {}, gain: {} });
  this.destination = {};
  this.resume = () => {};
  this.close = () => {};
}

function setup() {
  const mem = {};
  global.window = { dispatchEvent() {}, addEventListener() {}, AudioContext: audioContextStub, __TB_NO_DEMO: true };
  global.localStorage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => { mem[k] = String(v); },
    removeItem: (k) => { delete mem[k]; },
  };
  require(path.join(jsDir, "util.js"));
  global.U = global.window.U;
  require(path.join(jsDir, "store.js"));
  global.Store = global.window.Store;
  require(path.join(jsDir, "views.js"));
  return { U: global.U, Store: global.Store, V: global.window.V };
}

function reporter() {
  let pass = 0, fail = 0;
  function check(name, cond) {
    if (cond) { pass++; console.log("  PASS " + name); }
    else { fail++; console.log("  FAIL " + name); }
  }
  function finish(label) {
    console.log(label + ": " + pass + " passed, " + fail + " failed");
    process.exit(fail ? 1 : 0);
  }
  return { check, finish };
}

module.exports = { setup, reporter, jsDir };
