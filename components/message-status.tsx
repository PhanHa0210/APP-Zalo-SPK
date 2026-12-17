export type MessageState = "delivered" | "pending" | "missing" | "unknown" | "failed";

export const MESSAGE_STATUS: Record<MessageState, { label: string; note: string; chip: string }> = {
  delivered: { label: "Đã tới máy", note: "", chip: "bg-success-surface text-success-ink" },
  pending: {
    label: "Đang gửi",
    note: "Zalo đã nhận, máy khách chưa nhận.",
    chip: "bg-warning-surface text-warning-ink",
  },
  missing: {
    label: "Không thấy tin",
    note: "Zalo không còn tin này.",
    chip: "bg-danger-surface text-danger-ink",
  },
  unknown: {
    label: "Chưa kiểm được",
    note: "Zalo đã nhận lệnh, chưa hỏi được máy khách.",
    chip: "bg-status-neutral-surface text-status-neutral-ink",
  },
  failed: { label: "Không gửi được", note: "", chip: "bg-danger-surface text-danger-ink" },
};
