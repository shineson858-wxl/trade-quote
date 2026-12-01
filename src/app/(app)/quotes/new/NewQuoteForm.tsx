"use client";
import { useActionState } from "react";
import { createFromInquiryAction } from "../actions";
import { CUSTOMER_TYPE_LABEL } from "@/lib/labels";

type C = { id: number; code: string; name: string; type: string };

export function NewQuoteForm({ customers, aiEnabled }: { customers: C[]; aiEnabled: boolean }) {
  const [state, action, pending] = useActionState(createFromInquiryAction, null);
  return (
    <form action={action} className="card space-y-3">
      <div>
        <label className="label" htmlFor="customerId">客户 / Khách hàng（决定币种、语言、贸易术语）</label>
        <select id="customerId" name="customerId" className="input" required defaultValue="">
          <option value="" disabled>请选择 / Chọn khách hàng</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name} · {CUSTOMER_TYPE_LABEL[c.type]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="inquiry">粘贴客户询价 / Dán nội dung yêu cầu báo giá（每行一个商品 / mỗi dòng một mặt hàng）</label>
        <textarea
          id="inquiry"
          name="inquiry"
          rows={8}
          className="input font-mono"
          placeholder={"铁40带丝弯头 200个\nMàn hình 24 inch SL: 5 cái\nPLC S7-1200 x 2"}
        />
        <p className="mt-1 text-xs text-slate-500">
          {aiEnabled
            ? "AI 拆行：只发送询价文字，不发送任何价格、成本或客户信息。 / Chỉ gửi nội dung yêu cầu, không gửi giá."
            : "本地规则拆行（未配置 AI）。 / Tách dòng theo quy tắc nội bộ."}
          可留空，进入报价单后再逐行添加。
        </p>
      </div>
      {state && !state.ok && <p className="text-sm text-red-600">{state.error}</p>}
      <button className="btn-primary" disabled={pending}>{pending ? "处理中…" : "生成报价单 / Tạo báo giá"}</button>
    </form>
  );
}
