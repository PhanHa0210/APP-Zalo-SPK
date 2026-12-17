"use client";

import { useEffect, useState } from "react";
import { post, type ApiError } from "@/components/api";
import { MESSAGE_LIST, MessageListCard } from "@/components/message-list";
import { useSession } from "@/components/pin-gate";
import { Label } from "@/components/ui/label";
import { REMINDER_TEMPLATE_ID, todayVietnam } from "@/lib/reminder-date";
import { getTemplate } from "@/lib/templates";

type Counts = {
  month: string;
  items: { templateId: string; kind: "message" | "reminder"; count: number }[];
  total: number;
};

const format = new Intl.NumberFormat("vi-VN");
const selectStyle = "mt-1 h-control-sm w-full min-w-0 rounded-control border border-input bg-card px-2.5 text-control focus-visible:outline-2 focus-visible:outline-ring";

function labels(items: Counts["items"]) {
  const groups = new Map<string, number>();
  for (const row of items) {
    const label = row.templateId === REMINDER_TEMPLATE_ID ? "Nhắc lịch tái khám" : getTemplate(row.templateId)?.title ?? "Mẫu khác";
    groups.set(label, (groups.get(label) ?? 0) + row.count);
  }
  return [...groups].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "vi"));
}

export function MonthlyMessageCounts() {
  const { pin, logout } = useSession();
  const current = todayVietnam().slice(0, 7);
  const [selected, setSelected] = useState(current);
  const [result, setResult] = useState<Counts | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [year, month] = selected.split("-");
  const [thisYear, thisMonth] = current.split("-");
  const years = Array.from({ length: Number(thisYear) - 1999 }, (_, i) => String(Number(thisYear) - i));
  const months = Array.from({ length: year === thisYear ? Number(thisMonth) : 12 }, (_, i) => String(i + 1).padStart(2, "0"));

  useEffect(() => {
    const stop = new AbortController();
    setLoading(true);
    setError("");
    setResult(null);
    setCheckedAt(null);
    post<Counts>("/api/admin/message-counts", { pin, month: selected }, stop.signal)
      .then((data) => {
        if (stop.signal.aborted) return;
        if (data.month !== selected) { setError("Báo cáo trả về sai tháng. Bấm Làm mới để thử lại."); return; }
        setResult(data);
        setCheckedAt(new Date().toISOString());
      })
      .catch((caught: ApiError) => {
        if (stop.signal.aborted) return;
        if (caught.code === "PIN") logout();
        else setError(caught.message || "Không đọc được báo cáo số lượng tin.");
      })
      .finally(() => { if (!stop.signal.aborted) setLoading(false); });
    return () => stop.abort();
  }, [pin, logout, selected, refresh]);

  const shown = result?.month === selected ? result : null;
  const rows = shown ? labels(shown.items) : [];
  const notice = loading ? "Đang tải thống kê…" : error ? "Bấm Làm mới để thử lại." : "Không có tin gửi trong tháng này.";

  return (
    <section aria-labelledby="monthly-message-counts" className="space-y-2">
      <MessageListCard headingId="monthly-message-counts" title="Thống kê tin gửi"
        subtitle={"Tháng " + month + "/" + year + " · Giờ Việt Nam"} checkedAt={shown ? checkedAt : null}
        loading={loading} error={error} refreshLabel="thống kê tin gửi" onRefresh={() => setRefresh((v) => v + 1)}>
        <div className="grid grid-cols-2 gap-2 border-t px-3 py-3 xl:px-4">
          <div>
            <Label htmlFor="message-count-month" className="text-xs">Tháng</Label>
            <select id="message-count-month" aria-label="Tháng thống kê" className={selectStyle} value={month}
              onChange={(event) => setSelected(year + "-" + event.target.value)}>
              {months.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div>
            <Label htmlFor="message-count-year" className="text-xs">Năm</Label>
            <select id="message-count-year" aria-label="Năm thống kê" className={selectStyle} value={year}
              onChange={(event) => {
                const next = event.target.value;
                setSelected(next + "-" + (next === thisYear && month > thisMonth ? thisMonth : month));
              }}>
              {years.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        </div>
        <div className={MESSAGE_LIST.region} aria-busy={loading}>
          <table className={MESSAGE_LIST.table} aria-label="Số tin gửi theo loại">
            <thead className={MESSAGE_LIST.head}>
              <tr>
                <th scope="col" className={MESSAGE_LIST.headerCell + " pl-3 xl:pl-4"}>Loại tin</th>
                <th scope="col" className={MESSAGE_LIST.headerCell + " pr-3 text-right whitespace-nowrap xl:pr-4"}>Số lượt gửi</th>
              </tr>
            </thead>
            <tbody className={MESSAGE_LIST.body}>
              {rows.map(([label, count]) => <tr className={MESSAGE_LIST.row} key={label}>
                <th scope="row" className={MESSAGE_LIST.cell + " pl-3 font-medium xl:pl-4"}>{label}</th>
                <td className={MESSAGE_LIST.cell + " pr-3 text-right tabular-nums xl:pr-4"}>{format.format(count)}</td>
              </tr>)}
              {!rows.length ? <tr><td colSpan={2} className={MESSAGE_LIST.empty + " px-3"}>{notice}</td></tr> : null}
            </tbody>
            {shown ? <tfoot className="border-t bg-muted font-semibold">
              <tr>
                <th scope="row" className={MESSAGE_LIST.cell + " pl-3 xl:pl-4"}>Tổng cộng</th>
                <td className={MESSAGE_LIST.cell + " pr-3 text-right tabular-nums xl:pr-4"}>{format.format(shown.total)}</td>
              </tr>
            </tfoot> : null}
          </table>
        </div>
      </MessageListCard>
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        Chỉ tính tin Zalo đã tiếp nhận. Không tính tin thử, gửi lỗi hoặc chưa rõ kết quả.
      </p>
    </section>
  );
}
