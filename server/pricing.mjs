const PRICE_FORMAT = /^\d+\.\d{2}$/;

export function validatePrice(value, label) {
  if (typeof value !== 'string' || !PRICE_FORMAT.test(value)) {
    throw new Error(`${label} 必须是两位小数的字符串，如 "0.05"`);
  }
  const n = Number(value);
  if (!(n > 0) || n > 50) {
    throw new Error(`${label} 必须大于 0 且不超过 50`);
  }
  return value;
}

export function createPricing({ general, cnTech, enTech }) {
  const table = {
    general: validatePrice(general, 'PRICE_GENERAL'),
    cn_tech: validatePrice(cnTech, 'PRICE_CN_TECH'),
    en_tech: validatePrice(enTech, 'PRICE_EN_TECH'),
  };
  return {
    getPrice(domain) {
      const price = table[domain];
      if (!price) throw new Error(`未知 domain: ${domain}`);
      return price;
    },
  };
}
