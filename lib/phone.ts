const MOBILE = /^84(3|5|7|8|9)\d{8}$/;

export function normalizePhone(input: string): string | null {
  let digits = input.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `84${digits.slice(1)}`;
  return MOBILE.test(digits) ? digits : null;
}

export function displayPhone(phone: string) {
  return phone.startsWith("84") ? `0${phone.slice(2)}` : phone;
}
