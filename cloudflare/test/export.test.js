import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { portfolioBlob } from "../public/export.js";

const metric = {
  id: 17, purchase_date: "2026-06-01", bar_type: "سبيكة، 24",
  grams: 20, my_grams: 10, purchase_price: 8000, my_cost: 4000, cost_per_gram: 400,
  current_value: 3900, profit_loss: -100, return_percentage: -2.5, ownership_percentage: 50,
  notes: 'ذهب "خاص",\nللاحتفاظ', participants: [{ participant_name: "excluded-name" }],
  password_hash: "excluded-secret",
};

test("CSV is UTF-8 with BOM, escaped text and 13 ordered portfolio fields", async () => {
  const csv = portfolioBlob([metric], "csv");
  assert.equal(csv.type, "text/csv;charset=utf-8");
  const bytes = new Uint8Array(await csv.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [239, 187, 191]);
  const [head, row] = (await csv.text()).split("\r\n");
  assert.equal(head.split(",").length, 13);
  assert.ok(head.includes('"إجمالي الجرامات","جراماتي"'));
  assert.equal(row, '17,"2026-06-01","سبيكة، 24",20,10,8000,4000,400,3900,-100,-2.5,50,"ذهب ""خاص"",\nللاحتفاظ"');
});

test("CSV neutralizes user formulas, including whitespace and control prefixes", async () => {
  for (const input of ["=A1", "   +SUM(A2)", "-1+2", "@A1", "\tcmd", "\n=1", "\u200f＝1"]) {
    const csv = await portfolioBlob([{ ...metric, notes: input, bar_type: input }], "csv").text();
    assert.equal(csv.split('"' + "'" + input + '"').length, 3);
  }
});

test("XLSX preserves types, dates, Arabic and literal formulas with no other data", async () => {
  const file = portfolioBlob([metric, { ...metric, notes: "=A2&<x>\x01" }], "xlsx");
  assert.equal(file.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  assert.equal(Object.keys(files).length, 6);
  const workbook = strFromU8(files["xl/workbook.xml"]);
  assert.match(workbook, /name="Portfolio"/);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /rightToLeft="1"/);
  assert.match(sheet, /<autoFilter ref="A1:M3"/);
  assert.match(sheet, /جراماتي/);
  assert.match(sheet, /<c r="B2" s="2"><v>46174<\/v>/);
  assert.match(sheet, /<c r="J2" s="3"><v>-100<\/v>/);
  assert.match(sheet, /<c r="K2" s="4"><v>-2.5<\/v>/);
  assert.match(sheet, /<c r="M3" s="5" t="inlineStr"><is><t xml:space="preserve">=A2&amp;&lt;x&gt;<\/t>/);
  assert.doesNotMatch(sheet, /excluded-|\x01|<f>/);
});

test("empty or unsupported downloads are rejected before creating a URL", () => {
  assert.throws(() => portfolioBlob([], "csv"));
  assert.throws(() => portfolioBlob([metric], "html"));
});
