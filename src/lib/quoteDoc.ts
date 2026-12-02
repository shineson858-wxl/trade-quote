/** Labels and company header used by the printed quote and the Excel export. */
export function company() {
  return {
    name: process.env.COMPANY_NAME || "[我方主体 / Tên công ty]",
    address: process.env.COMPANY_ADDRESS || "[地址 / Địa chỉ]",
    taxCode: process.env.COMPANY_TAX_CODE || "",
    phone: process.env.COMPANY_PHONE || "",
  };
}

export function docLabels(language: string) {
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
    };
  }
  return {
    title: "BÁO GIÁ / 报价单",
    no: "Số / 单号",
    date: "Ngày / 日期",
    validUntil: "Hiệu lực đến / 有效期至",
    to: "Kính gửi / 客户",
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
  };
}
