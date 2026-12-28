# 创建项目与扩展

[网页创建项目](https://shen-kk.github.io/Kivo/create/) · [在线体验](https://shen-kk.github.io/Kivo/admin/overview/?preview=1) · [设计资源](https://shen-kk.github.io/Kivo/create/design.zip)

## 直接创建

使用 Node 24.14+ 和 pnpm 11。运行以下命令进入向导，选择目录、名称、平台、主色和扩展。目标目录必须不存在。

```sh
npm exec --yes --package=https://shen-kk.github.io/Kivo/create/create-kivo-0.1.0.tgz -- create-kivo
```

也可以从 Kivo 仓库根目录执行以下命令，生成仅含后台和文档的项目。

```sh
pnpm cli ../shop --yes --name 商店 --apps admin,docs --primary "#3264ed" --disable assistant
cd ../shop
pnpm install
pnpm generate:page products 商品
pnpm dev:all
```

访问 http://localhost:5173/products 。包含服务端认证时使用 admin 和服务端初始密码。仅前端示例使用 admin 和 123456。开发数据保存在本地或 Mock，正式环境应接入真实服务端认证与授权。移动端仅使用 HBuilderX 打开 apps/mobile。桌面原生开发用 pnpm dev:desktop，先停掉占用 1420 的前端服务。

## 内置扩展目录

运行 `pnpm plugins` 查看配置，服务端可通过 [模块清单](./server) 单独配置，修改后重启。功能开关保留公共源码，选平台时才裁剪应用和对应工作区依赖。

| 开关 | 作用 |
| --- | --- |
| assistant | 后台和桌面新用户的助手默认值，已有偏好优先 |
| exportCsv | 通用表格 CSV 导出，仍受角色权限约束 |

## 数据存储开发规范

新增持久化功能时，先按根目录 `AGENTS.md` 的「数据存储与同步」确定数据归属。例如，默认浏览器跟设备走，本机草稿需区分账号，头像跟账号走，订单按业务权限共享。开发时应同时说明退出登录、换设备和同步失败后用户能看到什么。

客户端接入和微应用示例见[平台与数据接入](./platforms#数据保存和跨设备使用)，接口、文件存储和迁移要求见[多设备与文件存储](./server#多设备与文件存储)。

## AI 开发

用 Codex 打开根目录读取 AGENTS.md，Claude Code 读取 CLAUDE.md，Cursor 读取 .cursor/rules。可直接要求 AI 读取 skills/create-page/SKILL.md，生成包含名称、状态、创建时间的商品列表并验证筛选、编辑、分页。其余指引包括 create-api、create-form、create-component 和 create-module。字段与接口仍须按真实业务定义。

## 比较版本

将新版 Kivo 放在相邻目录，运行 `pnpm upgrade:check ../Kivo`。工具通过 Git 只读比较 design、ui、pro、data 源码。先提交业务改动，再按文件合并需要的差异，同步相关依赖并执行 pnpm check 和 pnpm build。不要覆盖业务配置或已发布的应用标识。

## 中英文

登录页和后台顶栏提供语言切换，保存在浏览器本地。基础导航、登录、工作台词条见 apps/admin/src/locale.ts。业务字段、组件文案和移动端按项目自行翻译。

### 应用升级

在 Git 工作区干净时，执行 `pnpm upgrade:apply ../Kivo-old ../Kivo-new`，分别传入与创建时对应的旧版和新版源码。工具计算已选公共包 src 的差异，先执行 git apply --check，通过后才写入。冲突时停止，请人工合并。升级后核对 git diff，单独处理依赖、应用和配置变化，再运行测试。
