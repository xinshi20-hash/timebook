// 跨天时长与已实现盈亏算法回归
const { setup, reporter } = require("./helpers");
const { U } = setup();
const { check, finish } = reporter();

check("同日块时长", U.blockMin("09:00", "11:30") === 150);
check("跨天块时长(23:00-01:00)", U.blockMin("23:00", "01:00") === 120);
check("跨天判定", U.isOvernight("23:00", "01:00") === true);
check("同日判定", U.isOvernight("09:00", "11:30") === false);

// 已实现盈亏：移动加权平均结转，卖出手续费扣减
function realized(recs) {
  const h = { hold: 0, avgW: 0, realized: 0 };
  recs.forEach(r => {
    const sh = Number(r.shares || 0), pr = Number(r.price || 0), fee = Number(r.fee || 0);
    if (r.side === "buy") {
      const newHold = h.hold + sh;
      h.avgW = newHold > 0 ? (h.hold * h.avgW + sh * pr + fee) / newHold : 0;
      h.hold = newHold;
    } else {
      const close = Math.min(sh, h.hold);
      const carry = close * h.avgW;
      const netProceeds = sh * pr - fee;
      h.realized += netProceeds - carry;
      h.hold -= close;
    }
  });
  return h.realized;
}

const s1 = realized([{ side: "buy", shares: 100, price: 10, fee: 0 }, { side: "sell", shares: 50, price: 15, fee: 0 }]);
check("场景1 落袋盈利250", Math.abs(s1 - 250) < 1e-9);

const s2 = realized([{ side: "buy", shares: 100, price: 10, fee: 10 }, { side: "sell", shares: 50, price: 15, fee: 5 }]);
check("场景2 扣手续费后240", Math.abs(s2 - 240) < 1e-9);

const s3 = realized([{ side: "buy", shares: 100, price: 10, fee: 0 }, { side: "sell", shares: 120, price: 15, fee: 0 }]);
check("场景3 超卖按持仓成本结转800", Math.abs(s3 - 800) < 1e-9);

finish("batch4-1");
