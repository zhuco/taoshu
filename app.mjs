import {
  calculateOrderSettlement,
  summarizeSettlements,
} from "./calculator.mjs";
import { JITU_PRICE_DATA } from "./price-data.mjs";

const carrierMeta = {
  jitu: { name: "极兔快递" },
  zhongtong: { name: "中通快递" },
};

const carrierParsers = {
  jitu: parseStandardPriceWorkbook,
  zhongtong: parseStandardPriceWorkbook, // 中通先走同结构解析，后续可替换独立解析器。
};

const carrierState = {
  jitu: { data: JITU_PRICE_DATA, source: `内置: ${JITU_PRICE_DATA.source_file}` },
  zhongtong: { data: null, source: "未导入" },
};

const el = {
  carrierSelect: document.querySelector("#carrierSelect"),
  priceFileInput: document.querySelector("#priceFileInput"),
  importPriceBtn: document.querySelector("#importPriceBtn"),
  priceStatus: document.querySelector("#priceStatus"),
  orderFileInput: document.querySelector("#orderFileInput"),
  generateBtn: document.querySelector("#generateBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  runStatus: document.querySelector("#runStatus"),
  summaryArea: document.querySelector("#summaryArea"),
  detailTbody: document.querySelector("#detailTbody"),
};

let latestSettlements = [];
let latestCarrier = "jitu";

bindEvents();
renderPriceStatus();

function bindEvents() {
  el.importPriceBtn.addEventListener("click", handlePriceImport);
  el.generateBtn.addEventListener("click", handleGenerate);
  el.exportBtn.addEventListener("click", exportDetailCsv);
}

async function handlePriceImport() {
  const carrier = el.carrierSelect.value;
  const file = el.priceFileInput.files[0];
  if (!file) {
    setStatus(el.priceStatus, "请先选择价格表文件。", true);
    return;
  }

  if (!window.XLSX) {
    setStatus(el.priceStatus, "XLSX 解析库加载失败，无法导入价格表。", true);
    return;
  }

  try {
    const parser = carrierParsers[carrier];
    if (!parser) {
      throw new Error("当前快递公司未配置价格解析器。");
    }
    const workbook = await readWorkbook(file);
    const parsedPrice = parser(workbook, file.name);
    carrierState[carrier] = { data: parsedPrice, source: `导入: ${file.name}` };
    renderPriceStatus();
    setStatus(
      el.priceStatus,
      `${carrierMeta[carrier].name} 价格表导入成功，共 ${Object.keys(parsedPrice.province_rates).length} 个省份规则。`,
      false
    );
  } catch (error) {
    setStatus(
      el.priceStatus,
      `价格表导入失败：${error instanceof Error ? error.message : String(error)}`,
      true
    );
  }
}

async function handleGenerate() {
  const orderFile = el.orderFileInput.files[0];
  if (!orderFile) {
    setStatus(el.runStatus, "请先上传订单文件。", true);
    return;
  }

  const carrier = el.carrierSelect.value;
  const priceData = carrierState[carrier]?.data;
  if (!priceData) {
    setStatus(el.runStatus, `请先导入 ${carrierMeta[carrier].name} 价格表。`, true);
    return;
  }

  try {
    const orderRows = await parseOrderFile(orderFile);
    if (!orderRows.length) {
      throw new Error("未读取到有效订单数据。");
    }

    const settlements = [];
    const errors = [];
    for (let i = 0; i < orderRows.length; i += 1) {
      const row = orderRows[i];
      try {
        settlements.push(calculateOrderSettlement(row, priceData));
      } catch (error) {
        errors.push(
          `第 ${i + 2} 行失败：${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    latestSettlements = settlements;
    latestCarrier = carrier;
    renderResult(settlements);
    el.exportBtn.disabled = settlements.length === 0;

    if (!settlements.length) {
      setStatus(el.runStatus, "未生成结算记录，请检查订单字段。", true);
      return;
    }

    const baseMsg = `${carrierMeta[carrier].name} 结算完成：成功 ${settlements.length} 票`;
    if (errors.length) {
      const preview = errors.slice(0, 3).join("；");
      const suffix = errors.length > 3 ? `；其余 ${errors.length - 3} 条请先清洗数据` : "";
      setStatus(el.runStatus, `${baseMsg}，失败 ${errors.length} 票。${preview}${suffix}`, true);
      return;
    }
    setStatus(el.runStatus, `${baseMsg}。`, false);
  } catch (error) {
    setStatus(
      el.runStatus,
      `生成结算单失败：${error instanceof Error ? error.message : String(error)}`,
      true
    );
  }
}

function renderResult(settlements) {
  const summary = summarizeSettlements(settlements);
  renderSummary(summary);
  renderDetailTable(settlements);
}

function renderSummary(summary) {
  const cards = [
    { label: "订单票数", value: `${summary.orderCount}` },
    { label: "货品总数合计", value: formatCount(summary.productCountTotal) },
    { label: "快递费合计", value: formatMoney(summary.freightFeeTotal) },
    { label: "物料成本合计", value: formatMoney(summary.materialCostTotal) },
    { label: "打包人工合计", value: formatMoney(summary.packingLaborCostTotal) },
    { label: "仓储费合计", value: formatMoney(summary.storageFeeTotal) },
    { label: "分拨费合计", value: formatMoney(summary.dispatchFeeTotal) },
    { label: "油价分拨合计", value: formatMoney(summary.fuelSurchargeTotal) },
    { label: "费用总计", value: formatMoney(summary.grandTotal) },
  ];

  el.summaryArea.classList.remove("empty");
  el.summaryArea.innerHTML = cards
    .map(
      (item) => `
      <article class="summary-card">
        <div class="summary-label">${escapeHtml(item.label)}</div>
        <div class="summary-value">${escapeHtml(item.value)}</div>
      </article>
    `
    )
    .join("");
}

function renderDetailTable(settlements) {
  if (!settlements.length) {
    el.detailTbody.innerHTML =
      '<tr class="empty-row"><td colspan="12">暂无结算记录</td></tr>';
    return;
  }

  el.detailTbody.innerHTML = settlements
    .map(
      (item) => `
      <tr>
        <td>${escapeHtml(item.orderNo)}</td>
        <td>${escapeHtml(item.regionText)}</td>
        <td>${formatNumber(item.estimatedWeightKg)}</td>
        <td>${formatNumber(item.adjustedWeightKg)}</td>
        <td>${escapeHtml(item.packagingType)}</td>
        <td>${formatMoney(item.freightFee)}</td>
        <td>${formatMoney(item.materialCost)}</td>
        <td>${formatMoney(item.packingLaborCost)}</td>
        <td>${formatMoney(item.storageFee)}</td>
        <td>${formatMoney(item.dispatchFee)}</td>
        <td>${formatMoney(item.fuelSurcharge)}</td>
        <td>${formatMoney(item.totalFee)}</td>
      </tr>
    `
    )
    .join("");
}

function exportDetailCsv() {
  if (!latestSettlements.length) {
    setStatus(el.runStatus, "当前没有可导出的结算明细。", true);
    return;
  }

  const header = [
    "快递公司",
    "订单编号",
    "省市县",
    "预估重量(kg)",
    "重算重量(kg)",
    "包装",
    "快递费",
    "物料成本",
    "打包人工",
    "仓储费",
    "分拨费",
    "油价上调",
    "合计",
  ];

  const rows = latestSettlements.map((item) => [
    carrierMeta[latestCarrier].name,
    item.orderNo,
    item.regionText,
    formatNumber(item.estimatedWeightKg),
    formatNumber(item.adjustedWeightKg),
    item.packagingType,
    formatMoney(item.freightFee),
    formatMoney(item.materialCost),
    formatMoney(item.packingLaborCost),
    formatMoney(item.storageFee),
    formatMoney(item.dispatchFee),
    formatMoney(item.fuelSurcharge),
    formatMoney(item.totalFee),
  ]);

  const csvContent = [header, ...rows]
    .map((row) => row.map((cell) => csvSafe(String(cell))).join(","))
    .join("\r\n");

  const blob = new Blob([`\uFEFF${csvContent}`], {
    type: "text/csv;charset=utf-8;",
  });
  const filename = `结算明细_${carrierMeta[latestCarrier].name}_${timestampNow()}.csv`;
  downloadBlob(blob, filename);
}

function renderPriceStatus() {
  const lines = Object.entries(carrierState).map(([code, state]) => {
    const meta = carrierMeta[code];
    const ready = Boolean(state.data);
    return `${meta.name}: ${ready ? `已就绪（${state.source}）` : "未导入"}`;
  });
  setStatus(el.priceStatus, lines.join(" | "), false);
}

function setStatus(target, message, isError) {
  target.textContent = message;
  target.classList.toggle("error", Boolean(isError));
}

async function parseOrderFile(file) {
  const fileName = file.name.toLowerCase();
  if (fileName.endsWith(".csv")) {
    return parseOrderCsv(file);
  }
  if (fileName.endsWith(".xlsx") || fileName.endsWith(".xls")) {
    return parseOrderWorkbook(file);
  }
  throw new Error("仅支持 CSV / XLSX / XLS 订单文件。");
}

async function parseOrderCsv(file) {
  const buffer = await file.arrayBuffer();
  const text = decodeCsvBuffer(buffer);
  const records = parseCsv(text);
  return records.map(toCanonicalOrderRow).filter(isValidOrderRow);
}

async function parseOrderWorkbook(file) {
  const workbook = await readWorkbook(file);
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = window.XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
  return rows.map(toCanonicalOrderRow).filter(isValidOrderRow);
}

function toCanonicalOrderRow(row) {
  const normalized = {};
  for (const [key, value] of Object.entries(row)) {
    normalized[String(key).trim()] = value;
  }
  return {
    订单编号:
      pickField(normalized, ["订单编号", "订单号", "原始单号", "订单编码"]) ?? "",
    省市县: pickField(normalized, ["省市县", "省市区", "收件省市县", "收件地区"]) ?? "",
    预估重量: pickField(normalized, ["预估重量", "估重", "重量(kg)", "重量"]) ?? "",
    货品总数:
      pickField(normalized, ["货品总数", "商品总数", "货品数量", "数量", "件数"]) ?? "0",
  };
}

function isValidOrderRow(row) {
  return (
    String(row.订单编号 ?? "").trim() &&
    String(row.省市县 ?? "").trim() &&
    Number.isFinite(Number.parseFloat(String(row.预估重量 ?? "")))
  );
}

function pickField(row, candidates) {
  for (const field of candidates) {
    if (field in row && String(row[field]).trim() !== "") {
      return row[field];
    }
  }
  return null;
}

function parseStandardPriceWorkbook(workbook, sourceName) {
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  const matrix = window.XLSX.utils.sheet_to_json(firstSheet, {
    header: 1,
    defval: null,
    raw: true,
  });
  const provinceRates = {};
  const specialCityRates = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    const province = str(row[0]);
    if (!province || !isNum(row[1])) {
      continue;
    }
    provinceRates[province] = {
      up_to_0_5kg: num(row[1]),
      up_to_1kg: num(row[2]),
      up_to_2kg: num(row[3]),
      up_to_3kg: num(row[4]),
      base_3kg: num(row[5]),
      additional_3_to_20kg: num(row[6]),
      additional_above_20kg: num(row[7]),
    };
  }

  for (let i = 2; i < matrix.length; i += 1) {
    const row = matrix[i];
    const province = str(row[9]);
    const city = str(row[10]);
    if (!province || !city || !isNum(row[11]) || !isNum(row[12]) || !isNum(row[13])) {
      continue;
    }
    specialCityRates.push({
      province,
      city,
      within_3kg: num(row[11]),
      base_3kg: num(row[12]),
      additional_after_3kg: num(row[13]),
    });
  }

  if (!Object.keys(provinceRates).length) {
    throw new Error("价格表中未识别到省份运费区间，请检查模板格式。");
  }

  return {
    source_file: sourceName,
    province_rates: provinceRates,
    special_city_rates: specialCityRates,
  };
}

function decodeCsvBuffer(buffer) {
  const decoders = ["gb18030", "utf-8"];
  for (const encoding of decoders) {
    try {
      const text = new TextDecoder(encoding, { fatal: false }).decode(buffer);
      if (looksLikeHeader(text)) {
        return text;
      }
    } catch (error) {
      // ignore and try next encoding
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
}

function looksLikeHeader(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  return firstLine.includes("订单") || firstLine.includes("预估重量");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }

    if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && next === "\n") {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    cell += ch;
  }

  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }

  if (!rows.length) {
    return [];
  }

  const headers = rows[0].map((item) => String(item ?? "").trim());
  return rows.slice(1).map((line) => {
    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = line[i] ?? "";
    }
    return obj;
  });
}

async function readWorkbook(file) {
  const data = await file.arrayBuffer();
  return window.XLSX.read(data, { type: "array" });
}

function csvSafe(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatMoney(value) {
  return Number(value).toFixed(2);
}

function formatNumber(value) {
  return Number(value).toFixed(2);
}

function formatCount(value) {
  const numValue = Number(value);
  if (Number.isInteger(numValue)) {
    return String(numValue);
  }
  return numValue.toFixed(2);
}

function timestampNow() {
  const now = new Date();
  const y = String(now.getFullYear());
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${y}${m}${d}_${hh}${mm}`;
}

function escapeHtml(input) {
  return String(input)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function num(value) {
  return Number.parseFloat(String(value ?? 0));
}

function isNum(value) {
  return Number.isFinite(num(value));
}

function str(value) {
  return String(value ?? "").trim();
}
