export function todayInputValue(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function toNoticeDate(inputValue: string) {
  const [year, month, day] = inputValue.split("-");
  if (!year || !month || !day) return "";
  return `${day}/${month}/${year}`;
}
