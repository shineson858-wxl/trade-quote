"use client";
import { useState, useTransition } from "react";
import { commitImportAction, previewImportAction } from "./actions";

type Row = { rowNo: number; values: Record<string, string>; errors: string[]; warnings: string[] };
const COLS: [string, string][] = [
  ["sku", "SKU"], ["brand", "品牌"], ["model", "型号"], ["nameZh", "中文品名"], ["nameVi", "Tên hàng"], ["spec", "规格"], ["unit", "单位"],
  ["supplier", "供应商"], ["supplierCountry", "国家"], ["price", "单价"], ["currency", "币种"], ["taxIncluded", "含税"], ["incoterm", "术语"],
  ["validFrom", "起"], ["validTo", "止"], ["sourceDoc", "来源"],
];

export function ImportClient() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ rows: Row[]; unmapped: string[] } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [batch, setBatch] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fd = () => {
    const f = new FormData();
    f.set("file", file!);
    return f;
  };
  const good = preview?.rows.filter((r) => r.errors.length === 0).length ?? 0;
  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-2">
        <input type="file" accept=".xlsx" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setMsg(null); }} />
        <button className="btn" disabled={!file || pending} onClick={() => start(async () => {
          const r = await previewImportAction(fd());
          if (r.ok) setPreview(r.data as { rows: Row[]; unmapped: string[] }); else setMsg({ ok: false, text: r.error });
        })}>预览 Xem trước</button>
        {preview && (
          <button className="btn-primary" disabled={pending || good === 0} onClick={() => start(async () => {
            const r = await commitImportAction(fd());
            if (r.ok) {
              const s = r.data;
              setMsg({ ok: true, text: `已导入 ${s.prices} 条采购价；新增商品 ${s.productsCreated}，更新商品 ${s.productsUpdated}，新增品牌 ${s.brandsCreated}，新增供应商 ${s.suppliersCreated}。${s.pending ? `有 ${s.pending} 行需要补充（如缺品牌），已放进“待补清单”，可在系统里补齐后入库，也可下载问题报告。` : ""}` });
              setBatch(s.pending ? s.batch : null);
              setPreview(null);
            } else setMsg({ ok: false, text: r.error });
          })}>导入 {good} 行 / Nhập {good} dòng</button>
        )}
        {pending && <span className="text-sm text-slate-500">处理中…</span>}
      </div>
      {msg && (
        <div className={`rounded-md border p-2 text-sm ${msg.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
          {msg.text}
          {batch && (
            <span className="ml-2">
              <a className="underline" href="/prices/pending">打开待补清单</a>
              {" · "}
              <a className="underline" href={`/api/prices/import-report?batch=${encodeURIComponent(batch)}`}>下载问题报告 (Excel)</a>
            </span>
          )}
        </div>
      )}
      {preview && (
        <div className="card overflow-x-auto !p-0">
          <div className="p-2 text-sm">
            共 {preview.rows.length} 行，可导入 {good} 行，有错误 {preview.rows.length - good} 行。
            {preview.unmapped.length > 0 && <span className="ml-2 text-slate-500">未识别的列（忽略）：{preview.unmapped.join("、")}</span>}
          </div>
          <table className="tbl text-xs">
            <thead><tr><th>行</th>{COLS.map(([, l]) => <th key={l}>{l}</th>)}<th>问题</th></tr></thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.rowNo} className={r.errors.length ? "bg-red-50" : ""}>
                  <td>{r.rowNo}</td>
                  {COLS.map(([k]) => <td key={k}>{r.values[k] ?? ""}</td>)}
                  <td className="min-w-[200px]">
                    {r.errors.map((e) => <div key={e} className="text-red-700">{e}</div>)}
                    {r.warnings.map((w) => <div key={w} className="text-amber-700">{w}</div>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
