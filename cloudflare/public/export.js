import { zipSync, strToU8 } from "./fflate.js";

// Keep the Streamlit export order. Other fields, including participants, stay private.
// Column entries contain the source key, Arabic heading, Excel width and style index.
const columns = [
  ["id", "المعرّف", 11, 0],
  ["purchase_date", "تاريخ الشراء", 17, 2],
  ["bar_type", "شكل السبيكة", 23, 0],
  ["grams", "إجمالي الجرامات", 18, 3],
  ["my_grams", "جراماتي", 14, 3],
  ["purchase_price", "سعر الشراء (الإجمالي)", 25, 3],
  ["my_cost", "التكلفة", 17, 3],
  ["cost_per_gram", "التكلفة للغرام", 18, 3],
  ["current_value", "القيمة الحالية", 18, 3],
  ["profit_loss", "الربح/الخسارة", 18, 3],
  ["return_percentage", "نسبة العائد", 16, 4],
  ["ownership_percentage", "نسبة الملكية", 16, 4],
  ["notes", "ملاحظات", 42, 5],
];

function csvCell(value) {
  if (Number.isFinite(value)) return String(value);
  const text = String(value ?? "").replaceAll("\0", "");
  // Quoting prevents column breaks, but spreadsheets also evaluate quoted formulas.
  const unsafe = /^[\s\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(text);
  return '"' + (unsafe ? "'" : "") + text.replaceAll('"', '""') + '"';
}

function csv(metrics) {
  const lines = [columns.map(([, label]) => csvCell(label)).join(",")];
  for (const metric of metrics) lines.push(columns.map(([key]) => csvCell(metric[key])).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

// XLSX inline strings remain literal even if their content starts with '='.
function cell(address, value, style) {
  if (style === 2 && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const serial = Date.parse(value + "T00:00:00Z") / 86400000 + 25569;
    if (serial >= 61) value = serial;
  }
  if (Number.isFinite(value)) return `<c r="${address}" s="${style}"><v>${value}</v></c>`;
  const text = String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const xml = source => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + source);

function styles() {
  // Percentage fields already contain percentage points (e.g. 50, not 0.5).
  return xml(`<styleSheet xmlns="${main}">
    <numFmts count="3">
      <numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>
      <numFmt numFmtId="165" formatCode="#,##0.0;[Red](#,##0.0);&quot;–&quot;"/>
      <numFmt numFmtId="166" formatCode="0.0&quot;%&quot;;[Red](0.0&quot;%&quot;);0.0&quot;%&quot;"/>
    </numFmts>
    <fonts count="2">
      <font><sz val="11"/><name val="Arial"/></font>
      <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
    </fonts>
    <fills count="3">
      <fill><patternFill patternType="none"/></fill>
      <fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF123E34"/></patternFill></fill>
    </fills>
    <borders count="1"><border/></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="6">
      <xf xfId="0"/>
      <xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
      <xf xfId="0" numFmtId="164" applyNumberFormat="1"/>
      <xf xfId="0" numFmtId="165" applyNumberFormat="1"/>
      <xf xfId="0" numFmtId="166" applyNumberFormat="1"/>
      <xf xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf>
    </cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
}

function worksheet(metrics) {
  const widths = columns.map(([, , width], i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("");
  function row(metric, index) {
    const cells = columns.map(([key, label, , style], i) =>
      cell(String.fromCharCode(65 + i) + index, metric ? metric[key] : label, metric ? style : 1));
    return `<row r="${index}"${index === 1 ? ' ht="26" customHeight="1"' : ""}>${cells.join("")}</row>`;
  }
  const range = "A1:M" + (metrics.length + 1);
  return xml(`<worksheet xmlns="${main}">
    <dimension ref="${range}"/>
    <sheetViews><sheetView workbookViewId="0" rightToLeft="1" showGridLines="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="18"/>
    <cols>${widths}</cols>
    <sheetData>${row(null, 1)}${metrics.map((m, i) => row(m, i + 2)).join("")}</sheetData>
    <autoFilter ref="${range}"/>
  </worksheet>`);
}

function xlsx(metrics) {
  return zipSync({
    "[Content_Types].xml": xml(`<Types xmlns="${pkg}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
    </Types>`),
    "_rels/.rels": xml(`<Relationships xmlns="${pkg}/relationships">
      <Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`),
    "xl/workbook.xml": xml(`<workbook xmlns="${main}" xmlns:r="${rel}">
      <sheets><sheet name="Portfolio" sheetId="1" r:id="rId1"/></sheets>
    </workbook>`),
    "xl/_rels/workbook.xml.rels": xml(`<Relationships xmlns="${pkg}/relationships">
      <Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>
    </Relationships>`),
    "xl/styles.xml": styles(),
    "xl/worksheets/sheet1.xml": worksheet(metrics),
  }, { level: 1 });
}

export function portfolioBlob(metrics, format) {
  if (!Array.isArray(metrics) || !metrics.length) throw new Error("لا توجد سبائك للتصدير");
  if (format === "csv") return new Blob([csv(metrics)], { type: "text/csv;charset=utf-8" });
  if (format === "xlsx") return new Blob([xlsx(metrics)], { type: mime + ".sheet" });
  throw new Error("صيغة التصدير غير مدعومة");
}

export async function downloadPortfolio(metrics, format) {
  // Keep the click synchronous so iOS retains the original user gesture.
  const link = document.createElement("a");
  const url = URL.createObjectURL(portfolioBlob(metrics, format));
  try {
    link.href = url;
    link.download = "gold_portfolio." + format;
    link.hidden = true;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
