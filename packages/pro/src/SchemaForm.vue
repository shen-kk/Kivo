<script setup lang="ts">
import { nextTick, reactive, useId, computed, watch } from 'vue'
import { Input, Select } from '@kit/ui'
import { matchDictionaryOption, type Field } from './index'
import { useDictionaries } from './useDictionaries'
export type FormField = Field & {
  visibleWhen?: { key: string; equals: string }
  optional?: boolean
}
const props = defineProps<{
  fields: FormField[]
  disabled?: boolean
  original?: Record<string, string>
}>()
const { choices, find, failed, loading, reload } = useDictionaries(() => props.fields)
const model = defineModel<Record<string, string>>({ required: true })
const emit = defineEmits<{ submit: [] }>()
const errors = reactive<Record<string, string>>({})
const visible = computed(() =>
  props.fields.filter(
    (f) => !f.visibleWhen || model.value[f.visibleWhen.key] === f.visibleWhen.equals,
  ),
)
watch(visible, (fields) => {
  for (const key of Object.keys(errors)) if (!fields.some((f) => f.key === key)) delete errors[key]
})
function values() {
  return Object.fromEntries(visible.value.map((f) => [f.key, model.value[f.key] ?? '']))
}
const prefix = useId()
const id = (f: Field) => prefix + '-' + f.key
function message(f: FormField, raw: string) {
  const value = raw.trim()
  if (!value && f.optional) return ''
  if (!value) return (f.options || f.dictionary ? '请选择' : '请输入') + f.label
  if (f.dictionary && props.original?.[f.key] !== value && !find(f, value)?.enabled)
    return '请重新选择' + f.label
  if (f.options && !f.options.includes(value)) return '请重新选择' + f.label
  if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return '请输入有效的邮箱地址'
  if (f.type === 'money' && !/^\d+(\.\d{1,2})?$/.test(value)) return '请输入非负金额，最多两位小数'
  return ''
}
function check(f: Field, value = model.value[f.key] ?? '') {
  errors[f.key] = message(f, value)
}
function update(f: Field, value: string) {
  model.value[f.key] = value
  if (errors[f.key]) check(f, value)
}
function validate() {
  for (const field of visible.value) check(field)
  const first = visible.value.find((f) => errors[f.key])
  if (!first) return true
  nextTick(() => {
    const control = document.getElementById(id(first))
    control?.focus({ preventScroll: true })
    control?.closest('.kit-field')?.scrollIntoView({ block: 'nearest' })
  })
  return false
}
function submit() {
  if (!props.disabled && validate()) emit('submit')
}
defineExpose({ validate, values })
</script>
<template>
  <form class="edit-fields" novalidate @submit.prevent="submit">
    <div v-if="failed.length" role="alert" class="kit-error">
      字典 {{ failed.join('、') }} 加载失败 <button type="button" @click="reload">重试</button>
    </div>
    <div v-for="f in visible" :key="f.key" class="kit-field">
      <label :for="id(f)"><span v-if="!f.optional" aria-hidden="true">*</span>{{ f.label }}</label>
      <div>
        <Select
          v-if="f.options || f.dictionary"
          :id="id(f)"
          :value="model[f.key] || undefined"
          :disabled="disabled || (!!f.dictionary && (loading || failed.includes(f.dictionary)))"
          :loading="!!f.dictionary && loading"
          :show-search="!!f.dictionary"
          :allow-clear="!!f.dictionary && !!f.optional"
          :filter-option="f.dictionary ? matchDictionaryOption : undefined"
          :status="errors[f.key] ? 'error' : undefined"
          :aria-invalid="!!errors[f.key]"
          :aria-required="!f.optional"
          :aria-describedby="id(f) + '-error'"
          :placeholder="'请选择' + f.label"
          :options="choices(f, model[f.key])"
          @update:value="update(f, String($event ?? ''))"
          @blur="check(f)"
        />
        <Input
          v-else
          :id="id(f)"
          :value="model[f.key]"
          :maxlength="64"
          :disabled="disabled"
          :status="errors[f.key] ? 'error' : undefined"
          :aria-invalid="!!errors[f.key]"
          :aria-required="!f.optional"
          :aria-describedby="id(f) + '-error'"
          :placeholder="'请输入' + f.label"
          :inputmode="f.type === 'money' ? 'decimal' : f.type === 'email' ? 'email' : 'text'"
          @update:value="update(f, String($event ?? ''))"
          @blur="check(f)"
          @press-enter.prevent="submit"
        />
        <div class="field-error" :id="id(f) + '-error'" aria-live="polite">{{ errors[f.key] }}</div>
      </div>
    </div>
  </form>
</template>
<style scoped>
.edit-fields {
  container-type: inline-size;
}
.kit-field {
  display: grid;
  grid-template-columns: 6em minmax(0, 1fr);
  gap: 14px;
}
.kit-field label {
  text-align: right;
  font-weight: 500;
  line-height: 34px;
  overflow-wrap: anywhere;
  color: var(--ink);
}
.kit-field label span {
  color: var(--bad);
  margin-right: 4px;
}
.kit-field .ant-select {
  width: 100%;
}
.field-error {
  min-height: 26px;
  line-height: 19px;
  padding-top: 2px;
  font-size: 0.88em;
  color: var(--bad);
}
.kit-field:last-child .field-error:empty {
  min-height: 0;
  padding-top: 0;
}
@container (max-width:370px) {
  .kit-field {
    grid-template-columns: minmax(0, 1fr);
    gap: 5px;
  }
  .kit-field label {
    text-align: left;
    line-height: 1.4;
  }
}
</style>
