export const STATUS_LABEL: Record<string, string> = {
  draft: "草稿 Nháp",
  pending_approval: "待审批 Chờ duyệt",
  rejected: "已退回 Bị trả lại",
  approved: "已批准 Đã duyệt",
  finalized: "已定稿 Đã chốt",
  won: "已成交 Thành công",
  lost: "未成交 Thất bại",
};
export const STATUS_COLOR: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  pending_approval: "bg-amber-100 text-amber-800",
  rejected: "bg-red-100 text-red-700",
  approved: "bg-sky-100 text-sky-800",
  finalized: "bg-sky-100 text-sky-800",
  won: "bg-emerald-100 text-emerald-800",
  lost: "bg-slate-200 text-slate-600",
};
export const CUSTOMER_TYPE_LABEL: Record<string, string> = {
  domestic: "内贸 Nội địa",
  export: "外贸 Xuất khẩu",
  epe: "EPE (DNCX)",
  export_cn: "出口中国 Xuất khẩu TQ",
};
export const EXPORTABLE = ["finalized", "won", "lost"];
