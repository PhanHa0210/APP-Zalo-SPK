import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const MESSAGE_LIST = {
  region: "max-h-[60dvh] overflow-auto border-t",
  table: "w-full text-left text-xs",
  head: "sticky top-0 bg-muted text-secondary-foreground",
  headerCell: "px-2 py-2 font-semibold",
  body: "divide-y",
  row: "align-top odd:bg-card even:bg-muted hover:bg-zinc-100/80",
  cell: "px-2 py-2.5",
  entry: "space-y-1 px-4 py-3 odd:bg-card even:bg-muted",
  empty: "py-6 text-center text-muted-foreground",
} as const;

const refreshTimeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function MessageListCard({ headingId, title, subtitle, checkedAt, loading, error, refreshLabel, onRefresh, children }: {
  headingId: string; title: string; subtitle: string; checkedAt?: string | null; loading: boolean;
  error: string; refreshLabel: string; onRefresh: () => void; children: ReactNode;
}) {
  return (
    <Card className="overflow-hidden border-black/10 shadow-[0_12px_32px_rgba(24,24,27,0.08)]">
      <header className="flex items-center justify-between gap-2 px-3 py-3 xl:px-4">
        <div className="min-w-0">
          <h2 id={headingId} className="text-base font-semibold">{title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {subtitle}
            {checkedAt ? " · Cập nhật " + refreshTimeFormat.format(new Date(checkedAt)) : ""}
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" className="h-9 shrink-0"
          onClick={onRefresh} disabled={loading}
          aria-label={loading ? "Đang làm mới " + refreshLabel : "Làm mới " + refreshLabel}>
          <RefreshCw className={loading ? "size-3.5 motion-safe:animate-spin" : "size-3.5"} aria-hidden="true" />
          Làm mới
        </Button>
      </header>
      {error ? <p className="border-t px-3 py-2 text-xs text-destructive" role="status">{error}</p> : null}
      {children}
    </Card>
  );
}

export function MessageStatusBadge({ status, error }: {
  status: { label: string; chip: string; note?: string }; error?: string | null;
}) {
  return (
    <span className={"inline-block shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold leading-tight " + status.chip}
      title={error || status.note || undefined}>
      {status.label}
    </span>
  );
}
