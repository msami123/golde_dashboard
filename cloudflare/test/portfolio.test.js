import assert from "node:assert/strict";
import test from "node:test";
import { calculateBar, forecast, portfolio, trajectory } from "../public/portfolio.js";

const whole = {
  id: 1, purchase_date: "2026-02-01", purchase_price: 4800, grams: 10,
  bar_type: "سبيكة", ownership_percentage: 100, notes: null, participants: [],
};
const shared = {
  ...whole, id: 2, purchase_date: "2026-01-01", purchase_price: 10000,
  grams: 20, ownership_percentage: 50, notes: "مشتركة",
  participants: [{ participant_name: "شريك", ownership_percentage: 50 }],
};

test("a shared bar keeps full purchase details and values each person's share independently", () => {
  assert.deepEqual(calculateBar(shared, 550), {
    ...shared, my_grams: 10, my_cost: 5000, cost_per_gram: 500, current_value: 5500,
    profit_loss: 500, return_percentage: 10,
    participants: [{
      ...shared.participants[0], grams: 10, cost: 5000, current_value: 5500, profit_loss: 500,
    }],
  });
});

test("the wallet totals only the owner's shares and weights return by cost", () => {
  const { metrics, summary } = portfolio([whole, shared], 550);
  assert.deepEqual(metrics.map(m => m.id), [1, 2]);
  assert.deepEqual(summary, {
    total_grams: 20, total_cost: 9800, current_value: 11000, profit_loss: 1200,
    return_percentage: 12.2, num_bars: 2, avg_cost_per_gram: 490,
  });
});

test("rounding matches Python at exact ties and decimal midpoints stored just below a tie", () => {
  const bar = { ...shared, grams: 2.5, purchase_price: 3 };
  const { metrics: [metric], summary } = portfolio([bar, bar], 1);
  assert.equal(metric.my_grams, 1.2);
  assert.equal(metric.participants[0].grams, 1.25);
  assert.equal(metric.profit_loss, -0.2);
  assert.equal(metric.return_percentage, -16.7);
  assert.equal(summary.total_grams, 2.4);
  assert.equal(summary.profit_loss, -0.6);
  assert.equal(calculateBar({ ...whole, grams: 1.75, purchase_price: 1.15 }, 1).grams, 1.8);
  assert.equal(calculateBar({ ...whole, purchase_price: 1.15 }, 1).my_cost, 1.1);
});

test("trajectory preserves input order, accumulates by date and appends today once", () => {
  const { metrics } = portfolio([whole, shared], 550);
  assert.deepEqual(trajectory(metrics, 550, "2026-03-01"), [
    { date: "2026-01-01", invested: 5000, value: 5500 },
    { date: "2026-02-01", invested: 9800, value: 11000 },
    { date: "2026-03-01", invested: 9800, value: 11000 },
  ]);
  assert.deepEqual(trajectory(metrics, 0, "2026-02-01"), [
    { date: "2026-01-01", invested: 5000, value: 5000 },
    { date: "2026-02-01", invested: 9800, value: 9800 },
  ]);
  assert.deepEqual(metrics.map(m => m.id), [1, 2]);
});

test("forecast uses the unrounded target price and rounds value before computing return", () => {
  assert.deepEqual(forecast({ total_grams: 5, total_cost: 10 }, 1.85), {
    target_price: 1.9, portfolio_value: 9.2, profit: -0.8, return_percentage: -8,
  });
});

test("an empty portfolio and zero costs stay finite", () => {
  const { metrics, summary } = portfolio([], 550);
  assert.deepEqual(summary, {
    total_grams: 0, total_cost: 0, current_value: 0, profit_loss: 0,
    return_percentage: 0, num_bars: 0, avg_cost_per_gram: 0,
  });
  assert.deepEqual(trajectory(metrics, 550, "2026-02-01"), []);
  assert.equal(forecast(summary, 600).return_percentage, 0);
  const free = calculateBar({ ...whole, grams: 0, purchase_price: 0 }, 550);
  assert.equal(free.cost_per_gram, 0);
  assert.equal(free.return_percentage, 0);
});
