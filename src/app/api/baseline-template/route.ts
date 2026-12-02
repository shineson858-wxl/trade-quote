import ExcelJS from "exceljs";
import { currentUser } from "@/lib/auth";

/** Paper-style baseline sheet: salespeople record 2 weeks of quotes made the old way (PRD V1.4 §6). */
export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("基线记录 Ghi nhận");
  ws.addRow([
    "日期 Ngày",
    "业务员 NV",
    "客户 Khách hàng",
    "收到询价时间 Nhận yêu cầu (HH:MM)",
    "发出报价时间 Gửi báo giá (HH:MM)",
    "用时(分钟) Phút",
    "商品行数 Số dòng",
    "报价金额(未税) Tiền",
    "成本合计 Giá vốn",
    "毛利率 % Lãi",
    "是否成交 Thành công (Y/N)",
    "备注 Ghi chú",
  ]).font = { bold: true };
  for (let r = 2; r <= 200; r++) {
    ws.getCell(`F${r}`).value = { formula: `IF(AND(D${r}<>"",E${r}<>""),ROUND((E${r}-D${r})*24*60,0),"")` };
    ws.getCell(`J${r}`).value = { formula: `IF(AND(H${r}>0,I${r}<>""),ROUND((H${r}-I${r})/H${r}*100,1),"")` };
    ws.getCell(`D${r}`).numFmt = "hh:mm";
    ws.getCell(`E${r}`).numFmt = "hh:mm";
    ws.getCell(`A${r}`).numFmt = "yyyy-mm-dd";
    ws.getCell(`H${r}`).numFmt = "#,##0";
    ws.getCell(`I${r}`).numFmt = "#,##0";
  }
  ws.columns.forEach((c, i) => (c.width = [12, 12, 24, 16, 16, 10, 10, 16, 16, 10, 12, 24][i]));
  const help = wb.addWorksheet("说明 Hướng dẫn");
  [
    ["记录 12 月 3 日至 16 日用原来的方法（不用系统）做的每一份报价。/ Ghi lại mọi báo giá làm theo cách cũ trong 2 tuần."],
    ["收到询价时间：客户询价到达的时间；发出报价时间：报价发给客户的时间。用时和毛利率会自动计算。"],
    ["报价金额填未税金额；成本合计填当时估算的成本。没有成本就留空。"],
    ["试运行结束时用这份数据和系统里的报价耗时、毛利率对比（闸门指标：耗时缩短 50%、毛利率不低于基线）。"],
  ].forEach((r) => help.addRow(r));
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="baseline-record.xlsx"',
    },
  });
}
