import Link from "next/link";
import type { Actor } from "@/lib/services/quotes";
import {
  canApprove, canEditFx, canEditPricingRules, canManageUsers, canSeeAllQuotes, canSeePurchasePrices, canSeeSales, canEditPurchasePrices,
} from "@/lib/perm";
import { logoutAction } from "@/app/actions";
import { aiProvider } from "@/lib/services/ai";
import { APP_BUILT, versionLabel } from "@/lib/version";

export const ROLE_LABEL: Record<string, string> = {
  sales: "业务员 / Kinh doanh",
  buyer: "采购员 / Mua hàng",
  manager: "负责人 / Quản lý",
  finance: "财务 / Kế toán",
  admin: "管理员 / Quản trị",
};

export function Nav({ user, badges = {} }: { user: Actor; badges?: Partial<Record<string, number>> }) {
  const r = user.role;
  const items: [string, string, boolean][] = [
    ["/", "首页 Trang chủ", true],
    ["/quotes", "报价 Báo giá", canSeeSales(r)],
    ["/quotes?status=pending_approval", "审批 Duyệt", canApprove(r)],
    ["/customers", "客户 Khách hàng", canSeeSales(r)],
    ["/products", "商品 Hàng hóa", true],
    ["/prices", "采购价 Giá mua", canSeePurchasePrices(r)],
    ["/tasks", "补录 Bổ sung giá", canEditPurchasePrices(r)],
    ["/prices/pending", "待补品牌 Cần bổ sung", canEditPurchasePrices(r)],
    ["/settings/rules", "定价规则 Quy tắc giá", canEditPricingRules(r) || r === "finance"],
    ["/settings/fx", "汇率 Tỷ giá", canEditFx(r)],
    ["/reports", "报表 Báo cáo", canSeeAllQuotes(r)],
    ["/settings/users", "用户 Người dùng", canManageUsers(r)],
    ["/settings/audit", "日志 Nhật ký", canManageUsers(r)],
  ];
  return (
    <header className="no-print sticky top-0 z-10 border-b border-slate-200 bg-white">
      {aiProvider() === "gemini" && (
        <div className="bg-amber-100 px-4 py-1 text-center text-xs text-amber-900">
          测试模式：AI 使用免费版 Gemini，只用测试数据，请勿上传真实客户资料 / Chế độ thử nghiệm: chỉ dùng dữ liệu thử
        </div>
      )}
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2">
        <Link href="/" className="font-semibold text-sky-800 whitespace-nowrap">
          报价系统 · Báo giá
          <span className="ml-2 align-middle text-[11px] font-normal text-slate-400" title={`构建日期 ${APP_BUILT}`}>{versionLabel()}</span>
        </Link>
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Link href="/account" className="hidden hover:underline sm:inline" title="修改密码 / Đổi mật khẩu">{user.name} · {ROLE_LABEL[r]}</Link>
          <Link href="/account" className="sm:hidden" title="我的账号">👤</Link>
          <form action={logoutAction}>
            <button className="btn !px-2 !py-1 text-xs">退出 Thoát</button>
          </form>
        </div>
      </div>
      <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-2 pb-2 text-sm">
        {items.filter((i) => i[2]).map(([href, label]) => (
          <Link key={href} href={href} className="rounded-md px-2.5 py-1 whitespace-nowrap text-slate-700 hover:bg-slate-100">
            {label}
            {badges[href] ? <span className="ml-1 rounded-full bg-red-600 px-1.5 text-[11px] font-semibold text-white">{badges[href]}</span> : null}
          </Link>
        ))}
      </nav>
    </header>
  );
}
