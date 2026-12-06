# Cloudflare 免费部署（无需购买域名）

当前首选部署方式。Render 可能要求银行卡身份验证，因此不再使用 Render Blueprint。源码可以直接连接 Cloudflare Workers，不要选 Pages 静态部署。

## 1. Neon 初始化

在 Neon 创建 Free 项目，打开 **SQL Editor**，粘贴并执行仓库内的 [cloudflare/schema.sql](cloudflare/schema.sql)。脚本建立会话、审核记录、累计调用次数和原子限额函数；不会清空已有调用账本。

然后点击 **Connect**，复制 PostgreSQL 连接串，稍后只填入 Cloudflare Secret `DATABASE_URL`。不要发到聊天或公开仓库。

## 2. Cloudflare 连接 GitHub

在控制台找到 **Workers & Pages → Create application → Import a repository / Continue with GitHub**，授权 `linianan-23/evoguard` 仓库。

- 类型：Worker（不是只托管静态文件的 Pages）
- 项目名称：`evoguard`
- 分支：`main`
- 根目录：仓库根目录
- Build command：`pnpm run build`
- Deploy command：`pnpm exec wrangler deploy`
- 保持 Workers Free，不购买域名，不开启 Containers、R2 或付费 Workers

仓库中包含 `package.json`、`pnpm-lock.yaml` 和 `wrangler.jsonc`。平台应按锁文件安装依赖；若界面需要手动安装命令，使用 `pnpm install --frozen-lockfile && pnpm run build`。

## 3. 填运行时 Secrets

第一次部署可以先完成，但未配置时审核接口返回“尚未配置”。进入 Worker 的 **Settings → Variables and Secrets**，填写以下 **Secret**（不是公开构建变量）：

| 名称 | 内容 |
| --- | --- |
| DATABASE_URL | Neon Connect 中的连接串 |
| ARK_API_KEY | 已有豆包密钥 |
| SESSION_SECRET | 至少32字符的随机字符串 |
| INVITE_CODES | 每个至少16字符的随机邀请码，多个用英文逗号分隔 |

普通变量已经在 `wrangler.jsonc` 配置：固定模型、全站40次、每码3次。保存 Secrets 后重新部署以生效。平台提供 `workers.dev` 地址，不需要买域名。

## 4. 验证

- GitHub Actions 需通过：Python 原版测试、PostgreSQL 并发限额及会话隔离、JavaScript 审核校验、前端构建和 Worker dry-run。
- `/healthz` 应显示 `configured: true`，但这只说明密钥存在；`/api/state` 成功才说明数据库表和连接可用。
- 验证首页、无邀请码拒绝访问、登录、多图审核、补证重审、离线评测及退出清理。
- 首次只做一次真实豆包审核，检查页面次数及方舟实际用量。失败请求也扣次数，禁止无限自动重试。
- 更换部署版本后，同一邀请码累计次数不能恢复；不要删除 `evoguard_calls` 表或重新创建数据库。

## 数据与功能差异

- 图片在浏览器压缩到每张约65KB以内，最多6张。预览就是发送给豆包的图片；小字可能损失，必要时裁剪关键内容。不声称检测结果等同于原始高清图分析。
- 原图压缩副本仅放本浏览器 IndexedDB，真实审核时发送给豆包，不存入 Neon。清缓存、换浏览器或退出后需重新上传；缺图时阻止携带原记录重审。
- 文字 PDF 在浏览器用 PDF.js 提取（≤5MB、≤30页、最多18000字），扫描件请改传关键页图片。不把提取成功当作真实性认证。
- Neon 保存会话、文案、补证文字、结果和额度账本。会话24小时失效，过期会话及其记录在后续登录时清理，退出立即删除当前会话记录。累计调用账本不会随退出删除。平台备份的保留由 Neon 决定。
- 每会话最多80条记录、约10MB；最多50个活跃会话；真实审核全站最多2个同时进行，会话内不可重复提交。数据库故障停止真实调用。
- 科学证据检查、图文联合判断、人物推荐线索、主张与补证对应、Crossref 检索、离线发布及回退保留。真实批量评测和策略发布仍禁止。

## 免费限制与待验事项

核对日期：2026-12-06。Workers Free 每日100,000次请求、每请求10ms CPU，等待外部网络不等于CPU计算时间；静态资源请求免费。这里通过浏览器文件处理及限制请求体降低CPU负担，但本地测试不能证明所有线上请求都不会触及CPU限制；上线必须用真实图片实测。超额接受暂停，不自动升级套餐。

`workers.dev` 在不同地区的连通性、Neon 与豆包的网络可达性，以及实际模型费用，只能在部署后验证。网页托管免费不代表豆包调用免费。0.50元预占是应用估算，不是账户账单硬上限。

官方说明：
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/static-assets/binding/
- https://developers.cloudflare.com/workers/ci-cd/builds/configuration/
- https://neon.com/docs/serverless/serverless-driver

PDF.js 来自 Mozilla，构建资源包含其 Apache 2.0 许可证。
