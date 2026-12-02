/** Labels and company header used by the printed quote and the Excel export. */
export function company() {
  return {
    name: process.env.COMPANY_NAME || "[我方主体 / Tên công ty]",
    nameZh: process.env.COMPANY_NAME_ZH || "",
    address: process.env.COMPANY_ADDRESS || "[地址 / Địa chỉ]",
    taxCode: process.env.COMPANY_TAX_CODE || "",
    phone: process.env.COMPANY_PHONE || "",
    email: process.env.COMPANY_EMAIL || "",
    bank: process.env.COMPANY_BANK || "",
    // Seal + director signature on finalized quotes only, and only when the company turns it on.
    stamp: process.env.COMPANY_STAMP === "1",
  };
}

/** Company quote conditions (from the existing Galaxy quote template), bilingual Vietnamese / Chinese. */
export function conditions(q: { validUntil: string; createdAt: Date; finalizedAt: Date | null; deliveryTime: string; paymentTerms: string; incoterm: string; incotermPlace: string; notes: string }, language: string) {
  const start = (q.finalizedAt ?? q.createdAt).toISOString().slice(0, 10);
  const days = Math.max(1, Math.round((Date.parse(q.validUntil) - Date.parse(start)) / 86400000));
  const en = language === "en";
  const zhEn = language === "zh-en";
  const L = (vi: string, zh: string, enText: string) => (en ? enText : zhEn ? `${zh} / ${enText}` : `${vi} / ${zh}`);
  const out = [
    L(`Báo giá có hiệu lực trong vòng ${days} ngày`, `本报价有效期为 ${days} 天`, `This quotation is valid for ${days} days`),
    q.deliveryTime ? L(`Thời gian giao hàng: ${q.deliveryTime}`, `交货期：${q.deliveryTime}`, `Delivery time: ${q.deliveryTime}`) : L("Thời gian giao hàng: 3-7 ngày sau khi đặt hàng", "交货期：下单后 3-7 天内", "Delivery: 3-7 days after order"),
    q.incoterm
      ? L(`Điều kiện giao hàng: ${q.incoterm} ${q.incotermPlace}`, `贸易术语：${q.incoterm} ${q.incotermPlace}`, `Trade terms: ${q.incoterm} ${q.incotermPlace} (Incoterms 2020)`)
      : L("Giá sản phẩm chưa bao gồm chi phí vận chuyển và lắp đặt", "单价不包含运输及安装费用", "Prices exclude transport and installation"),
    q.incoterm ? "" : L("Địa điểm giao hàng: Giao tại kho khách hàng chỉ định", "交货地点：客户指定仓库", "Delivery place: warehouse designated by the customer"),
    q.paymentTerms
      ? /^(thanh toán|付款|payment)/i.test(q.paymentTerms.trim())
        ? q.paymentTerms
        : L(`Thanh toán: ${q.paymentTerms}`, `付款方式：${q.paymentTerms}`, `Payment: ${q.paymentTerms}`)
      : "",
    q.notes ? L(`Ghi chú: ${q.notes}`, `备注：${q.notes}`, `Notes: ${q.notes}`) : "",
  ];
  return out.filter(Boolean);
}

/** Default payment terms used when the customer record has none (company practice). */
export const DEFAULT_PAYMENT_TERMS = "Chuyển khoản, đặt cọc 50% khi xác nhận đơn, thanh toán 50% trước khi giao hàng / 银行转账，确认订单时预付50%，发货前付清剩余的50%";

export function docLabels(language: string) {
  if (language === "zh-en") {
    return {
      title: "报价单 / QUOTATION",
      no: "单号 / No.",
      date: "日期 / Date",
      validUntil: "有效期至 / Valid until",
      to: "客户 / To",
      sales: "业务员 / Sales",
      item: "序号 / No.",
      description: "品名 / Description",
      spec: "规格型号 / Model, specification",
      brand: "品牌 / Brand",
      unit: "单位 / Unit",
      qty: "数量 / Qty",
      price: "单价 / Unit price",
      amount: "金额 / Amount",
      vat: "增值税 / VAT",
      subtotal: "合计 / Subtotal",
      total: "总计 / Total",
      incoterm: "贸易术语 / Trade terms",
      payment: "付款条件 / Payment terms",
      delivery: "交期 / Delivery",
      notes: "备注 / Notes",
      draft: "草稿 - 无效 / DRAFT - NOT VALID",
      customerInfo: "客户信息 / CUSTOMER",
      quoteInfo: "报价信息 / QUOTATION INFO",
      contact: "联系人 / Contact",
      phone: "电话/Email",
      address: "地址 / Address",
      quoter: "报价人 / Prepared by",
      intro: "我司现向贵司呈报以下报价表 / We are pleased to quote as follows:",
      conditions: "条款与备注 / TERMS AND NOTES",
      signCustomer: "客户确认 / CUSTOMER CONFIRMATION",
      signSeller: "卖方确认 / SELLER CONFIRMATION",
      subtotalLong: "税前总额 / TOTAL BEFORE TAX",
      totalLong: "总额 / TOTAL",
    };
  }
  if (language === "en") {
    return {
      title: "QUOTATION",
      no: "Quotation No.",
      date: "Date",
      validUntil: "Valid until",
      to: "To",
      sales: "Sales",
      item: "No.",
      description: "Description",
      spec: "Model / Specification",
      brand: "Brand",
      unit: "Unit",
      qty: "Qty",
      price: "Unit price",
      amount: "Amount",
      vat: "VAT",
      subtotal: "Subtotal",
      total: "Total",
      incoterm: "Trade terms",
      payment: "Payment terms",
      delivery: "Delivery",
      notes: "Notes",
      draft: "DRAFT - NOT VALID",
      customerInfo: "CUSTOMER",
      quoteInfo: "QUOTATION INFO",
      contact: "Contact",
      phone: "Phone / Email",
      address: "Address",
      quoter: "Prepared by",
      intro: "We are pleased to quote as follows:",
      conditions: "TERMS AND NOTES",
      signCustomer: "CUSTOMER CONFIRMATION",
      signSeller: "SELLER CONFIRMATION",
      subtotalLong: "TOTAL BEFORE TAX",
      totalLong: "TOTAL",
    };
  }
  return {
    title: "BẢNG BÁO GIÁ 报价单",
    no: "Số báo giá 报价单号",
    date: "Ngày báo giá 报价日期",
    validUntil: "Hiệu lực 有效期",
    to: "Khách hàng 客户名称",
    sales: "NV kinh doanh / 业务员",
    item: "STT",
    description: "Tên hàng / 品名",
    spec: "Quy cách, model / 规格型号",
    brand: "Thương hiệu / 品牌",
    unit: "ĐVT / 单位",
    qty: "SL / 数量",
    price: "Đơn giá / 单价",
    amount: "Thành tiền / 金额",
    vat: "Thuế GTGT / 增值税",
    subtotal: "Cộng tiền hàng / 合计",
    total: "Tổng cộng / 总计",
    incoterm: "Điều kiện giao hàng / 贸易术语",
    payment: "Thanh toán / 付款条件",
    delivery: "Giao hàng / 交期",
    notes: "Ghi chú / 备注",
    draft: "BẢN NHÁP / 草稿 - 无效",
    customerInfo: "THÔNG TIN KHÁCH HÀNG 客户信息",
    quoteInfo: "THÔNG TIN BÁO GIÁ 报价信息",
    contact: "Người liên hệ 联系人",
    phone: "Điện thoại 电话/Email",
    address: "Địa chỉ 地址",
    quoter: "Người báo giá 报价人",
    intro: "Chúng tôi xin gửi đến Quý khách hàng bảng báo giá như sau: / 我司现向贵司呈报以下报价表：",
    conditions: "ĐIỀU KIỆN VÀ GHI CHÚ / 条款与备注",
    signCustomer: "XÁC NHẬN CỦA KHÁCH HÀNG",
    signSeller: "XÁC NHẬN CỦA BÊN BÁN",
    subtotalLong: "TỔNG GIÁ TRƯỚC THUẾ 税前总额",
    totalLong: "TỔNG GIÁ SAU THUẾ 含税总额",
  };
}
