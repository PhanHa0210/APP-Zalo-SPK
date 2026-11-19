export type MessageState = "delivered" | "pending" | "missing" | "unknown" | "failed";

export const MESSAGE_STATUS: Record<MessageState, { label: string; note: string; chip: string }> = {
  delivered: { label: "Đã tới máy", note: "", chip: "bg-emerald-50 text-emerald-800" },
  pending: {
    label: "Đang gửi",
    note: "Zalo đã nhận, máy khách chưa nhận.",
    chip: "bg-amber-50 text-amber-950",
  },
  missing: {
    label: "Không thấy tin",
    note: "Zalo không còn tin này.",
    chip: "bg-destructive/10 text-destructive",
  },
  unknown: {
    label: "Chưa kiểm được",
    note: "Zalo đã nhận lệnh, chưa hỏi được máy khách.",
    chip: "bg-zinc-100 text-zinc-700",
  },
  failed: { label: "Không gửi được", note: "", chip: "bg-destructive/10 text-destructive" },
};
