import { requireUser } from "@/lib/auth";
import { canEditPurchasePrices } from "@/lib/perm";
import { ImportClient } from "./ImportClient";
import { AiSupplierImport } from "./AiSupplierImport";
import { aiEnabled } from "@/lib/services/ai";
import { ACCEPT } from "@/lib/services/inquiryFiles";

export default async function ImportPage() {
  await requireUser(canEditPurchasePrices);
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">导入采购价 Excel / Nhập giá mua từ Excel</h1>
      <div className="card text-sm text-slate-700">
        <p>支持现有各人的价格表：系统按表头自动识别列（中文、越南语、英文都可），先预览再导入。<b>每行必须有品牌</b>，没有品牌的行不会导入。</p>
        <p className="mt-1">Hệ thống tự nhận diện cột theo tiêu đề. Mỗi dòng phải có thương hiệu.</p>
        <a className="mt-2 inline-block text-sky-700 underline" href="/api/prices/template">下载导入模板 / Tải mẫu</a>
      </div>
      <AiSupplierImport enabled={aiEnabled()} accept={ACCEPT} />
      <h2 className="font-semibold">Excel 批量导入 / Nhập Excel</h2>
      <ImportClient />
    </div>
  );
}
