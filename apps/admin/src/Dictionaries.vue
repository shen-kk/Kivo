<script setup lang="ts">
import { computed } from 'vue'
import { matchDictionaryOption } from '@kit/pro'
import {
  BookOpen,
  Plus,
  Search,
  RefreshCw,
  Pencil,
  Trash2,
  Code2,
  ArrowDownUp,
  ListPlus,
  Check,
  Library,
  ChevronRight,
} from '@lucide/vue'
import { Button, Input, Modal, Select, Switch, CopyButton, SortableList, Spin } from '@kit/ui'
import { allowed } from './access'
import { starters, titles, tones, useDictionaryManager } from './useDictionaryManager'
const {
  catalog,
  current,
  code,
  query,
  keyword,
  filter,
  groups,
  items,
  enabled,
  loading,
  saving,
  failure,
  error,
  dialog,
  meta,
  draft,
  batch,
  order,
  seed,
  template,
  chooseTemplate,
  sample,
  example,
  clearFilter,
  load,
  open,
  toggle,
  submit,
} = useDictionaryManager()
const can = (action: 'create' | 'edit' | 'delete') => allowed('dictionaries', action)
const removing = computed(() => dialog.value === 'remove' || dialog.value === 'drop')
const statusChoices = [
  { label: '全部状态', value: 'all' },
  { label: '已启用', value: 'enabled' },
  { label: '已停用', value: 'disabled' },
]
const color = (tone: string) => (tone === 'default' ? 'var(--muted)' : 'var(--' + tone + ')')
</script>
<template>
  <div class="dict-page">
    <div class="dict-layout">
      <section class="directory panel" aria-label="字典目录">
        <div class="line">
          <h2>
            字典目录 <small>{{ catalog.length }}</small>
          </h2>
          <button
            class="action"
            aria-label="刷新字典"
            title="刷新字典"
            :disabled="saving || loading"
            @click="load()"
          >
            <RefreshCw :size="15" />
          </button>
          <Button
            v-if="can('create')"
            type="primary"
            :disabled="loading || saving"
            @click="open('create')"
            ><Plus :size="15" />新建字典</Button
          >
        </div>
        <Input v-model:value="query" aria-label="搜索字典" placeholder="搜索名称或编码" allow-clear
          ><template #prefix><Search :size="15" /></template
        ></Input>
        <div class="entries">
          <button
            v-for="row in groups"
            :key="row.code"
            :aria-pressed="row.code === code"
            :disabled="saving"
            @click="load(row.code, false)"
          >
            <BookOpen :size="17" /><span
              ><b>{{ row.name }}</b
              ><code>{{ row.code }}</code></span
            ><small>{{ row.count }}</small>
          </button>
          <p v-if="!groups.length && !loading">{{ query ? '没有匹配的字典' : '暂无字典' }}</p>
        </div>
      </section>
      <section class="panel workspace" aria-label="字典详情" :aria-busy="loading || saving">
        <div v-if="loading" class="center"><Spin /></div>
        <div v-else-if="failure" class="center" role="alert">
          {{ failure }}<Button @click="load()">重新加载</Button>
        </div>
        <template v-else-if="current">
          <div class="summary">
            <div class="line wrap">
              <h2>{{ current.name }}</h2>
              <Button @click="open('usage')" :disabled="saving"
                ><Code2 :size="16" />接入示例</Button
              >
              <button
                v-if="can('edit')"
                class="action"
                title="编辑字典"
                aria-label="编辑字典"
                :disabled="saving"
                @click="open('edit')"
              >
                <Pencil :size="16" />
              </button>
              <button
                v-if="can('delete')"
                class="action danger"
                aria-label="删除字典"
                :title="current.items.length ? '请先清空字典选项' : '删除字典'"
                :disabled="saving || !!current.items.length"
                @click="open('remove')"
              >
                <Trash2 :size="16" />
              </button>
            </div>
            <div class="line identifier">
              <code>{{ current.code }}</code><CopyButton :key="current.code" :text="current.code" />
            </div>
            <p v-if="current.note">{{ current.note }}</p>
          </div>
          <div class="toolbar line wrap">
            <Input
              v-model:value="keyword"
              class="search-options"
              placeholder="搜索选项名称或值"
              aria-label="搜索选项"
              allow-clear
              ><template #prefix><Search :size="15" /></template
            ></Input>
            <Select
              v-model:value="filter"
              aria-label="按启用状态筛选"
              :options="statusChoices"
              class="filter-state"
            />
            <div class="line tools">
              <Button
                v-if="can('edit')"
                :disabled="saving || current.items.length < 2"
                @click="open('sort')"
                ><ArrowDownUp :size="15" />排序</Button
              >
              <Button v-if="can('create')" :disabled="saving" @click="open('batch')"
                ><ListPlus :size="16" />批量添加</Button
              >
              <Button v-if="can('create')" type="primary" :disabled="saving" @click="open('add')"
                ><Plus :size="15" />新增选项</Button
              >
            </div>
          </div>
          <div class="option-list" :key="code">
            <div class="option-row headings">
              <span>选项名称</span><span>选项值</span><span>启用</span
              ><span v-if="can('edit') || can('delete')">操作</span>
            </div>
            <div class="option-row" v-for="item in items" :key="item.value">
              <span class="tag" :style="{ '--tone': color(item.tone) }">{{ item.label }}</span>
              <code>{{ item.value }}</code>
              <Switch
                v-if="can('edit')"
                :aria-label="'启用' + item.label"
                :checked="item.enabled"
                :disabled="saving"
                @change="toggle(item)"
              />
              <span v-else>{{ item.enabled ? '已启用' : '已停用' }}</span>
              <div class="line controls" v-if="can('edit') || can('delete')">
                <button
                  v-if="can('edit')"
                  :aria-label="'编辑选项 ' + item.label"
                  title="编辑选项"
                  :disabled="saving"
                  class="action"
                  @click="open('change', item)"
                >
                  <Pencil :size="15" />
                </button>
                <button
                  v-if="can('delete')"
                  :aria-label="'删除选项 ' + item.label"
                  title="删除选项"
                  :disabled="saving"
                  class="action danger"
                  @click="open('drop', item)"
                >
                  <Trash2 :size="15" />
                </button>
              </div>
            </div>
            <div v-if="!items.length" class="center compact">
              <template v-if="keyword || filter !== 'all'"
                >没有匹配的选项<Button @click="clearFilter">清空筛选</Button></template
              >
              <template v-else
                >暂无选项
                <p v-if="can('create')">
                  可逐个添加，也可以从表格复制多行，使用「批量添加」。
                </p></template
              >
            </div>
          </div>
          <div class="totals">
            共 {{ current.items.length }} 项 <span>启用 {{ enabled.length }}</span
            ><span>停用 {{ current.items.length - enabled.length }}</span
            ><span v-if="keyword || filter !== 'all'">匹配 {{ items.length }} 项</span>
          </div>
        </template>
        <div v-else class="center welcome">
          <div class="emblem"><Library :size="30" /></div>
          <h2>{{ can('create') ? '创建第一个字典' : '暂无可查看的字典' }}</h2>
          <template v-if="can('create')">
            <p>让多个页面共用一组选项。选择模板后，可以修改名称和编码再保存。</p>
            <div class="templates">
              <button v-for="s in starters" :key="s.code" @click="open('create', undefined, s)">
                <span class="line"
                  ><b>{{ s.name }}</b
                  ><ChevronRight :size="15"
                /></span>
                <span class="line wrap"
                  ><span
                    v-for="i in s.items"
                    :key="i.value"
                    class="tag"
                    :style="{ '--tone': color(i.tone) }"
                    >{{ i.label }}</span
                  ></span
                >
              </button>
            </div>
            <Button @click="open('create')"><Plus :size="16" />从空白创建</Button>
          </template>
        </div>
      </section>
    </div>
    <Modal
      v-if="dialog"
      open
      :size="
        ['drop', 'remove'].includes(dialog)
          ? 'confirm'
          : ['batch', 'sort', 'usage'].includes(dialog)
            ? 'wide'
            : 'form'
      "
      :title="titles[dialog]"
      :closable="!saving"
      :keyboard="!saving"
      @cancel="dialog = undefined"
    >
      <form class="dict-form" @submit.prevent="submit">
        <template v-if="dialog === 'create' || dialog === 'edit'">
          <div v-if="dialog === 'create'" class="line wrap">
            模板
            <Button
              v-for="s in [{ code: '', name: '空白' }, ...starters]"
              :key="s.code"
              size="small"
              :type="s.code === template ? 'primary' : 'default'"
              :aria-pressed="s.code === template"
              @click="chooseTemplate(s.code)"
              >{{ s.name }}</Button
            >
          </div>
          <label
            >字典名称<Input
              v-model:value="meta.name"
              :maxlength="48"
              placeholder="例如，优先级"
              autofocus
          /></label>
          <label
            >字典编码<Input
              v-model:value="meta.code"
              :disabled="dialog === 'edit'"
              :maxlength="64"
              placeholder="例如，priority"
          /></label>
          <p>小写字母开头，可用数字、下划线和短横线。创建后编码固定。</p>
          <label
            >备注（选填）<Input
              v-model:value="meta.note"
              :maxlength="160"
              placeholder="说明使用场景或关联页面"
          /></label>
          <div v-if="seed.length" class="line wrap">
            初始选项<span
              v-for="i in seed"
              :key="i.value"
              class="tag"
              :style="{ '--tone': color(i.tone) }"
              >{{ i.label }}</span
            >
          </div>
        </template>
        <template v-else-if="dialog === 'add' || dialog === 'change'">
          <label
            >选项名称<Input
              v-model:value="draft.label"
              :maxlength="64"
              placeholder="界面显示的文字，例如 紧急"
              autofocus
          /></label>
          <label
            >选项值<Input
              v-model:value="draft.value"
              :maxlength="64"
              :disabled="dialog === 'change'"
              placeholder="业务保存的值，例如 urgent"
          /></label>
          <p>保存后选项值固定。要替换旧值，请先停用旧选项。</p>
          <div class="line wrap">
            标签颜色
            <button
              v-for="(label, tone) in tones"
              :key="tone"
              type="button"
              class="tag"
              :style="{ '--tone': color(tone) }"
              :aria-pressed="draft.tone === tone"
              @click="draft.tone = tone"
            >
              <Check v-if="draft.tone === tone" :size="13" />{{ label }}
            </button>
          </div>
          <div class="line">
            启用选项<Switch v-model:checked="draft.enabled" aria-label="启用选项" />
          </div>
        </template>
        <template v-else-if="dialog === 'batch'">
          <p>每行填写「选项值 名称」，可用空格、制表符或逗号分隔。支持从表格粘贴两列。</p>
          <textarea
            v-model="batch"
            aria-label="批量选项"
            rows="7"
            placeholder="low 低&#10;normal 普通&#10;high 高"
          ></textarea>
          <p>新增 {{ batch.trim() ? batch.trim().split('\n').length : 0 }} 项，保留原有选项。</p>
        </template>
        <template v-else-if="dialog === 'sort'"
          ><p>拖动选项或点击箭头调整顺序，保存后业务下拉框将按此顺序展示。</p>
          <SortableList v-model="order"
        /></template>
        <template v-else-if="dialog === 'usage' && current">
          <b>下拉框预览</b>
          <Select
            v-model:value="sample"
            :options="enabled"
            show-search
            allow-clear
            :filter-option="matchDictionaryOption"
            placeholder="请选择"
            :not-found-content="'暂无启用项'"
          />
          <p>
            保存的值为 <code>{{ sample ?? '—' }}</code>
          </p>
          <div class="line"><b>标准列表字段</b><CopyButton :text="example" /></div>
          <code class="snippet">{{ example }}</code>
          <div class="line">
            <b>登录后读取</b><CopyButton :text="'/api/v1/auth/dictionaries/' + current.code" />
          </div>
          <code class="snippet">GET /api/v1/auth/dictionaries/{{ current.code }}</code>
          <p>按 enabled 筛选可选项，历史记录按 value 查找名称。</p>
        </template>
        <template v-else-if="dialog === 'drop'"
          ><b>确认删除选项「{{ draft.label }}」？</b>
          <p>
            删除后历史记录可能只能显示原值「{{ draft.value }}」。如需保留名称，建议停用。
          </p></template
        >
        <template v-else-if="dialog === 'remove'"
          ><b>确认删除字典「{{ current?.name }}」？</b>
          <p>请先确认没有业务页面再引用此编码。</p></template
        >
        <div v-if="error" class="kit-error" role="alert">{{ error }}</div>
      </form>
      <template #footer>
        <Button :disabled="saving" @click="dialog = undefined">{{
          dialog === 'usage' ? '关闭' : '取消'
        }}</Button>
        <Button
          v-if="dialog !== 'usage'"
          type="primary"
          :danger="removing"
          :loading="saving"
          @click="submit"
          >{{ removing ? '确认删除' : '保存' }}</Button
        >
      </template>
    </Modal>
  </div>
</template>
<style scoped>
.dict-page {
  container-type: inline-size;
  height: 100%;
}
.dict-layout {
  display: grid;
  grid-template-columns: clamp(260px, 24%, 340px) minmax(0, 1fr);
  gap: 12px;
  height: 100%;
  min-height: 350px;
}
.panel {
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}
.line,
.action,
.tag,
.dict-page :deep(.ant-btn) {
  display: flex;
  align-items: center;
  gap: 7px;
}
.wrap {
  flex-wrap: wrap;
}
h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 650;
  font-size: 1.12em;
  line-height: 1.45;
  flex: 1;
  overflow-wrap: anywhere;
}
small {
  border-radius: 6px;
  background: var(--bg);
  color: var(--muted);
  padding: 2px 7px;
  font-weight: 500;
  font-size: 12px;
}
p,
.totals,
.headings {
  color: var(--muted);
  font-size: 0.94em;
  line-height: 1.65;
}
code,
.tag,
p {
  overflow-wrap: anywhere;
}
code {
  font-size: 0.92em;
}
.action {
  color: var(--muted);
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
}
.action:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.action:not(:disabled):hover {
  color: var(--primary);
  background: var(--accent-bg);
}
.danger:not(:disabled):hover {
  color: var(--bad);
  background: color-mix(in srgb, var(--bad) 10%, transparent);
}
.directory {
  padding: 16px 12px 8px;
  gap: 14px;
}
.directory > .line {
  gap: 4px;
}
.directory :deep(.ant-btn) {
  padding-inline: 10px;
}
.directory :deep(.ant-input-prefix),
.toolbar :deep(.ant-input-prefix) {
  color: var(--muted);
  margin-right: 7px;
}
.entries,
.option-list {
  min-height: 0;
  overflow: auto;
  flex: 1;
}
.entries button {
  display: grid;
  width: 100%;
  grid-template-columns: 20px 1fr auto;
  align-items: center;
  text-align: left;
  gap: 9px;
  padding: 11px 10px;
  border-radius: 9px;
  margin-bottom: 4px;
}
.entries b {
  font-weight: 550;
  overflow-wrap: anywhere;
}
.entries code {
  display: block;
  color: var(--muted);
  margin-top: 3px;
}
.entries svg {
  color: var(--muted);
}
.entries button:hover,
.option-row:not(.headings):hover {
  background: var(--hover);
}
.entries button[aria-pressed='true'] {
  color: var(--primary);
  background: var(--accent-bg);
}
.entries [aria-pressed='true'] svg,
.entries [aria-pressed='true'] small {
  color: inherit;
}
.entries p {
  padding: 24px;
  text-align: center;
}
.summary {
  padding: 18px 20px 15px;
  border-bottom: 1px solid var(--line);
}
.summary h2 {
  font-size: 1.32em;
  flex-basis: 130px;
}
.summary p {
  margin-top: 8px;
}
.identifier {
  color: var(--muted);
  gap: 14px;
  margin-top: 3px;
}
.toolbar {
  padding: 16px 20px;
  gap: 10px;
}
.toolbar .search-options {
  flex: 1 1 160px;
  max-width: 300px;
}
.filter-state {
  width: 106px;
}
.tools {
  margin-left: auto;
  flex-wrap: wrap;
}
.tools :deep(.ant-btn) {
  padding-inline: 11px;
}
.option-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(58px, 16%) 74px;
  gap: 14px;
  align-items: center;
  padding: 10px 22px;
  min-height: 54px;
  border-bottom: 1px solid var(--line);
}
.option-row > * {
  justify-self: start;
}
.headings {
  background: var(--hover);
  min-height: 40px;
  position: sticky;
  top: 0;
  z-index: 2;
  font-weight: 550;
}
.headings span:nth-child(4) {
  justify-self: center;
}
.controls {
  justify-self: center;
}
.tag {
  color: var(--tone);
  background: color-mix(in srgb, var(--tone) 10%, var(--surface));
  border-radius: 6px;
  padding: 4px 9px;
  gap: 4px;
  font-weight: 500;
  font-size: 0.94em;
  min-width: 0;
  display: inline-flex;
  max-width: 100%;
}
.tag[aria-pressed='true'] {
  outline: 1px solid var(--tone);
}
.totals {
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
  padding: 12px 20px;
  border-top: 1px solid var(--line);
}
.center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 13px;
  text-align: center;
  color: var(--muted);
  padding: 24px;
  flex: 1;
  overflow: auto;
}
.compact {
  padding-top: 52px;
}
.welcome h2 {
  flex: none;
  font-size: 1.35em;
  color: var(--ink);
}
.welcome {
  justify-content: safe center;
}
.emblem {
  display: grid;
  place-items: center;
  background: var(--accent-bg);
  color: var(--primary);
  border-radius: 16px;
  width: 58px;
  min-height: 58px;
}
.templates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 184px), 1fr));
  width: min(100%, 740px);
  gap: 12px;
  margin: 10px 0;
}
.templates button {
  border-radius: var(--radius);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  border: 1px solid var(--line);
  color: var(--ink);
}
.templates button:hover {
  border-color: var(--primary);
  background: var(--hover);
}
.templates .line:first-child {
  width: 100%;
  justify-content: space-between;
}
.templates .tag {
  font-size: 12px;
  padding: 2px 6px;
}
.dict-form {
  display: flex;
  flex-direction: column;
  gap: 15px;
}
.dict-form label {
  display: grid;
  gap: 6px;
  font-weight: 500;
}
.dict-form label input {
  font-weight: 400;
}
.dict-form textarea,
.snippet {
  white-space: pre-wrap;
  border-radius: 8px;
  padding: 12px;
  background: var(--bg);
  color: var(--ink);
  border: 1px solid var(--line);
  resize: vertical;
}
.dict-form textarea:focus {
  outline: 1px solid var(--primary);
}
.dict-form b {
  flex: 1;
}
@container (max-width:900px) {
  .dict-layout {
    grid-template-columns: 250px minmax(0, 1fr);
  }
  .toolbar,
  .summary {
    padding: 12px;
  }
  .tools {
    margin-left: 0;
  }
  .option-row {
    padding: 9px 12px;
    gap: 8px;
  }
  .directory {
    padding: 12px 9px;
  }
  .directory h2 {
    font-size: 1em;
  }
}
@container (max-width:710px) {
  .dict-layout {
    display: flex;
    flex-direction: column;
    min-height: 540px;
  }
  .directory {
    gap: 8px;
    display: grid;
    grid-template-columns: 1fr minmax(110px, 40%);
    flex-shrink: 0;
  }
  .entries {
    grid-column: 1/-1;
    display: flex;
    gap: 5px;
  }
  .entries button {
    width: auto;
    min-width: 120px;
    max-width: 210px;
    flex-shrink: 0;
    display: flex;
    padding: 6px 10px;
    margin: 0;
  }
  .entries button span {
    min-width: 0;
  }
  .entries b,
  .entries code {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .entries svg {
    display: none;
  }
  .entries p {
    padding: 0;
  }
  .workspace {
    flex: 1;
  }
  .totals {
    padding: 8px 12px;
    gap: 12px;
  }
}
@container (max-width:510px) {
  .directory {
    display: flex;
  }
  .summary .line {
    gap: 3px;
  }
  .summary h2 {
    flex-basis: 90px;
    font-size: 1.12em;
  }
  .summary .identifier {
    gap: 8px;
  }
  .tools {
    gap: 5px;
  }
  .tools :deep(.ant-btn) {
    padding-inline: 7px;
    gap: 4px;
    font-size: 13px;
  }
  .option-row {
    grid-template-columns: minmax(0, 1fr) 50px 62px;
    gap: 4px 8px;
  }
  .option-row code {
    grid-row: 2;
    grid-column: 1;
    color: var(--muted);
  }
  .option-row > :nth-child(3) {
    grid-column: 2;
    grid-row: 1 / 3;
  }
  .option-row > :nth-child(4) {
    grid-column: 3;
    grid-row: 1 / 3;
  }
  .headings span:first-child {
    grid-column: 1;
    grid-row: 1 / 3;
  }
  .headings span:nth-child(2) {
    display: none;
  }
  .controls {
    gap: 0;
  }
}
</style>
