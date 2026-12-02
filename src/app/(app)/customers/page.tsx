import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customers, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canSeeSales } from "@/lib/perm";
import { CUSTOMER_TYPE_LABEL } from "@/lib/labels";
import { ActionForm, F } from "@/components/ActionForm";
import { saveCustomerAction } from "../master-actions";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const user = await requireUser(canSeeSales);
  const { edit } = await searchParams;
  const db = await getDb();
  const rows = await db
    .select({ c: customers, owner: users.name })
    .from(customers)
    .leftJoin(users, eq(users.id, customers.ownerUserId))
    .orderBy(asc(customers.code));
  const e = edit ? rows.find((r) => r.c.id === Number(edit))?.c : undefined;
  const canEdit = user.role !== "finance";
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">客户 / Khách hàng</h1>
      {canEdit && (
        <details className="card" open={!!e}>
          <summary className="cursor-pointer font-medium">{e ? `编辑 ${e.code}` : "+ 新增客户 / Thêm khách hàng"}</summary>
          <ActionForm action={saveCustomerAction} className="mt-3" resetOnSuccess={!e}>
            {e && <input type="hidden" name="id" value={e.id} />}
            <div className="grid gap-2 sm:grid-cols-3">
              <F label="编码 Mã *"><input name="code" className="input" required defaultValue={e?.code} /></F>
              <F label="名称 Tên *" className="sm:col-span-2"><input name="name" className="input" required defaultValue={e?.name} /></F>
              <F label="类型 Loại *（决定币种和语言）">
                <select name="type" className="input" defaultValue={e?.type ?? "domestic"}>
                  <option value="domestic">内贸 Nội địa · VND · 越中双语</option>
                  <option value="export">外贸 Xuất khẩu · USD · English</option>
                  <option value="epe">EPE (DNCX) · USD · English</option>
                  <option value="export_cn">出口中国 Xuất khẩu TQ · USD · 中文 + English · VAT 0%</option>
                </select>
              </F>
              <F label="税号 MST"><input name="taxCode" className="input" defaultValue={e?.taxCode} /></F>
              <F label="联系人 Liên hệ"><input name="contact" className="input" defaultValue={e?.contact} /></F>
              <F label="地址 Địa chỉ" className="sm:col-span-3"><input name="address" className="input" defaultValue={e?.address} /></F>
              <F label="默认贸易术语（外贸）"><input name="defaultIncoterm" className="input" placeholder="FOB" defaultValue={e?.defaultIncoterm} /></F>
              <F label="术语地点"><input name="defaultIncotermPlace" className="input" placeholder="Hai Phong Port" defaultValue={e?.defaultIncotermPlace} /></F>
              <F label="付款条件 Thanh toán"><input name="paymentTerms" className="input" defaultValue={e?.paymentTerms} /></F>
            </div>
          </ActionForm>
        </details>
      )}
      <div className="card overflow-x-auto !p-0">
        <table className="tbl">
          <thead>
            <tr><th>编码</th><th>名称</th><th>类型</th><th>税号</th><th>付款条件</th><th>负责业务员</th>{canEdit && <th></th>}</tr>
          </thead>
          <tbody>
            {rows.map(({ c, owner }) => (
              <tr key={c.id}>
                <td>{c.code}</td>
                <td>{c.name}</td>
                <td className="whitespace-nowrap">{CUSTOMER_TYPE_LABEL[c.type]}</td>
                <td>{c.taxCode}</td>
                <td>{c.paymentTerms}</td>
                <td>{owner}</td>
                {canEdit && <td><Link className="text-sky-700" href={`/customers?edit=${c.id}`}>编辑</Link></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
