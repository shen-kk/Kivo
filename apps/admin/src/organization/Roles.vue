<script setup lang="ts">
import { ShieldCheck, UserRound, Eye } from '@lucide/vue'
import { profiles } from '../access'
const choice = defineModel<string>({ required: true })
const icons = [ShieldCheck, UserRound, Eye]
</script>
<template>
  <section class="org-panel org-roles">
    <h3>系统角色</h3>
    <button
      v-for="(p, i) in profiles"
      :key="p.id"
      :aria-pressed="choice === p.id"
      @click="choice = p.id"
    >
      <component :is="icons[i]" />{{ p.role }}
    </button>
    <p>选择演示角色，设置可以使用的页面和操作。</p>
  </section>
</template>
