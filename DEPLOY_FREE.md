# EvoGuard 免费上线步骤

目标：所有人能打开首页，有邀请码的人能调用真实豆包。GitHub 保存代码，Render Free 运行网站，Neon Free 保存调用次数。以下是准备步骤，当前网站尚未上线。

## 1. 注册两个免费账号

1. 打开 https://neon.com/ ，用 GitHub 账号登录，选择 **Free**。创建项目 `evoguard`，选择与 Render 新加坡尽量接近的可用区域。不要启用收费附加服务。
2. 打开 https://render.com/ ，用 GitHub 账号登录。使用免费工作区及 **Free Web Service**，不添加付款方式、不选择付费实例或磁盘。
3. 如果页面要求必须付款才能继续，停在该页核对，不选试用后自动收费的方案。

这一步完成后只需告诉我“两个账号已注册”。不要在聊天或 GitHub 中粘贴密码、豆包 Key、数据库连接串。

## 2. 准备公开 GitHub 仓库

目标：https://github.com/linianan-23/evoguard

如果仓库还不存在，在 https://github.com/new 新建 `evoguard`，选择 Public。发布文件来自本目录 `work/evoguard-publish`，不能上传整个项目上级目录。

源码包 `EvoGuard_公网部署源码.zip` 需要先解压，再上传里面的文件，不是只上传 ZIP。要保留 `.github/workflows/check.yml` 等隐藏文件。后续可由我帮助提交与验证。

绝不能上传 `.env`、数据库文件、私人图片、邀请码、数据库连接串或 `.venv`。

## 3. 从 Neon 取得数据库连接信息

1. 在 Neon 项目中点击 **Connect**，选默认数据库与角色，复制 PostgreSQL 连接串。
2. 它通常以 `postgresql://` 开头，含用户名、密码和域名，属于秘密。
3. 只把它填入下一步 Render 的 `DATABASE_URL` 环境变量。保留连接串自带的 SSL 参数。
4. 本项目通过 TLS 连接；首次启动自动建立 `evoguard_calls` 表，存调用计数。不要删除此表或重新创建数据库以恢复额度。

## 4. 在 Render 创建网站

可使用 **New → Blueprint** 选择仓库中的 `render.yaml`。如果界面未提供免费 Blueprint 流程，就选 **New → Web Service**，连接同一仓库：

- Runtime：Docker
- Region：Singapore（以实际可用为准）
- Instance Type：**Free**
- Health Check Path：`/healthz`
- 不添加持久化磁盘
- 使用平台提供的 `onrender.com` 域名，不购买域名

填入以下环境变量（Environment / Secrets）：

| 名称 | 填什么 |
| --- | --- |
| `DATABASE_URL` | Neon 的完整连接串 |
| `ARK_API_KEY` | 你已有的火山方舟 API Key |
| `ARK_MODEL` | `doubao-seed-2-0-lite-260428`，确认账户有该模型权限 |
| `SESSION_SECRET` | 至少32字符的随机字符串，Blueprint 默认自动生成 |
| `INVITE_CODES` | 每人一个至少16字符的随机邀请码；多个用英文逗号分隔 |
| `TOTAL_CALL_LIMIT` | `40`，全站累计次数，可改小 |
| `INVITE_CALL_LIMIT` | `3`，每个邀请码累计次数，可改小 |

手动创建 Web Service 时可在本机终端运行 `python3 -c "import secrets; print(secrets.token_urlsafe(32))"` 生成 SESSION_SECRET；另运行一次生成邀请码，分别保存。不要使用姓名、学号或生日。

不要设置 `ALLOW_HTTP_TEST`。Render 默认域名可自动识别，无须配置 ALLOWED_HOSTS。

点击创建前再次核对显示 **Free / $0**。创建网站不代表豆包调用免费。

## 5. 上线后验证

1. GitHub Actions 的 Public deployment checks 变绿：包括 PostgreSQL 并发限额测试。
2. 打开 Render 分配的网址：能看到首页。闲置后首次打开可能等待约1分钟。
3. 用无痕窗口验证：没有邀请码不能审核，也看不到别人的记录。
4. 输入邀请码，先用离线 Demo 检查流程；随后用一张不敏感的测试图进行一次真实审核。
5. 核对剩余次数减少1，并在火山方舟控制台确认实际用量；失败请求也占用次数。
6. 重启服务：历史记录和登录状态会清空；用同一邀请码登录，剩余调用次数必须不恢复。
7. 测试邀请码耗尽时拒绝请求；数据库故障时真实调用也应停止。不要为了测试清空正式账本。

## 6. 你需要知道的免费限制

- 只有网站托管与额度数据库选免费计划；豆包实际费用仍扣你的账户余额。
- 每次0.50元只是保守预算占用，不是实际账单，也不是供应商侧20元硬封顶。实际费用应在火山方舟账户核对，并使用账户提供的费用限制功能（如有）。
- Render 休眠或重启会清空临时图片和报告，重要结果及时导出。Neon 保存的累计调用次数不随之清空。
- Render 不绑定付款方式时，免费流量用尽会暂停；Neon 免费计算/出站额度用尽也可能暂停。不要升级到付费方案来“修复”暂停。
- 不承诺中国大陆所有网络都能稳定访问；部署后需用你与评委实际网络检查网页及豆包接口连通性。
- 当前是单实例邀请试用版，不适合无上限公开调用。

核对于2026-12-06：
https://render.com/docs/free
https://neon.com/pricing
https://neon.com/faqs/free-plan-limits-and-quotas
