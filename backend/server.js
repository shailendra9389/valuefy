const express = require("express");
const cors = require("cors");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();

const app = express();
const PORT = process.env.PORT || 4000;
const dbPath = path.join(__dirname, "..", "model_portfolio.db");
const db = new sqlite3.Database(dbPath);

app.use(cors());
app.use(express.json());

const ok = (res, data) => res.json(data);
const fail = (res, status, message) => res.status(status).json({ error: message });

const getHoldings = (clientId) =>
  new Promise((resolve, reject) => {
    db.all(
      "SELECT fund_id, fund_name, current_value FROM client_holdings WHERE client_id = ?",
      [clientId],
      (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      }
    );
  });

const getModelFunds = () =>
  new Promise((resolve, reject) => {
    db.all(
      "SELECT fund_id, fund_name, asset_class, allocation_pct FROM model_funds ORDER BY fund_id",
      [],
      (err, rows) => {
        if (err) return reject(err);
        resolve(rows || []);
      }
    );
  });

async function calculateRebalance(clientId) {
  const holdings = await getHoldings(clientId);
  const modelFunds = await getModelFunds();
  const total = holdings.reduce((sum, h) => sum + Number(h.current_value || 0), 0);
  const holdingMap = new Map(
    holdings.map((h) => [h.fund_id, { ...h, current_value: Number(h.current_value) }])
  );

  const items = [];
  let totalToBuy = 0;
  let totalToSell = 0;

  modelFunds.forEach((fund) => {
    const currentValue = holdingMap.get(fund.fund_id)?.current_value || 0;
    const currentPct = total ? (currentValue / total) * 100 : 0;
    const targetPct = Number(fund.allocation_pct);
    const drift = targetPct - currentPct;
    const amount = (drift / 100) * total;
    const action =
      amount > 0.5 ? "BUY" : amount < -0.5 ? "SELL" : "HOLD"; // small band treated as hold

    if (action === "BUY") totalToBuy += amount;
    if (action === "SELL") totalToSell += Math.abs(amount);

    items.push({
      fund_id: fund.fund_id,
      fund_name: fund.fund_name,
      current_value: currentValue,
      current_pct: currentPct,
      target_pct: targetPct,
      drift,
      action,
      amount: Math.round(Math.abs(amount)),
      post_rebalance_pct: targetPct,
      is_model_fund: 1,
    });
  });

  holdings.forEach((h) => {
    if (!modelFunds.find((m) => m.fund_id === h.fund_id)) {
      const currentPct = total ? (h.current_value / total) * 100 : 0;
      items.push({
        fund_id: h.fund_id,
        fund_name: h.fund_name,
        current_value: Number(h.current_value),
        current_pct: currentPct,
        target_pct: null,
        drift: null,
        action: "REVIEW",
        amount: Math.round(Number(h.current_value)),
        post_rebalance_pct: currentPct,
        is_model_fund: 0,
      });
    }
  });

  const netCashNeeded = totalToBuy - totalToSell;
  const summary = {
    total,
    total_to_buy: Math.round(totalToBuy),
    total_to_sell: Math.round(totalToSell),
    net_cash_needed: Math.round(netCashNeeded),
  };

  return { items, summary };
}

app.get("/api/clients/:clientId/holdings", async (req, res) => {
  try {
    const holdings = await getHoldings(req.params.clientId);
    const total = holdings.reduce((sum, h) => sum + Number(h.current_value), 0);
    ok(res, { holdings, total });
  } catch (err) {
    fail(res, 500, err.message);
  }
});

app.get("/api/model-funds", async (_req, res) => {
  try {
    const funds = await getModelFunds();
    ok(res, funds);
  } catch (err) {
    fail(res, 500, err.message);
  }
});

app.put("/api/model-funds", async (req, res) => {
  const funds = req.body;
  if (!Array.isArray(funds) || funds.length !== 5) {
    return fail(res, 400, "Expecting an array of five funds");
  }
  const totalPct = funds.reduce((sum, f) => sum + Number(f.allocation_pct || 0), 0);
  if (Math.round(totalPct) !== 100) {
    return fail(res, 400, "Allocation percentages must add up to 100");
  }
  const stmt = db.prepare(
    "UPDATE model_funds SET allocation_pct = ? WHERE fund_id = ?"
  );
  db.serialize(() => {
    funds.forEach((f) => {
      stmt.run([Number(f.allocation_pct), f.fund_id]);
    });
    stmt.finalize((err) => {
      if (err) return fail(res, 500, err.message);
      ok(res, { success: true });
    });
  });
});

app.get("/api/clients/:clientId/rebalance", async (req, res) => {
  try {
    const data = await calculateRebalance(req.params.clientId);
    ok(res, data);
  } catch (err) {
    fail(res, 500, err.message);
  }
});

app.post("/api/clients/:clientId/rebalance/save", async (req, res) => {
  try {
    const clientId = req.params.clientId;
    const { items, summary } = await calculateRebalance(clientId);
    const createdAt = new Date().toISOString();

    db.serialize(() => {
      db.run(
        `INSERT INTO rebalance_sessions 
          (client_id, created_at, portfolio_value, total_to_buy, total_to_sell, net_cash_needed, status)
         VALUES (?,?,?,?,?,?, 'PENDING')`,
        [
          clientId,
          createdAt,
          summary.total,
          summary.total_to_buy,
          summary.total_to_sell,
          summary.net_cash_needed,
        ],
        function (err) {
          if (err) return fail(res, 500, err.message);
          const sessionId = this.lastID;
          const stmt = db.prepare(
            `INSERT INTO rebalance_items 
              (session_id, fund_id, fund_name, action, amount, current_pct, target_pct, post_rebalance_pct, is_model_fund)
             VALUES (?,?,?,?,?,?,?,?,?)`
          );
          items.forEach((item) => {
            stmt.run([
              sessionId,
              item.fund_id,
              item.fund_name,
              item.action,
              item.amount,
              item.current_pct,
              item.target_pct,
              item.post_rebalance_pct,
              item.is_model_fund,
            ]);
          });
          stmt.finalize((stmtErr) => {
            if (stmtErr) return fail(res, 500, stmtErr.message);
            ok(res, { session_id: sessionId, created_at: createdAt });
          });
        }
      );
    });
  } catch (err) {
    fail(res, 500, err.message);
  }
});

app.get("/api/clients/:clientId/rebalance/history", (req, res) => {
  const { clientId } = req.params;
  db.all(
    `SELECT session_id, created_at, portfolio_value, total_to_buy, total_to_sell, net_cash_needed, status
     FROM rebalance_sessions WHERE client_id = ? ORDER BY datetime(created_at) DESC`,
    [clientId],
    (err, rows) => {
      if (err) return fail(res, 500, err.message);
      ok(res, rows || []);
    }
  );
});

app.use(express.static(path.join(__dirname, "..", "frontend", "dist")));
app.use((_req, res) => {
  res.sendFile(path.join(__dirname, "..", "frontend", "dist", "index.html"));
});

app.listen(PORT, () => {
  console.log(`API server listening on port ${PORT}`);
});
