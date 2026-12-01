export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: string[],
  ) {
    super(message);
  }
}

export const forbidden = () => new AppError("forbidden", "无权限 / Không có quyền");
export const notFound = () => new AppError("not_found", "记录不存在 / Không tìm thấy");
export const conflict = (msg = "单据状态已变化，请刷新后重试 / Trạng thái đã thay đổi, vui lòng tải lại") =>
  new AppError("conflict", msg);
