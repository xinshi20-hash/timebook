// 回归测试入口：依次运行 tests 下全部 *.test.js，任一失败则退出码为 1
// 运行方式：node tests/run-all.js
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const files = fs.readdirSync(__dirname).filter((f) => f.endsWith(".test.js")).sort();
let failed = 0;

for (const f of files) {
  console.log("\n=== " + f + " ===");
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}

console.log("\n套件结果：" + (files.length - failed) + "/" + files.length + " 组通过");
process.exit(failed ? 1 : 0);
