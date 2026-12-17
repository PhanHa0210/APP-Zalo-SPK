import { todayVietnam } from "@/lib/reminder-date";

export function messageCountMonth(input: unknown, now = new Date()) {
  const current = todayVietnam(now).slice(0, 7);
  const month = input === undefined ? current : input;
  if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > current) return null;
  const year = Number(month.slice(0, 4));
  const n = Number(month.slice(5));
  const next = n === 12 ? `${year + 1}-01` : `${year}-${String(n + 1).padStart(2, "0")}`;
  return { month, start: new Date(month + "-01T00:00:00+07:00").toISOString(), end: new Date(next + "-01T00:00:00+07:00").toISOString() };
}
