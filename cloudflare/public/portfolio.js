// Match Python round(float, 1). The only exactly representable decimal
// midpoints are .25 and .75. The latter already rounds to even with toFixed.
function round(value) {
  if (Math.abs(value % 1) === 0.25) return Math.trunc(value) + Math.sign(value) * 0.2;
  return Number(value.toFixed(1));
}

function rate(profit, cost) {
  return cost ? round(profit / cost * 100) : 0;
}

function share(bar, percentage, price) {
  const factor = percentage / 100;
  const grams = bar.grams * factor;
  const cost = bar.purchase_price * factor;
  const current_value = grams * price;
  return { grams, cost, current_value, profit_loss: current_value - cost };
}

export function calculateBar(bar, price) {
  const mine = share(bar, bar.ownership_percentage, price);
  return {
    id: bar.id,
    purchase_date: bar.purchase_date,
    bar_type: bar.bar_type,
    grams: round(bar.grams),
    purchase_price: round(bar.purchase_price),
    ownership_percentage: round(bar.ownership_percentage),
    notes: bar.notes ?? null,
    my_grams: round(mine.grams),
    my_cost: round(mine.cost),
    cost_per_gram: bar.grams ? round(bar.purchase_price / bar.grams) : 0,
    current_value: round(mine.current_value),
    profit_loss: round(mine.profit_loss),
    return_percentage: rate(mine.profit_loss, mine.cost),
    // Each participant is a share of the entire bar, with unrounded amounts.
    participants: (bar.participants ?? []).map(({ participant_name, ownership_percentage }) => ({
      participant_name,
      ownership_percentage,
      ...share(bar, ownership_percentage, price),
    })),
  };
}

// Compensated summation as in Python 3.12's sum() for floats.
function sum(metrics, key) {
  let total = 0;
  let correction = 0;
  for (const metric of metrics) {
    const value = metric[key];
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value)
      ? (total - next) + value
      : (value - next) + total;
    total = next;
  }
  return total + correction;
}

export function portfolio(bars, price) {
  const metrics = bars.map(bar => calculateBar(bar, price));
  const grams = sum(metrics, "my_grams");
  const cost = sum(metrics, "my_cost");
  const value = sum(metrics, "current_value");
  const summary = {
    total_grams: round(grams),
    total_cost: round(cost),
    current_value: round(value),
    profit_loss: round(value - cost),
    return_percentage: rate(value - cost, cost),
    num_bars: metrics.length,
    avg_cost_per_gram: grams ? round(cost / grams) : 0,
  };
  return { metrics, summary };
}

export function trajectory(metrics, price, today) {
  const ordered = [...metrics].sort((a, b) => a.purchase_date.localeCompare(b.purchase_date));
  let invested = 0;
  let grams = 0;
  const points = ordered.map(metric => {
    invested += metric.my_cost;
    grams += metric.my_grams;
    return {
      date: metric.purchase_date,
      invested: round(invested),
      value: round(price > 0 ? grams * price : invested),
    };
  });
  const last = points[points.length - 1];
  if (last && last.date !== today) points.push({ ...last, date: today });
  return points;
}

export function forecast(summary, price) {
  const portfolio_value = round(summary.total_grams * price);
  const profit = round(portfolio_value - summary.total_cost);
  return {
    target_price: round(price),
    portfolio_value,
    profit,
    return_percentage: rate(profit, summary.total_cost),
  };
}
