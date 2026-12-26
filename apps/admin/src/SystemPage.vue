<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue'
import { allowed } from './access'
import AddressField from './AddressField.vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Button,
  Input,
  Select,
  Switch,
  Checkbox,
  Pagination,
  Toast,
  CopyButton,
  Spin,
} from '@kit/ui'
import {
  RefreshCw,
  Database,
  CloudUpload,
  Check,
  ScrollText,
  History,
  HardDrive,
  ImageIcon,
  Film,
  FileText,
  Search,
} from '@lucide/vue'
import { api, hasModule } from './server'
const route = useRoute(),
  router = useRouter()
const path = ref(
  route.path === '/logs'
    ? '/logs'
    : route.query.tab === 'upload' && hasModule('upload')
      ? '/upload'
      : '/database',
)
const checked = ref('')
function section(value: string) {
  if (loading.value || saving.value || path.value === value) return
  path.value = value
  void router.replace({ query: value === '/upload' ? { tab: 'upload' } : {} })
  failed.value = false
  if (value === '/upload' ? !policy.value : !db.value) load()
}
const categories = [
  { name: '图片', icon: ImageIcon, mime: 'image/' },
  { name: '视频', icon: Film, mime: 'video/' },
  { name: '文档', icon: FileText, mime: 'application/' },
]
type Policy = {
  allowAll: boolean
  extensions: string[]
  directory: string
  enabled: boolean
  maxMB: number
  types: string[]
}
type DB = {
  postgres?: {
    status: 'missing' | 'invalid' | 'configured'
    host?: string
    port?: number
    name?: string
    username?: string
  }
  path?: string
  host?: string
  address?: string
  port?: number
  username?: string
  tls?: boolean
  name: string
  driver: string
  version: string
  latency: number
  pool: number
  timeout: number
}
type Log = {
  requestId: string
  time: string
  account: string | null
  route: string
  client: string
  status: number
  durationMs: number
  method: string
  source: string
  target?: string
}
const db = ref<DB>()
const policy = ref<Policy>(),
  formats = ref<string[]>([]),
  baseline = ref(''),
  saving = ref(false)
const validFolder = computed(() => {
  const name = policy.value?.directory ?? ''
  return (
    name.length <= 160 &&
    name
      .split('/')
      .every(
        (part) =>
          /^[a-zA-Z0-9_-]{1,48}$/.test(part) &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(part),
      )
  )
})
const storageRoot = ref(''),
  separator = ref('/')
const uploadUrl = new URL('/api/v1/files', window.location.origin).href
const storagePath = computed(() =>
  validFolder.value && policy.value
    ? storageRoot.value + policy.value.directory.split('/').join(separator.value)
    : '',
)
const custom = ref('')
function resetPolicy(value: Policy) {
  policy.value = value
  baseline.value = JSON.stringify(value)
  custom.value = value.extensions.join(', ')
}
watch(
  custom,
  (text) => {
    if (policy.value)
      policy.value.extensions = [
        ...new Set(
          text
            .toLowerCase()
            .split(/[,，;；\s]+/)
            .filter(Boolean)
            .map((ext) => ext.replace(/^\./, '')),
        ),
      ]
  },
  { flush: 'sync' },
)
const validExtensions = computed(
  () =>
    !!policy.value &&
    policy.value.extensions.length <= 100 &&
    policy.value.extensions.every(
      (ext) => ext.length <= 64 && /^[a-z0-9][a-z0-9_+-]*(?:\.[a-z0-9][a-z0-9_+-]*)*$/.test(ext),
    ),
)
const validTypes = computed(
  () =>
    !!policy.value &&
    (policy.value.allowAll ||
      (validExtensions.value && !!(policy.value.types.length || policy.value.extensions.length))),
)
const dirty = computed(() => JSON.stringify(policy.value) !== baseline.value)
const logs = ref<Log[]>([]),
  total = ref(0),
  errorCount = ref(0),
  size = ref(20),
  before = ref(0),
  scroll = ref<HTMLElement>(),
  kind = ref('access'),
  client = ref(''),
  term = ref(''),
  errorsOnly = ref(false),
  page = ref(1)
const clients: Record<string, string> = {
  admin: '管理后台',
  desktop: '桌面端',
  app: '移动端',
  weixin: '微信小程序',
  website: '网站',
  unknown: '未识别',
}
const options = [
  { label: '全部客户端', value: '' },
  ...Object.entries(clients).map(([value, label]) => ({ value, label })),
]
let seq = 0
async function fetchLogs(refresh = false) {
  const id = ++seq
  if (refresh) before.value = 0
  loading.value = true
  failed.value = false
  try {
    const params = new URLSearchParams({
      page: String(page.value),
      size: String(size.value),
      client: client.value,
      q: term.value.trim(),
      errors: errorsOnly.value ? '1' : '0',
    })
    if (before.value) params.set('before', String(before.value))
    const result = await api<{ items: Log[]; total: number; errorCount: number; before: number }>(
      'admin/logs/' + kind.value + '?' + params,
    )
    if (seq !== id) return
    before.value = result.before
    total.value = result.total
    errorCount.value = result.errorCount
    const last = Math.max(1, Math.ceil(total.value / size.value))
    if (page.value > last) {
      page.value = last
      await fetchLogs()
      return
    }
    logs.value = result.items
    scroll.value?.scrollTo(0, 0)
  } catch {
    if (seq === id) failed.value = true
  } finally {
    if (seq === id) loading.value = false
  }
}
function paginate(next: number, count: number) {
  page.value = size.value === count ? next : 1
  size.value = count
  fetchLogs()
}
watch([term, client, errorsOnly], (_, __, cleanup) => {
  page.value = 1
  seq++
  const timer = setTimeout(() => fetchLogs(true), 250)
  cleanup(() => clearTimeout(timer))
})
const loading = ref(false),
  failed = ref(false)
async function load() {
  if (path.value === '/logs') return fetchLogs(true)
  if (loading.value) return
  loading.value = true
  failed.value = false
  try {
    if (path.value === '/database') {
      const info = await api<DB>('admin/database')
      db.value = info
      checked.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    } else if (path.value === '/upload') {
      const data = await api<{
        policy: Policy
        formats: string[]
        storageRoot: string
        separator: string
      }>('admin/upload')
      storageRoot.value = data.storageRoot
      separator.value = data.separator
      resetPolicy(data.policy)
      formats.value = data.formats
    }
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)
function switchLog(value: string) {
  if (!loading.value && kind.value !== value) {
    page.value = 1
    kind.value = value
    load()
  }
}
const canEdit = computed(() => allowed('settings', 'edit'))
async function save() {
  if (!canEdit.value) return
  if (!policy.value || saving.value) return
  saving.value = true
  try {
    const result = await api<Policy>(
      'admin/upload',
      'PUT',
      policy.value.allowAll && !validExtensions.value
        ? { ...policy.value, extensions: JSON.parse(baseline.value).extensions }
        : policy.value,
    )
    resetPolicy(result)
    Toast.success('上传配置已生效')
  } catch {
    Toast.error('保存失败，请重试')
  } finally {
    saving.value = false
  }
}
const sizeOptions = computed(() =>
  [
    ...new Set([
      ...Array.from({ length: 20 }, (_, i) => i + 1),
      32,
      50,
      64,
      100,
      128,
      200,
      256,
      500,
      512,
      1024,
      2048,
      3072,
      4096,
      5120,
      policy.value?.maxMB ?? 20,
    ]),
  ]
    .sort((a, b) => a - b)
    .map((value) => ({
      value,
      label: value % 1024 === 0 ? value / 1024 + ' GiB' : value + ' MiB',
    })),
)
</script>
<template>
  <section class="ops" :class="{ journal: path === '/logs' }">
    <div class="bar">
      <div class="sections" v-if="path !== '/logs'">
        <button
          :disabled="loading || saving"
          :aria-pressed="path === '/database'"
          @click="section('/database')"
        >
          <Database :size="16" />数据库状态
        </button>
        <button
          v-if="hasModule('upload')"
          :disabled="loading || saving"
          :aria-pressed="path === '/upload'"
          @click="section('/upload')"
        >
          <CloudUpload :size="17" />文件上传<span v-if="policy && dirty" title="未保存">•</span>
        </button>
      </div>
      <div v-else class="sections">
        <button :disabled="loading" :aria-pressed="kind === 'access'" @click="switchLog('access')">
          <ScrollText :size="16" />访问日志
        </button>
        <button :disabled="loading" :aria-pressed="kind === 'audit'" @click="switchLog('audit')">
          <History :size="16" />操作审计
        </button>
      </div>
      <span v-if="path === '/upload' && policy && !canEdit">只读</span
      ><template v-else-if="path === '/upload' && policy">
        <Button :disabled="!dirty || saving" @click="resetPolicy(JSON.parse(baseline))"
          >撤销更改</Button
        >
        <Button
          type="primary"
          :disabled="!dirty || !validFolder || !validTypes"
          :loading="saving"
          @click="save"
          >保存配置</Button
        >
      </template>
      <Button v-else :loading="loading" @click="load"
        ><template #icon><RefreshCw :size="15" /></template
        >{{ path === '/database' ? '检测连接' : '刷新' }}</Button
      >
    </div>
    <div v-if="failed" class="state" role="alert">
      无法读取服务端数据，请检查连接。<Button type="link" @click="load">重试</Button>
    </div>
    <div v-else-if="loading && path !== '/logs' && (path !== '/database' || !db)" class="state">
      <Spin />
    </div>
    <template v-else-if="path === '/logs'">
      <div class="tools">
        <Input
          v-model:value="term"
          allow-clear
          :maxlength="128"
          aria-label="搜索日志"
          placeholder="账号、接口或请求 ID"
          style="width: min(100%, 300px)"
          ><template #prefix><Search :size="15" /></template
        ></Input>
        <Select
          v-model:value="client"
          :options="options"
          aria-label="客户端"
          style="width: 142px"
        />
        <Checkbox v-model:checked="errorsOnly">仅异常（{{ errorCount }}）</Checkbox>
      </div>
      <div class="scroll" ref="scroll" :aria-busy="loading">
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>客户端</th>
              <th>账号</th>
              <th>请求</th>
              <th>状态码</th>
              <th>耗时</th>
              <th>请求 ID</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in logs" :key="r.requestId">
              <td>{{ new Date(r.time).toLocaleString('zh-CN', { hour12: false }) }}</td>
              <td>
                {{ clients[r.client] ?? r.client }}{{ r.source === 'declared' ? '（声明）' : '' }}
              </td>
              <td>{{ r.account || '—' }}</td>
              <td>
                <code :class="{ write: r.method !== 'GET' }">{{ r.method }}</code> {{ r.route
                }}<small v-if="r.target">{{ r.target }}</small>
              </td>
              <td>
                <b :class="{ bad: r.status >= 400 }">{{ r.status }}</b>
              </td>
              <td>{{ r.durationMs }} ms</td>
              <td :title="r.requestId">
                {{ r.requestId.slice(0, 8) }} <CopyButton :text="r.requestId" />
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="loading" class="state"><Spin /></div>
        <div class="state" v-else-if="!logs.length">暂无匹配记录</div>
      </div>
      <div class="pager">
        <small
          >近 7 天 · 共 {{ total }} 条<span v-if="total">
            · 第 {{ (page - 1) * size + 1 }}–{{ Math.min(page * size, total) }} 条</span
          ></small
        >
        <Pagination
          :current="page"
          :total="total"
          :page-size="size"
          :disabled="loading"
          show-size-changer
          :page-size-options="['10', '20', '50', '100']"
          :show-quick-jumper="total > size"
          :responsive="true"
          show-less-items
          @change="paginate"
        />
      </div>
    </template>
    <div class="db-status" v-else-if="path === '/database' && db">
      <div>
        <div class="summary">
          <i><Database :size="24" /></i>
          <div>
            <h3>
              {{ db.driver === 'sqlite' ? 'SQLite' : 'PostgreSQL' }}
              <b><Check :size="14" />已连接</b>
            </h3>
            <small>上次检测 {{ checked }}</small>
          </div>
        </div>
        <AddressField
          :label="db.path ? '文件路径' : '连接主机'"
          :value="db.path || db.host || ''"
          :url="!db.path"
        />
        <dl>
          <div>
            <dt>数据库名</dt>
            <dd>{{ db.name }}</dd>
          </div>
          <div>
            <dt>版本</dt>
            <dd>{{ db.version }}</dd>
          </div>
          <div>
            <dt>查询耗时</dt>
            <dd>{{ db.latency }} ms</dd>
          </div>
          <div>
            <dt>{{ db.driver === 'sqlite' ? '锁等待超时' : '连接超时' }}</dt>
            <dd>{{ db.timeout }} 秒</dd>
          </div>
          <template v-if="db.driver === 'postgres'"
            ><div>
              <dt>端口</dt>
              <dd>{{ db.port }}</dd>
            </div>
            <div>
              <dt>当前账号</dt>
              <dd>{{ db.username }}</dd>
            </div>
            <div v-if="db.address">
              <dt>服务端 IP</dt>
              <dd>{{ db.address }}</dd>
            </div>
            <div>
              <dt>连接方式</dt>
              <dd>{{ db.tls ? 'TLS' : db.address ? 'TCP' : 'Unix Socket' }}</dd>
            </div>
            <div>
              <dt>连接池上限</dt>
              <dd>{{ db.pool }}</dd>
            </div></template
          >
        </dl>
      </div>
      <template v-if="db.driver === 'sqlite'">
        <small
          >自定义文件位置请设置 <code>KIVO_SQLITE_PATH</code>。迁移已有数据库前请停服并备份。</small
        >
        <div class="standby">
          <div class="summary">
            <i><Database :size="24" /></i>
            <div>
              <h3>PostgreSQL</h3>
              <small>{{
                db.postgres?.status === 'configured'
                  ? '已配置 · 未启用，尚未检测连接'
                  : db.postgres?.status === 'invalid'
                    ? '无法解析连接地址，请检查 DATABASE_URL'
                    : '未配置 · 当前使用 SQLite'
              }}</small>
            </div>
          </div>
          <dl v-if="db.postgres?.status === 'configured'">
            <div>
              <dt>连接主机</dt>
              <dd>{{ db.postgres.host }}</dd>
            </div>
            <div>
              <dt>端口</dt>
              <dd>{{ db.postgres.port }}</dd>
            </div>
            <div>
              <dt>数据库名</dt>
              <dd>{{ db.postgres.name || '默认' }}</dd>
            </div>
            <div>
              <dt>账号</dt>
              <dd>{{ db.postgres.username || '默认' }}</dd>
            </div>
          </dl>
          <small
            >在服务端设置 <code>DATABASE_URL</code> 和
            <code>DATABASE_DRIVER=postgres</code> 后重启。SQLite 数据不会自动迁移。</small
          >
        </div>
      </template>
      <small v-else>连接由服务端启动时建立，修改连接参数需更新部署环境并重启服务。</small>
    </div>
    <div class="cols" v-else-if="policy">
      <div>
        <div class="toggle">
          <div><strong>允许上传文件</strong><small>对所有客户端的新上传生效</small></div>
          <Switch
            v-model:checked="policy.enabled"
            :disabled="!canEdit || saving"
            aria-label="允许上传文件"
          />
        </div>
        <label
          >单个文件大小上限<Select
            v-model:value="policy.maxMB"
            :disabled="!canEdit || saving"
            :options="sizeOptions"
        /></label>
        <div class="mode">
          <strong
            >允许所有格式
            <span v-if="!policy.allowAll" class="count"
              >已选 {{ policy.types.length + policy.extensions.length }} 种</span
            ></strong
          ><Switch
            aria-label="允许所有格式"
            v-model:checked="policy.allowAll"
            :disabled="!canEdit || saving"
          />
        </div>
        <small v-if="policy.allowAll"
          >包括无扩展名文件。大小和访问权限限制仍然生效，未验证格式仅供下载。</small
        >
        <template v-else>
          <div class="formats" v-for="category in categories" :key="category.mime">
            <span><component :is="category.icon" :size="16" />{{ category.name }}</span>
            <div>
              <Checkbox
                v-for="type in formats.filter((f) => f.startsWith(category.mime))"
                :key="type"
                :checked="policy.types.includes(type)"
                :disabled="!canEdit || saving"
                @change="
                  policy.types = policy.types.includes(type)
                    ? policy.types.filter((t) => t !== type)
                    : [...policy.types, type]
                "
                >{{ type.split('/')[1].toUpperCase() }}</Checkbox
              >
            </div>
          </div>
          <label class="custom"
            >自定义扩展名<Input
              v-model:value="custom"
              :disabled="!canEdit || saving"
              placeholder="例如 docx, xlsx, zip, tar.gz"
              allow-clear
          /></label>
          <small>多个后缀用逗号或空格分隔，最多 100 种。按文件名匹配的文件仅供下载。</small>
          <p v-if="!validTypes" role="alert">
            请选择格式或输入有效扩展名，不要使用通配符。
          </p></template
        >
      </div>
      <div>
        <div class="summary">
          <i><HardDrive :size="24" /></i>
          <div>
            <h3>本地磁盘</h3>
            <small>仅文件所有者可读取</small>
          </div>
        </div>
        <div class="folder-head">
          <label for="upload-folder">存储子目录</label
          ><Button
            type="link"
            size="small"
            :disabled="!canEdit || saving || policy.directory === 'files'"
            @click="policy.directory = 'files'"
            >恢复默认</Button
          >
        </div>
        <Input
          id="upload-folder"
          allow-clear
          :status="validFolder ? undefined : 'error'"
          v-model:value="policy.directory"
          :disabled="!canEdit || saving"
          placeholder="例如 media/images"
          :maxlength="160"
        />
        <p role="alert" v-if="!validFolder">
          使用英文、数字、短横线或下划线，层级用 / 分隔，每段最多 48 个字符，避免系统保留名称。
        </p>
        <AddressField
          :label="policy.directory === JSON.parse(baseline).directory ? '保存位置' : '待保存位置'"
          :value="storagePath"
        />
        <small
          >子目录仅影响新上传的文件。更换根目录请设置服务端
          <code>KIVO_UPLOAD_ROOT</code>，迁移原文件后重启。</small
        >
        <AddressField label="上传接口" :value="uploadUrl" url />
      </div>
    </div>
  </section>
</template>
<style scoped>
.ops {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  min-height: 100%;
  color: var(--ink);
  overflow: hidden;
}
.journal {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.bar,
.tools,
.pager,
h3,
.toggle,
.formats,
b {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.bar,
.pager,
.tools {
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
}
.bar :deep(.ant-btn) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
h3 {
  font-weight: 600;
  margin: 0 auto 0 0;
  font-size: 16px;
}
h3 svg {
  color: var(--primary);
}
h3 {
  font-size: 15px;
  margin: 0 0 16px;
}
.state {
  padding: 52px 12px;
  text-align: center;
  color: var(--muted);
}
.scroll {
  overflow: auto;
  min-height: 0;
  flex: 1;
}
table {
  width: 100%;
  white-space: nowrap;
  border-collapse: collapse;
  font-size: 13px;
}
th,
td {
  padding: 10px 16px;
  text-align: left;
  border-bottom: 1px solid var(--line);
}
th {
  position: sticky;
  top: 0;
  background: var(--hover);
  color: var(--muted);
  z-index: 1;
}
tr:hover {
  background: var(--hover);
}
b {
  display: inline-flex;
  gap: 4px;
  color: var(--good);
  background: color-mix(in srgb, var(--good) 10%, transparent);
  border-radius: 5px;
  padding: 2px 7px;
  font-size: 12px;
}
.bad,
[role='alert'] {
  color: var(--bad);
}
.bad {
  background: color-mix(in srgb, var(--bad) 10%, transparent);
}
code {
  font-weight: 600;
  color: var(--muted);
}
.pager,
.toggle {
  justify-content: space-between;
}
.pager {
  border-top: 1px solid var(--line);
  border-bottom: 0;
  padding-block: 9px;
}
.cols {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr));
  max-width: 1080px;
  padding: 22px;
  gap: 32px;
}
.cols > div {
  min-width: 0;
}
.cols > div + div {
  border-left: 1px solid var(--line);
  padding-left: 28px;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 18px 24px;
  margin-bottom: 18px;
}
dt,
small {
  color: var(--muted);
}
dd {
  overflow-wrap: anywhere;
}
small {
  font-size: 13px;
  display: block;
  line-height: 1.7;
}
.cols small {
  margin-top: 12px;
}
.cols label:not(.ant-checkbox-wrapper) {
  display: grid;
  gap: 6px;
  margin-bottom: 16px;
}
.toggle {
  margin-bottom: 20px;
}
.formats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
@media (max-width: 1000px) {
  .cols {
    grid-template-columns: 1fr;
    gap: 22px;
    padding: 16px;
  }
  .cols > div + div {
    padding: 18px 0 0;
    border-left: 0;
    border-top: 1px solid var(--line);
  }
}

.bar {
  padding: 0 18px;
  min-height: 56px;
  gap: 8px;
}
.sections,
.sections button,
.summary,
.summary i,
.formats span,
.formats > div {
  display: flex;
  align-items: center;
}
.sections {
  margin-right: auto;
  gap: 22px;
}
.sections button {
  height: 55px;
  gap: 7px;
  font-weight: 550;
  color: var(--muted);
  border-bottom: 2px solid transparent;
  transition:
    color 0.2s,
    border-color 0.2s;
}
.sections button:hover,
.sections button[aria-pressed='true'] {
  color: var(--primary);
  border-color: currentColor;
}
.sections button:disabled {
  opacity: 0.65;
}
.cols {
  padding: 24px;
  gap: 36px;
}
.summary,
.toggle {
  background: linear-gradient(105deg, var(--accent-bg), var(--hover));
  padding: 16px;
  border-radius: var(--radius);
  gap: 14px;
  margin-bottom: 20px;
}
.summary i {
  width: 44px;
  height: 44px;
  background: var(--surface);
  color: var(--primary);
  justify-content: center;
  border-radius: 12px;
}
.summary h3,
.summary small,
.toggle small {
  margin: 0;
}
.summary small,
.toggle small {
  margin-top: 3px;
}
dl {
  gap: 0;
}
dt,
dd {
  padding: 13px 0;
  border-bottom: 1px solid var(--line);
}
dd {
  text-align: right;
  font-weight: 500;
}
.formats {
  grid-template-columns: 72px 1fr;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.formats span {
  gap: 6px;
  color: var(--muted);
}
.formats > div {
  flex-wrap: wrap;
  gap: 12px;
}
.formats :deep(.ant-checkbox-wrapper) {
  margin: 0;
}
code {
  font-size: 11px;
  background: var(--accent-bg);
  color: var(--primary);
  padding: 3px 5px;
  border-radius: 4px;
  margin-right: 4px;
}
code.write {
  color: var(--good);
  background: color-mix(in srgb, var(--good) 9%, transparent);
}
td {
  font-variant-numeric: tabular-nums;
}
.tools :deep(.ant-input-prefix) {
  margin-right: 8px;
  color: var(--muted);
}
@media (max-width: 640px) {
  .bar {
    padding: 0 12px 8px;
  }
  .sections {
    gap: 16px;
    flex: 1 0 100%;
    height: 44px;
  }
  .sections button {
    height: 44px;
  }
  .cols {
    padding: 14px;
    gap: 16px;
  }
  .tools {
    padding: 10px 12px;
  }
  .bar :deep(.ant-btn) {
    font-size: 13px;
    height: 30px;
  }
  .formats {
    grid-template-columns: 58px 1fr;
  }
  .formats > div {
    gap: 6px;
  }
}
.db-status {
  padding: clamp(14px, 2vw, 26px);
}
.standby {
  border-top: 1px solid var(--line);
  margin-top: 18px;
  padding-top: 18px;
}
.db-status dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 165px), 1fr));
  gap: 14px;
}
.db-status dl > div {
  background: var(--hover);
  border-radius: var(--radius);
  padding: 16px;
}
.db-status dt,
.db-status dd {
  padding: 0;
  border: none;
  text-align: left;
}
.db-status dd {
  font-size: 17px;
  margin: 6px 0 0;
  font-weight: 600;
}
.mode {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 20px 0 6px;
}
.cols label.custom {
  margin: 16px 0 0;
}
.folder-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.cols .folder-head label {
  margin: 0;
  font-weight: 550;
}
.count {
  font-weight: 400;
  font-size: 12px;
  color: var(--muted);
  margin-left: 6px;
}
.pager :deep(.ant-pagination) {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  row-gap: 6px;
}
@media (max-width: 640px) {
  .pager {
    padding: 7px 10px;
    gap: 5px;
  }
  .pager :deep(.ant-pagination-options) {
    display: flex;
    align-items: center;
    margin-left: 0;
  }
  .pager :deep(.ant-pagination-options-quick-jumper) {
    display: none;
  }
}
</style>
