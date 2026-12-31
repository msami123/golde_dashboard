import test from "node:test";
import assert from "node:assert/strict";
import { graph, interval } from "../public/chart.js";
import { sampleBars } from "../public/fixtures.js";
import { portfolio, trajectory } from "../public/portfolio.js";

const series = [
  {date:"2026-12-12",value:220,invested:180},
  {date:"2027-03-09",value:420,invested:380},
  {date:"2027-03-31",value:420,invested:380},
];

test("time periods carry the previous holdings forward without adding a purchase",()=>{
  for(const [period,start,value] of [
    ["day","2027-03-30",420],["week","2027-03-24",420],["1","2027-02-28",220],
    ["3","2026-12-31",220],["6","2026-09-30",0],["ytd","2027-01-01",220],
    ["12","2026-03-31",0],["all","2026-12-12",220],
  ]){
    const points=interval(series,period);
    assert.equal(points[0].date,start);
    assert.equal(points[0].value,value);
    assert.deepEqual(points.at(-1),series.at(-1));
  }
  assert.equal(series.length,3);
});

test("the graph keeps same-day purchases, a single date and flat holdings finite",()=>{
  for(const list of [[series[0]], [series[0],{...series[1],date:series[0].date}],series.slice(1)]){
    const svg=graph(list,"all",true);
    assert.doesNotMatch(svg,/NaN|Infinity/);
    assert.match(svg,/stroke-dasharray/);
    assert.equal(svg.match(/data-do="period:/g).length,8);
  }
});

test("the sample portfolio is separate per visit and uses the same summary and chart math",()=>{
  for(const today of ["2027-01-01","2028-02-29","2027-03-31"]){
    const bars=sampleBars(today), {summary,metrics}=portfolio(bars,524.8);
    const chart=interval(trajectory(metrics,524.8,today),"1");
    assert.equal(chart.length,3);
    assert.equal(chart.at(-1).value,summary.current_value);
    assert.equal(chart.at(-1).invested,summary.total_cost);
    bars[0].grams=0;
    assert.equal(sampleBars(today)[0].grams,20);
  }
});
