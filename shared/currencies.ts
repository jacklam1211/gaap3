export interface CurrencyMeta {
  code: string;
  symbol: string;
  decimals: number;
  nameEn: string;
  nameZh: string;
}

export const CURRENCY_META: Record<string, CurrencyMeta> = {
  HKD: { code: 'HKD', symbol: 'HK$', decimals: 2, nameEn: 'Hong Kong Dollar', nameZh: '港幣' },
  TWD: { code: 'TWD', symbol: 'NT$', decimals: 0, nameEn: 'New Taiwan Dollar', nameZh: '新台幣' },
  USD: { code: 'USD', symbol: 'US$', decimals: 2, nameEn: 'US Dollar', nameZh: '美元' },
  JPY: { code: 'JPY', symbol: '¥', decimals: 0, nameEn: 'Japanese Yen', nameZh: '日圓' },
  KRW: { code: 'KRW', symbol: '₩', decimals: 0, nameEn: 'South Korean Won', nameZh: '韓元' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, nameEn: 'Euro', nameZh: '歐元' },
  GBP: { code: 'GBP', symbol: '£', decimals: 2, nameEn: 'British Pound', nameZh: '英鎊' },
  SGD: { code: 'SGD', symbol: 'S$', decimals: 2, nameEn: 'Singapore Dollar', nameZh: '新加坡幣' },
  THB: { code: 'THB', symbol: '฿', decimals: 2, nameEn: 'Thai Baht', nameZh: '泰銖' },
  AUD: { code: 'AUD', symbol: 'A$', decimals: 2, nameEn: 'Australian Dollar', nameZh: '澳幣' },
  CAD: { code: 'CAD', symbol: 'C$', decimals: 2, nameEn: 'Canadian Dollar', nameZh: '加幣' },
  CNY: { code: 'CNY', symbol: '¥', decimals: 2, nameEn: 'Chinese Yuan', nameZh: '人民幣' },
  MYR: { code: 'MYR', symbol: 'RM', decimals: 2, nameEn: 'Malaysian Ringgit', nameZh: '馬來西亞令吉' },
};

export const SUPPORTED_CURRENCIES = Object.keys(CURRENCY_META);

export function getCurrencyMeta(code: string): CurrencyMeta {
  return (
    CURRENCY_META[code.toUpperCase()] ?? {
      code: code.toUpperCase(),
      symbol: `${code.toUpperCase()} `,
      decimals: 2,
      nameEn: code.toUpperCase(),
      nameZh: code.toUpperCase(),
    }
  );
}

/**
 * Converts an amount in `originalCurrency` multiplied by `fxRate` into
 * integer minor units of `baseCurrency`.
 */
export function convertToBaseMinor(
  originalAmount: number,
  fxRate: number,
  baseCurrency: string,
): number {
  if (!Number.isFinite(originalAmount) || !Number.isFinite(fxRate) || originalAmount < 0 || fxRate <= 0) {
    return 0;
  }
  const { decimals } = getCurrencyMeta(baseCurrency);
  const factor = 10 ** decimals;
  return Math.round(originalAmount * fxRate * factor);
}

/**
 * Formats integer minor units in the given currency (e.g. 1250 HKD -> "HK$12.50").
 */
export function formatMinor(amountMinor: number, currency: string): string {
  const meta = getCurrencyMeta(currency);
  const sign = amountMinor < 0 ? '-' : '';
  const absMinor = Math.abs(amountMinor);
  const factor = 10 ** meta.decimals;
  const major = absMinor / factor;
  const formatted = major.toLocaleString('en-US', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  return `${sign}${meta.symbol}${formatted}`;
}

/**
 * Formats a raw original amount string/number using the currency's display rules.
 */
export function formatOriginal(amount: string | number, currency: string): string {
  const meta = getCurrencyMeta(currency);
  const parsed = typeof amount === 'number' ? amount : Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) {
    return `${meta.symbol}0`;
  }
  const formatted = parsed.toLocaleString('en-US', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  return `${meta.symbol}${formatted}`;
}
