export const MESSAGE_PRICE_VND = 330;
export const LOW_BALANCE_VND = 10_000;

export function formatVnd(value: number) {
  return `${new Intl.NumberFormat("vi-VN").format(value)}₫`;
}

export function isLowBalance(value: number | null) {
  return value !== null && value < LOW_BALANCE_VND;
}

export function canAffordMessage(balance: number | null | undefined) {
  return typeof balance !== "number" || balance >= MESSAGE_PRICE_VND;
}
