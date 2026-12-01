"use client";
import { useState, useTransition } from "react";
import { aiReadSupplierQuoteAction, commitReviewedRowsAction } from "./actions";

type Row = { rowNo: number; values: Record<string, string>; errors: string[]; warnings: string[] };
const EDIT: [string, string, string][] = [
  ["brand", "品牌 *", "w-28"],
  ["model", "型号", "w-28"],
  ["nameZh", "中文品名", "w-36"],
  ["nameVi", "Tên hàng", "w-36"],
  ["spec", "规格", "w-28"],
  ["unit", "单位", "w-16"],
  ["price", "单价 *", "w-28"],
  ["sku", "SKU（空=自动）", "w-28"],
];
const SHARED: [string, string][] = [
  ["supplier", "供应商 *"],
  ["supplierCountry", "国家（VN=国内）"],
  ["currency", "币种"],
  ["taxIncluded", "含税 Y/N"],
  ["incoterm", "术语"],
  ["validFrom", "有效期起"],
  ["validTo", "有效期止"],
  ["sourceDoc", "来源单据"],
];

/** Buyer presses a button → AI pre-fills rows → buyer checks and edits every row → confirms. */
export function AiSupplierImport({ enabled, accept }: { enabled: boolean; accept: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [shared, setShared] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; details?: string[] } | null>(null);
  const [pending, start] = useTransition();

  const read = () =>
    start(async () => {
      setMsg(null);
      const fd = new FormData();
      files.forEach((f) => fd.append("files", f));
      const r = await aiReadSupplierQuoteAction(fd);
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      const first = (r.data.rows[0]?.values ?? {}) as Record<string, string>;
      setShared(Object.fromEntries(SHARED.map(([k]) => [k, first[k] ?? ""])));
      setRows(r.data.rows as Row[]);
      setNotes(r.data.notes);
    });

  const confirm = () =>
    start(async () => {
      if (!rows) return;
      const r = await commitReviewedRowsAction(rows.map((x) => ({ rowNo: x.rowNo, values: { ...x.values, ...shared } })));
      if (!r.ok) return setMsg({ ok: false, text: r.error, details: r.details });
      const s = r.data;
      setMsg({ ok: true, text: `已导入 ${s.prices} 条采购价；新增商品 ${s.productsCreated}，更新 ${s.productsUpdated}，新增品牌 ${s.brandsCreated}，新增供应商 ${s.suppliersCreated}` });
      setRows(null);
    });

  const upd = (i: number, k: string, v: string) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, values: { ...r.values, [k]: v } } : r)));

  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">AI 识别供应商报价单 / AI đọc báo giá nhà cung cấp</h2>
      <p className="text-xs text-slate-500">
        上传供应商的报价单、PI 或价目表（PDF、截图、Excel）。点按钮后 AI 预填采购价，你逐行核对、修改后确认才会入库。
        注意：供应商报价单（含采购价）会发给 AI；售价、毛利和客户信息不会发送。
      </p>
      {!enabled && <p className="text-sm text-amber-700">未配置 AI 密钥，此功能不可用。/ Chưa cấu hình AI.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" multiple accept={accept} disabled={!enabled} onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setRows(null); setMsg(null); }} />
        <button type="button" className="btn-primary" disabled={!enabled || !files.length || pending} onClick={read}>
          {pending && !rows ? "识别中…" : "AI 识别预填 / AI điền trước"}
        </button>
      </div>
      {msg && (
        <div className={`rounded-md border p-2 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          {msg.text}
          {msg.details && <ul className="mt-1 list-disc pl-5">{msg.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}
      {rows && (
        <div className="space-y-2">
          {notes.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-900">
              请注意：<ul className="list-disc pl-5">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-4">
            {SHARED.map(([k, l]) => (
              <label key={k} className="block"><span className="label">{l}</span>
                <input className="input" value={shared[k] ?? ""} onChange={(e) => setShared({ ...shared, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-xs">
              <thead><tr><th>#</th>{EDIT.map(([, l]) => <th key={l}>{l}</th>)}<th>AI 提示</th><th></th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.rowNo} className={!r.values.brand || !r.values.price ? "bg-amber-50" : ""}>
                    <td>{r.rowNo}</td>
                    {EDIT.map(([k, , w]) => (
                      <td key={k}><input className={`input ${w}`} value={r.values[k] ?? ""} onChange={(e) => upd(i, k, e.target.value)} /></td>
                    ))}
                    <td className="min-w-[160px]">
                      {r.errors.map((e) => <div key={e} className="text-red-700">{e}</div>)}
                      {r.warnings.filter((w) => !w.includes("SKU")).map((w) => <div key={w} className="text-amber-700">{w}</div>)}
                    </td>
                    <td><button type="button" className="btn !px-2" onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))}>删</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="btn-primary" disabled={pending || rows.length === 0} onClick={confirm}>
            核对无误，导入 {rows.length} 行 / Xác nhận nhập
          </button>
        </div>
      )}
    </div>
  );
}
