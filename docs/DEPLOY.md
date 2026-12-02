# 部署：越南北宁办公室

现成的部署文件在 `deploy/`：

| 文件 | 用途 |
|---|---|
| `deploy/linux/Caddyfile` | HTTPS 反向代理（自动证书） |
| `deploy/linux/trade-quote.service` | 开机自启、崩溃自动重启 |
| `deploy/linux/backup.sh` / `deploy/windows/backup.ps1` | 每日备份 + rclone 异地上传，本地保留 14 天 |
| `deploy/linux/restore-drill.sh` / `deploy/windows/restore-drill.ps1` | 每月恢复演练：恢复到临时库并清点数据，输出一行记录 |
| `deploy/windows/start.ps1` | Windows 服务器开机启动（计划任务） |
| `deploy/check.sh` | 部署后检查：`/api/health`、HTTPS 证书、登录页响应时间 |

`/api/health` 不需要登录，返回版本号和数据库是否正常，可接监控（如 UptimeRobot）。

目标：系统放在北宁办公室的服务器上，办公室内网和在中国的业务员都能用，有域名和 HTTPS，数据库每天异地备份。

## 1. 服务器

| 项目 | 建议 |
|---|---|
| 系统 | Ubuntu 24.04 LTS（或 Windows + WSL2） |
| 配置 | 4 核 / 8 GB 内存以上 / 100 GB SSD（VipoMall 浏览模式要跑后台浏览器，内存不要低于 8 GB） |
| 软件 | Node.js 22、PostgreSQL 16、Caddy（自动 HTTPS）、Microsoft Edge 或 Chromium（VipoMall 浏览模式） |
| 电源 | UPS，断电后自动开机 |

## 2. 域名与 HTTPS（在华业务员访问）

1. 买一个域名（例如 `quote.<公司域名>`），把 A 记录指向办公室宽带的**固定公网 IP**。没有固定 IP 时用 Cloudflare Tunnel，不需要开放端口。
2. 路由器只把 443 端口转发到服务器；3000 端口不对外开放。
3. Caddy 配置（自动申请和续期证书）：

```
quote.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

4. 在中国访问：先用中国网络实测打开速度和稳定性；如果不稳定，改用 Cloudflare Tunnel 或在香港放一台反向代理。

## 3. 应用

```bash
git clone https://github.com/shineson858-wxl/trade-quote.git /opt/trade-quote
cd /opt/trade-quote
npm ci
cp .env.example .env.local   # 填写下面的变量
npm run build
ADMIN_PASSWORD='<初始管理员密码>' npm run db:seed   # 建表 + 管理员账号
```

`.env.local`：

| 变量 | 说明 |
|---|---|
| `DATABASE_URL` | `postgres://quote:<密码>@127.0.0.1:5432/quote` |
| `SESSION_SECRET` | 至少 32 位随机字符串 |
| `ANTHROPIC_API_KEY` | **生产用付费密钥**（2026-12-02 决定：询价可发给付费 AI；售价、成本、毛利不发） |
| `VIPOMALL_BROWSE` | `1`（API 到位后改为 API 模式） |
| `COMPANY_NAME` 等 | 报价单抬头 |

**不要在生产环境使用免费 Gemini 密钥**：免费版只用于测试数据，页面顶部会显示“测试模式”。

用 systemd 常驻（内存紧张时加 `--no-wasm-tier-up` 无害）：

```ini
[Service]
WorkingDirectory=/opt/trade-quote
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -p 3000
Restart=always
EnvironmentFile=/opt/trade-quote/.env.local
```

## 4. 每日异地备份

```bash
# /etc/cron.d/quote-backup —— 每天 02:30
30 2 * * * postgres pg_dump -Fc quote > /var/backups/quote/quote-$(date +\%F).dump && \
  rclone copy /var/backups/quote remote:quote-backup --max-age 2d && \
  find /var/backups/quote -name '*.dump' -mtime +14 -delete
```

- `remote:` 用 rclone 配置到办公室以外的存储（Google Drive / OneDrive / S3 等），保留 30 天以上。
- **每月做一次恢复演练**：`pg_restore -d quote_restore_test quote-YYYY-MM-DD.dump`，确认能登录、能打开报价。
- 备份文件含客户和价格数据，远端存储要开两步验证，只给负责人访问。

## 5. 上线检查

- [ ] HTTPS 正常，证书自动续期
- [ ] 中国网络能打开并登录
- [ ] 付费 AI 密钥生效（顶部没有“测试模式”）
- [ ] 一键预填、VipoMall 查价、导出 Excel / PDF 都能用
- [ ] 第一份备份已传到异地，并做过一次恢复演练
- [ ] 演示账号已删除，所有用户已改初始密码
