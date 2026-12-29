# Kivo Server

单项目单数据库。NestJS、Fastify、Drizzle，默认监听 127.0.0.1:3100。后台、桌面、手机和微信端使用同一套 HTTP API。所有命令从项目根目录执行。

## 本地使用

- 单独启动用 `pnpm dev:server`，数据库默认位于 apps/server/.kivo-data/kivo.sqlite。
- 模板仓库默认使用 `pnpm dev` 或 `pnpm dev:admin` 同时启动后台与服务端，先释放 5173 和 3100 端口。选择后台和服务端认证模块生成的新项目直接运行 `pnpm dev`。首次安装请执行 `pnpm install`。
- 初次启动未指定管理员密码时，开发模式在数据目录 initial-password 写入随机密码。账号 admin，保存密码后删除该文件。不会自动重置已有账号。可提前在 apps/server/.env 设置 KIVO_ADMIN_PASSWORD，仅兼容旧演示账号时设置 KIVO_EDITOR_PASSWORD 和 KIVO_VIEWER_PASSWORD，长度为 6 至 256 个字符。只在对应账号不存在时初始化。
- [接口调试](http://localhost:3100/docs) · [OpenAPI](http://localhost:3100/openapi.json) · [健康检查](http://localhost:3100/api/v1/health)
- `pnpm test:server` 使用临时 SQLite。KIVO_TEST_PG 只能指向全新隔离测试数据库，测试会建表和写入测试数据。

## 多设备与文件存储

多台设备共用一套服务。单机开发默认使用服务端 SQLite。多人部署可使用独立 PostgreSQL，配置 `DATABASE_URL` 和初始管理员密码后运行 `docker compose -f apps/server/compose.yaml -f apps/server/compose.shared.yaml up -d --build`，再通过 HTTPS 反向代理转发 `/api/v1`。这条命令连接已有的 PostgreSQL，旧数据库需要另外迁移。桌面客户端在启动或构建时配置 `KIVO_API_ORIGIN` 为 HTTPS 源地址，默认使用本机回环服务。

升级前停服备份数据库、`KIVO_DATA_DIR` 和另行配置的 `KIVO_UPLOAD_ROOT`。新版首次启动会将旧的数据库内头像写入文件存储，保存引用成功后移除原记录。默认头像存放在上传根目录的 `avatars` 下，文件下载和头像读取仍由 API 校验身份。恢复时数据库和文件需配套还原。

可选用已建好的私有 S3 兼容桶。仅在服务端注入 `KIVO_S3_ENDPOINT`（HTTPS 源地址，本机测试可用 HTTP 回环）、`KIVO_S3_BUCKET`、`KIVO_S3_ACCESS_KEY`、`KIVO_S3_SECRET_KEY`，按提供商设置 `KIVO_S3_REGION`，需要虚拟主机式寻址时设置 `KIVO_S3_PATH_STYLE=false`。启用后新头像和上传对象分别使用 `avatars/`、`uploads/` 前缀。保留本地暂存目录和历史文件，切换配置不会搬迁已落盘文件。更换桶前需复制对象并保留原键。备份计划中应包含存储桶。

账号数据接口由 auth 模块提供，使用会话身份确定归属。app 和 key 各为 1 至 64 位小写字母、数字、点、下划线或短横线，首位为字母或数字。未保存时版本为 0，value 为 null。写入时附上读取到的 owner 和 revision，value 为最多 800000 个 UTF-16 代码单元的字符串或 null，JSON 请求体上限 1 MiB。清空值仍保留版本。遇到 409 请重新读取并合并。桌面网址清单使用 `desktop/sites`。共享订单等数据继续走各自的业务接口和权限校验。

## 系统账号和团队

启用 auth 后首次启动自动补齐账号显示名称、启用状态、版本、会话代次和最近登录时间，创建 `kivo_teams` 与 `kivo_team_accounts`。旧登录名、密码、数据归属和授权保留。登录和 `auth/me` 返回稳定的账号 id 和显示名称 name。停用、重置或修改密码使旧会话失效，重新启用不恢复会话。

- 系统管理员同时开通团队和负责人。负责人是独立账号，只有该负责人能在本团队创建员工账号。员工账号与团队绑定，不可作为其他团队成员或负责人。账号名在服务内唯一，创建不接受角色字段。团队、成员和账号在同一事务内提交。
- 系统管理员不属于任何团队，团队页仅可查看组织、成员和授权。升级时会自动解除系统管理员的旧成员关系与个人方案关联，保留登录账号和其他成员。系统管理员通过账号管理指定已启用的独立账号为负责人、归档或恢复团队。负责人可任免本团队管理员，并可在团队内改名、停用和重置绑定账号密码。团队管理员可调整组织结构及成员分组。归档不删除数据，不停用账号，会阻止非系统管理员访问该团队。
- 团队管理权限包括 view（查看成员）、createGroup（新建空分组）、rename（更名）、add（关联已有独立账号）、remove（移除独立成员，依赖查看）。add 仅适用于尚未指定负责人的旧团队，系统管理员账号不可加入。成员默认可查看成员，旧 guest 记录保留原限制。合并成员和各级分组授权后应用个人 allow、deny。移动分组会改变其下所有成员的继承结果。
- 组织快照最多 12 层、250 个分组、1000 名成员和 100 套菜单方案。团队写操作携带团队 revision，账号更新携带独立的数字 revision。冲突返回 409，需重读后再提交。

启用 permission 后，团队默认没有业务菜单。系统管理员为团队分配菜单和操作，负责人自动获得开放范围，并可为分组或个人分配系统授权或自行组合方案。分组含下级，直接授权和继承方案取并集。收窄或撤销系统授权会同步限制团队方案。暂停授权保留分配记录，团队不回退到旧角色权限。升级前请检查旧团队的授权状态。

桌面端与服务端一起发布时，运行 `pnpm micro:sync` 同步微应用清单。团队详情的 `desktopApps` 为系统管理员提供全部已注册的受限应用，为负责人提供已开放应用。授权提交 `{"key":"desktop:memo","actions":["view"]}`（以 memo 为例）。权限上下文的 `desktopApps` 仅列出当前可打开的应用，元素为 `{ id, name }`。访问受限应用的 `GET/PUT /api/v1/auth/data/app.memo/{key}` 需传 `?team=团队ID`，系统管理员除外。数据仍归当前账号所有。

后台通过 `GET /api/v1/permissions/context?team=团队ID` 获取可选团队、当前团队和有效权限。省略 team 时选首个可用团队。受方案约束的业务请求携带当前 team，服务端逐次验证成员身份、页面与操作。账号管理、团队管理、菜单与权限不接受方案授权。系统日志、上传设置和字典仍为全站共享，方案只控制能否访问。新增团队业务还需按会话验证资源所属团队，不可仅凭菜单授权放行。

## 业务字典

启用 auth 后自动创建 `kivo_dictionaries` 表，支持 SQLite 和 PostgreSQL。管理接口只接受后台会话，默认仅管理员可用。permission 模块可按 `dictionaries` 菜单分别授予查看、新增、编辑和删除权限。所有已登录客户端可按编码读取选项，选项中不要放敏感数据。

字典包含 code、name、note、items。编码为小写字母开头的 1 至 64 位小写字母、数字、下划线或短横线，名称最多 48 字，备注最多 160 字。items 为最多 500 项的有序数组，单项示例为 `{"value":"web","label":"网站","enabled":true,"tone":"primary"}`。名称和值各不重复，最多 64 位，值以字母或数字开头，可包含点、下划线和短横线。tone 可取 default、primary、good、warn、bad。

新增业务记录或更改选项值时，在校验业务权限后调用 `await requireDictionaryValue(ctx, 'order_source', input.source)`，由 `apps/server/src/dictionaries.ts` 导出。旧值未变时可保留历史记录。已有选项优先停用。修改选项值相当于删除旧项再新增，需同时具备两项权限。更新、删除需携带最近读取的 revision，遇到 409 应重新读取再合并。

## 端和权限

写请求加 X-Kivo-Request 请求头，值为 1。POST /api/v1/auth/login 接收 account、password 和 client。admin 和 website 使用 HttpOnly Cookie，desktop、app、weixin 返回 data.token，后续使用 Authorization Bearer 请求头，令牌只存入各端安全存储。会话七天过期。client 是登录时声明的入口，不能证明设备身份。管理接口要求后台会话。权限管理和发送通知仅限管理员。系统日志、系统设置默认仅管理员可见，可分别授权查看。修改上传策略还需系统设置的编辑权限。工作台和个人中心不参与菜单授权。不同会话可单独撤销。业务接口必须额外检查操作和资源归属，前端菜单隐藏不构成授权。

| 方法与路径（统一前缀 /api/v1）                     | 用途                                                                                                                                                                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /auth/me、GET /auth/sessions                   | 当前身份、本人有效会话                                                                                                                                                                                                              |
| GET、POST /admin/accounts                          | 管理员读取独立账号目录。创建提交 id、name、password，开通团队另传 teamName，在团队内建号另传 team、revision、groups（分组 ID 列表）                                                                                                 |
| PUT /admin/accounts/{id}                           | 按 revision 更新 name、enabled，不可修改登录名                                                                                                                                                                                      |
| PUT /admin/accounts/{id}/password                  | 按 revision 重置其他账号密码，提交 password                                                                                                                                                                                         |
| GET、POST /admin/teams                             | 查看可见团队或以 name 创建团队                                                                                                                                                                                                      |
| GET /admin/teams/{id}                              | 返回团队、分组、可见成员、有效权限和 revision                                                                                                                                                                                       |
| PUT /admin/teams/{id}                              | 提交 revision 和 action。支持 owner、usePlans、plan、deletePlan、rename、archive、group、deleteGroup、assign、add、edit、remove，字段见 OpenAPI                                                                                     |
| GET、PUT、DELETE /auth/avatar                      | 读取、替换或删除本人头像。PUT 提交 png 字段（Base64 编码的方形 PNG，边长不超过 256 像素）                                                                                                                                           |
| GET、PUT /auth/data/{app}/{key}                    | 本人按应用保存的小型数据。GET 返回 owner、revision、value。PUT 提交这三个字段并返回新版本，冲突返回 409                                                                                                                             |
| POST /auth/password                                | 本人提交 currentPassword 和 newPassword（6 至 256 个字符），成功后所有端重新登录                                                                                                                                                    |
| DELETE /auth/sessions/{id}、POST /auth/logout      | 撤销本人的指定会话、退出当前会话                                                                                                                                                                                                    |
| GET /permissions/context                           | 后台会话返回 teams、active、menus、desktopApps 和 permissions，支持 team 查询参数                                                                                                                                                                |
| GET /permissions、PUT /admin/permissions           | 当前角色菜单和管理员配置                                                                                                                                                                                                            |
| GET /auth/dictionaries/{code}                      | 读取有序选项，含停用项，供登录用户回显历史记录                                                                                                                                                                                      |
| GET、POST /admin/dictionaries                      | 读取目录或创建字典。创建时提交 code、name、note 和 items                                                                                                                                                                            |
| GET、PUT /admin/dictionaries/{code}                | 读取或更新字典。更新提交 name、note、完整 items 和 revision，返回新版详情                                                                                                                                                           |
| DELETE /admin/dictionaries/{code}?revision=...     | 删除指定版本的空字典                                                                                                                                                                                                                |
| GET /admin/database                                | 当前数据库类型、版本、名称和查询耗时。SQLite 显示实际文件路径，PostgreSQL 显示主机、端口、账号、连接方式、连接池上限及可用的服务端 IP，不返回密码和连接串                                                                           |
| GET /admin/logs/{kind}                             | access 或 audit，最近 7 天。page 从 1 开始，size 可选 10、20、50、100。client、q、errors=1 用于筛选，翻页传回首屏 before（毫秒时间戳）。返回 items、total、errorCount、page、size、before                                           |
| GET、PUT /admin/upload                             | GET 额外返回拥有系统设置查看权限的用户可见的 storageRoot（含末尾分隔符）与 separator。获取或保存通用文件上传策略，包含 directory、enabled、maxMB、types（预设 MIME）、extensions（不含前导点的扩展名数组）和 allowAll（默认 false） |
| GET /files/limits                                  | 登录后读取 enabled、maxSize、chunkSize，大小单位为字节                                                                                                                                                                              |
| POST /files/chunks/{id}                            | 任务 ID 为 32 位随机小写十六进制字符。按顺序发送 multipart 字段 file，查询参数 offset 和 total 均为字节。每片 8 MiB，末片可更小。返回下一片 offset 或最终 id、url。                                                                 |
| DELETE /files/chunks/{id}                          | 取消自己的任务，清理未完成文件。每小时清理超过 24 小时未推进的任务。                                                                                                                                                                |
| POST /files、GET /files/{id}                       | multipart 字段 file，默认 20 MiB，支持自定义后缀或允许所有格式。访客只读，文件限本人访问                                                                                                                                            |
| POST /admin/notifications                          | 发送 recipient 和 message                                                                                                                                                                                                           |
| GET /notifications、PATCH /notifications/{id}/read | 本人分页消息和同步已读，page 从 1 开始，size 上限 100                                                                                                                                                                               |

大文件建议使用内置 serverUpload，默认策略仍为 20 MiB。反向代理需允许至少 9 MiB 请求体，分片请求应路由到同一服务实例。

后台接入后每 30 秒检查最新一页通知，优先用 Kiki 提醒。其他客户端可调用相同接口。上传组件和富文本的 upload 属性可传入 apps/admin/src/server.ts 导出的 serverUpload。公开站点使用本地预览，绝不向公开站点提供真实凭据。

## 管理后台

使用管理后台的管理员会话，在「系统管理」打开以下页面。纯前端预览和其他客户端没有管理权限。

- 系统设置（`/settings`）中的「数据库状态」只读展示当前连接，支持重新检测。连接参数由服务端启动时读取，管理后台不接收或导出数据库凭据。DATABASE_TIMEOUT_SECONDS 支持 1–60 秒，SQLite 为锁等待时间，默认 3 秒，PostgreSQL 为建连超时，默认 5 秒。DATABASE_POOL_SIZE 仅 PostgreSQL 使用，范围 1–100，默认 10。修改连接信息请更新服务端环境变量并重启。切换前安排数据迁移和备份。
- 系统日志（`/logs`）区分访问日志和操作审计，按最近 7 天内全部匹配记录分页。刷新可获取新日志。
- 系统设置（`/settings`）中的「文件上传」仅启用 upload 时显示。具有编辑权限的用户可关闭新上传、调整单文件上限（1–5120 MiB，最高 5 GiB）和类型白名单，保存后持久化在数据库。存储子目录 directory 相对上传根目录，默认 files，可用 media/images 等路径。页面展示服务端绝对路径（容器部署时为容器内路径）和当前站点的同源上传 URL。新上传按文件记录目录，历史文件仍从原目录读取，不能删除旧目录。个人头像独立存放。可单独使用自定义扩展名（最多 100 种，例如 docx、zip、tar.gz），或开启「允许所有格式」接收无后缀文件。扩展名只匹配文件名，不验证内容。未通过预设类型检测的文件强制下载，仍受大小和身份限制。

## 日志与部署

数据目录下 access.jsonl 记录访问，audit.jsonl 记录写操作和拒绝访问。两者通过 requestId 关联。client 记录来源端，source 区分会话和自报，area 区分 admin 和 shared。运行 `pnpm logs:server audit desktop` 或 `pnpm logs:server access admin admin`，最后两个参数分别筛选端和账号。服务端启动时及运行期间每 7 天清理一次，删除超过 7 天的记录。批次之间已过期的记录在日志页不可见，磁盘文件会在下次清理时更新。每个服务实例使用独立的日志目录。

### 独立存储路径

本地开发在 apps/server/.env 设置，生产环境注入环境变量。相对路径以 KIVO_DATA_DIR 为基准，也可使用绝对路径。未指定时保留原位置。容器内请使用已挂载的持久卷路径。

```dotenv
KIVO_SQLITE_PATH=/data/database/kivo.sqlite
KIVO_UPLOAD_ROOT=/data/uploads
```

上传子目录为 files 时，新文件保存到 /data/uploads/files。后台可直接修改子目录。更换根目录前请停服备份，按原相对结构复制所有上传子目录。SQLite 需停服后迁移数据库及同名 -wal、-shm 文件（如有），空路径会新建数据库。确认迁移成功后再清理原文件。

SQLite 模式下，系统设置展示 DATABASE_URL 的 PostgreSQL 地址摘要（标准单主机 URL，不读取查询参数），不主动连接。启用后显示实际连接信息。

切换 PostgreSQL 时设置 DATABASE_DRIVER=postgres 和 DATABASE_URL，指向为该项目准备的独立数据库。已有 SQLite 数据不会自动迁移。服务启动创建缺失的表和索引。可通过 KIVO_DATA_DIR 指定持久卷，默认文件和日志均在此目录。生产部署使用 NODE_ENV=production、HTTPS 同源反向代理 /api/v1 和后端私有端口，设置 KIVO_ADMIN_PASSWORD，前端构建设置 VITE_KIVO_SERVER=true。接口手册默认关闭。服务端执行 pnpm build:server 后运行 pnpm --filter @kit/server start，生产配置由进程环境注入。

## 按需生成

`pnpm cli ../api --yes --apps server --modules core` 只生成核心。可选 database、auth、permission、upload、notification，逗号分隔，自动补齐依赖。通过 --database postgres 选择 PostgreSQL。查看模块用 `pnpm kivo list`。在裁剪项目中运行 `pnpm kivo add upload ../Kivo` 从可信的完整源码目录补装模块，再运行 pnpm install。仅核心模式无业务身份，添加认证后按需设置 project.config.json 的 server.connected。

## Docker

先执行 pnpm install 生成锁文件。在终端安全设置 KIVO_ADMIN_PASSWORD 后，从项目根目录运行 `docker compose -f apps/server/compose.yaml up -d --build`。默认 SQLite，使用 PostgreSQL 时传入 DATABASE_DRIVER=postgres 和外部数据库的 DATABASE_URL。容器仅对宿主机本地开放 3100，需通过 HTTPS 部署后台和反向代理。数据卷同时包含文件、数据库和日志，应独立备份。
