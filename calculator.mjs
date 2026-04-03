const DEFAULT_FEE_RULES = Object.freeze({
  weightMultiplier: 1.1,
  bubbleBagWeightLimitKg: 2.5,
  bubbleBagMaterialCost: 0.3,
  bubbleBagLaborCost: 0.15,
  cartonMaterialCost: 0.8,
  cartonLaborCost: 0.2,
  storageFee: 0.3,
  dispatchFee: 0.1,
  fuelSurcharge: 0.05,
});

const PROVINCE_ALIASES = Object.freeze({
  北京市: "北京",
  天津市: "天津",
  上海市: "上海",
  重庆市: "重庆",
  内蒙古: "内蒙古自治区",
  宁夏: "宁夏回族自治区",
  新疆: "新疆维吾尔自治区",
  广西: "广西壮族自治区",
  西藏: "西藏自治区",
});

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function toNumber(value, fallback = 0) {
  const parsed = Number.parseFloat(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeProvinceName(rawProvince) {
  const province = String(rawProvince ?? "").trim();
  if (!province) {
    return "";
  }
  return PROVINCE_ALIASES[province] ?? province;
}

function sameCity(cityA, cityB) {
  const a = String(cityA ?? "").trim();
  const b = String(cityB ?? "").trim();
  if (!a || !b) {
    return false;
  }
  return a === b || a.includes(b) || b.includes(a);
}

function parseRegionByPattern(regionText) {
  const text = String(regionText ?? "").trim();
  if (!text) {
    return { province: "", city: "", district: "" };
  }

  const chunks = text.split(/\s+/).filter(Boolean);
  if (chunks.length >= 2) {
    return {
      province: chunks[0],
      city: chunks[1] ?? "",
      district: chunks[2] ?? "",
    };
  }

  const provinceMatch = text.match(/^(.+?(?:省|自治区|市))/);
  const province = provinceMatch?.[1] ?? "";
  const rest = province ? text.slice(province.length) : text;
  const cityMatch = rest.match(/^(.+?(?:市|州|地区|盟))/);
  const city = cityMatch?.[1] ?? "";
  const district = city ? rest.slice(city.length) : "";
  return { province, city, district };
}

function findSpecialCityRate({ province, city, priceData }) {
  const special = Array.isArray(priceData?.special_city_rates)
    ? priceData.special_city_rates
    : [];
  const normalizedProvince = normalizeProvinceName(province);

  return special.find((item) => {
    const itemProvince = normalizeProvinceName(item.province);
    return itemProvince === normalizedProvince && sameCity(item.city, city);
  });
}

function findProvinceRate({ province, priceData }) {
  const provinceRates = priceData?.province_rates ?? {};
  const normalizedProvince = normalizeProvinceName(province);
  return provinceRates[normalizedProvince];
}

export function extractProvinceAndCity(regionText) {
  const parsed = parseRegionByPattern(regionText);
  return {
    province: normalizeProvinceName(parsed.province),
    city: parsed.city,
    district: parsed.district,
  };
}

export function calculateFreightFee({
  adjustedWeightKg,
  province,
  city,
  priceData,
}) {
  const weightKg = Math.max(0, toNumber(adjustedWeightKg));
  const specialRate = findSpecialCityRate({ province, city, priceData });
  if (specialRate) {
    if (weightKg <= 3) {
      return round2(specialRate.within_3kg);
    }
    return round2(
      specialRate.base_3kg + (weightKg - 3) * specialRate.additional_after_3kg
    );
  }

  const provinceRate = findProvinceRate({ province, priceData });
  if (!provinceRate) {
    throw new Error(`未找到省份运费规则: ${province}`);
  }

  if (weightKg <= 0.5) {
    return round2(provinceRate.up_to_0_5kg);
  }
  if (weightKg <= 1) {
    return round2(provinceRate.up_to_1kg);
  }
  if (weightKg <= 2) {
    return round2(provinceRate.up_to_2kg);
  }
  if (weightKg <= 3) {
    return round2(provinceRate.up_to_3kg);
  }

  const between3And20 = Math.max(0, Math.min(weightKg, 20) - 3);
  const above20 = Math.max(0, weightKg - 20);
  return round2(
    provinceRate.base_3kg +
      between3And20 * provinceRate.additional_3_to_20kg +
      above20 * provinceRate.additional_above_20kg
  );
}

export function calculateOrderSettlement(row, priceData, feeRules = {}) {
  const rules = { ...DEFAULT_FEE_RULES, ...feeRules };
  const orderNo = String(row?.订单编号 ?? "").trim();
  const regionText = String(row?.省市县 ?? "").trim();
  const estimatedWeightKg = toNumber(row?.预估重量, 0);
  const productCount = toNumber(row?.货品总数 ?? row?.productCount, 0);
  const adjustedWeightKg = round2(estimatedWeightKg * rules.weightMultiplier);
  const region = extractProvinceAndCity(regionText);

  const freightFee = calculateFreightFee({
    adjustedWeightKg,
    province: region.province,
    city: region.city,
    priceData,
  });

  const useBubbleBag = adjustedWeightKg < rules.bubbleBagWeightLimitKg;
  const packagingType = useBubbleBag ? "气泡袋" : "纸箱";
  const materialCost = useBubbleBag
    ? rules.bubbleBagMaterialCost
    : rules.cartonMaterialCost;
  const packingLaborCost = useBubbleBag
    ? rules.bubbleBagLaborCost
    : rules.cartonLaborCost;

  const storageFee = rules.storageFee;
  const dispatchFee = rules.dispatchFee;
  const fuelSurcharge = rules.fuelSurcharge;
  const totalFee = round2(
    freightFee +
      materialCost +
      packingLaborCost +
      storageFee +
      dispatchFee +
      fuelSurcharge
  );

  return {
    orderNo,
    regionText,
    province: region.province,
    city: region.city,
    estimatedWeightKg: round2(estimatedWeightKg),
    adjustedWeightKg,
    packagingType,
    freightFee,
    materialCost: round2(materialCost),
    packingLaborCost: round2(packingLaborCost),
    storageFee: round2(storageFee),
    dispatchFee: round2(dispatchFee),
    fuelSurcharge: round2(fuelSurcharge),
    productCount,
    totalFee,
    raw: row,
  };
}

export function summarizeSettlements(settlements) {
  const summary = {
    orderCount: settlements.length,
    productCountTotal: 0,
    freightFeeTotal: 0,
    materialCostTotal: 0,
    packingLaborCostTotal: 0,
    storageFeeTotal: 0,
    dispatchFeeTotal: 0,
    fuelSurchargeTotal: 0,
    grandTotal: 0,
  };

  for (const item of settlements) {
    summary.productCountTotal += toNumber(item.productCount, 0);
    summary.freightFeeTotal += item.freightFee;
    summary.materialCostTotal += item.materialCost;
    summary.packingLaborCostTotal += item.packingLaborCost;
    summary.storageFeeTotal += item.storageFee;
    summary.dispatchFeeTotal += item.dispatchFee;
    summary.fuelSurchargeTotal += item.fuelSurcharge;
    summary.grandTotal += item.totalFee;
  }

  return {
    orderCount: summary.orderCount,
    productCountTotal: round2(summary.productCountTotal),
    freightFeeTotal: round2(summary.freightFeeTotal),
    materialCostTotal: round2(summary.materialCostTotal),
    packingLaborCostTotal: round2(summary.packingLaborCostTotal),
    storageFeeTotal: round2(summary.storageFeeTotal),
    dispatchFeeTotal: round2(summary.dispatchFeeTotal),
    fuelSurchargeTotal: round2(summary.fuelSurchargeTotal),
    grandTotal: round2(summary.grandTotal),
  };
}

export function getDefaultFeeRules() {
  return { ...DEFAULT_FEE_RULES };
}
