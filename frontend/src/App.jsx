import { useEffect, useMemo, useState } from "react";
import "./App.css";

const CLIENT_ID = "C001";
const API = "http://localhost:4000/api";

export default function App() {
  const [tab, setTab] = useState("compare");
  const [modelFunds, setModelFunds] = useState([]);
  const [holdings, setHoldings] = useState([]);
  const [portfolioTotal, setPortfolioTotal] = useState(0);
  const [rebalance, setRebalance] = useState({ items: [], summary: {} });
  const [history, setHistory] = useState([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (tab === "compare") {
      loadRebalance();
    }
  }, [tab]);

  const loadAll = async () => {
    setMessage("");
    await Promise.all([loadModelFunds(), loadHoldings(), loadRebalance(), loadHistory()]);
  };

  const loadModelFunds = async () => {
    const res = await fetch(`${API}/model-funds`);
    const data = await res.json();
    setModelFunds(data);
  };

  const loadHoldings = async () => {
    const res = await fetch(`${API}/clients/${CLIENT_ID}/holdings`);
    const data = await res.json();
    setHoldings(data.holdings || []);
    setPortfolioTotal(data.total || 0);
  };

  const loadRebalance = async () => {
    const res = await fetch(`${API}/clients/${CLIENT_ID}/rebalance`);
    const data = await res.json();
    setRebalance(data);
  };

  const loadHistory = async () => {
    const res = await fetch(`${API}/clients/${CLIENT_ID}/rebalance/history`);
    const data = await res.json();
    setHistory(data);
  };

  const handleSaveRecommendation = async () => {
    setSaving(true);
    setMessage("");
    await fetch(`${API}/clients/${CLIENT_ID}/rebalance/save`, { method: "POST" });
    await Promise.all([loadHistory(), loadRebalance()]);
    setSaving(false);
    setMessage("Recommendation saved to history.");
  };

  const handleAllocationChange = (fundId, value) => {
    setModelFunds((prev) =>
      prev.map((f) =>
        f.fund_id === fundId ? { ...f, allocation_pct: Number(value) } : f
      )
    );
  };

  const totalAllocation = useMemo(
    () => modelFunds.reduce((sum, f) => sum + Number(f.allocation_pct || 0), 0),
    [modelFunds]
  );

  const savePlan = async () => {
    if (Math.round(totalAllocation) !== 100) {
      setMessage("Percentages must add up to 100.");
      return;
    }
    setMessage("");
    await fetch(`${API}/model-funds`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(modelFunds),
    });
    await loadRebalance();
    setMessage("Plan saved and numbers recalculated.");
  };

  const modelRows = rebalance.items.filter((i) => i.is_model_fund);
  const offPlanRows = rebalance.items.filter((i) => !i.is_model_fund);

  return (
    <div className="app">
      <header className="header">
        <h1>Wealth Builder 2025 — Amit Sharma</h1>
        <nav className="tabs">
          {[
            ["compare", "Comparison"],
            ["holdings", "Current Investments"],
            ["history", "History"],
            ["plan", "Edit Plan"],
          ].map(([key, label]) => (
            <button
              key={key}
              className={tab === key ? "tab active" : "tab"}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {message && <div className="flash">{message}</div>}

      {tab === "compare" && (
        <section>
          <div className="panel">
            <div className="panel-header">
              <h2>Plan vs Today</h2>
              <div className="panel-actions">
                <button onClick={loadRebalance}>Refresh</button>
                <button className="primary" onClick={handleSaveRecommendation} disabled={saving}>
                  {saving ? "Saving..." : "Save Recommendation"}
                </button>
              </div>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Fund</th>
                  <th>Target %</th>
                  <th>Today %</th>
                  <th>Drift</th>
                  <th>Action</th>
                  <th>Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {modelRows.map((row) => (
                  <tr key={row.fund_id}>
                    <td>{row.fund_name}</td>
                    <td>{row.target_pct?.toFixed(1)}%</td>
                    <td>{row.current_pct.toFixed(1)}%</td>
                    <td>{row.drift.toFixed(1)}%</td>
                    <td className={row.action.toLowerCase()}>{row.action}</td>
                    <td>₹{row.amount.toLocaleString("en-IN")}</td>
                  </tr>
                ))}
                {offPlanRows.map((row) => (
                  <tr key={row.fund_id} className="review">
                    <td>{row.fund_name}</td>
                    <td>—</td>
                    <td>{row.current_pct.toFixed(1)}%</td>
                    <td>—</td>
                    <td className="review">REVIEW</td>
                    <td>₹{row.amount.toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="summary">
              <div>
                <strong>Total to BUY</strong> ₹{rebalance.summary.total_to_buy?.toLocaleString("en-IN")}
              </div>
              <div>
                <strong>Total to SELL</strong> ₹{rebalance.summary.total_to_sell?.toLocaleString("en-IN")}
              </div>
              <div>
                <strong>Fresh money needed</strong> ₹{rebalance.summary.net_cash_needed?.toLocaleString("en-IN")}
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === "holdings" && (
        <section className="panel">
          <h2>Current Investments</h2>
          <table>
            <thead>
              <tr>
                <th>Fund</th>
                <th>Value (₹)</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h) => (
                <tr key={h.fund_id}>
                  <td>{h.fund_name}</td>
                  <td>₹{Number(h.current_value).toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="summary">
            <strong>Total portfolio</strong> ₹{portfolioTotal.toLocaleString("en-IN")}
          </div>
        </section>
      )}

      {tab === "history" && (
        <section className="panel">
          <h2>Past Recommendations</h2>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Portfolio (₹)</th>
                <th>Total Buy</th>
                <th>Total Sell</th>
                <th>Net Cash</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No recommendations saved yet.
                  </td>
                </tr>
              )}
              {history.map((s) => (
                <tr key={s.session_id}>
                  <td>{new Date(s.created_at).toLocaleString()}</td>
                  <td>₹{Number(s.portfolio_value).toLocaleString("en-IN")}</td>
                  <td>₹{Number(s.total_to_buy).toLocaleString("en-IN")}</td>
                  <td>₹{Number(s.total_to_sell).toLocaleString("en-IN")}</td>
                  <td>₹{Number(s.net_cash_needed).toLocaleString("en-IN")}</td>
                  <td>{s.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === "plan" && (
        <section className="panel">
          <div className="panel-header">
            <h2>Edit Recommended Plan</h2>
            <div className={`allocation-total ${Math.round(totalAllocation) === 100 ? "ok" : "warn"}`}>
              Total {totalAllocation.toFixed(1)}%
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Fund</th>
                <th>Target %</th>
              </tr>
            </thead>
            <tbody>
              {modelFunds.map((f) => (
                <tr key={f.fund_id}>
                  <td>{f.fund_name}</td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={f.allocation_pct}
                      onChange={(e) => handleAllocationChange(f.fund_id, e.target.value)}
                    />{" "}
                    %
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="actions">
            <button className="primary" onClick={savePlan}>
              Recalculate & Save
            </button>
            <button onClick={loadModelFunds}>Reset</button>
          </div>
        </section>
      )}
    </div>
  );
}
