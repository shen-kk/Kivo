<script setup lang="ts">
import { identity, avatar } from '../access'
import { computed } from 'vue'
const props = defineProps<{ account: string; name: string; disabled?: boolean }>()
const self = computed(() => identity.value?.account === props.account)
const tone = computed(
  () =>
    ['primary', 'good', 'purple', 'warn'][
      [...props.account].reduce((n, c) => n + c.charCodeAt(0), 0) % 4
    ],
)
</script>
<template>
  <div class="org-person">
    <i :style="{ '--avatar': 'var(--' + tone + ')' }"
      ><img v-if="self && avatar" :src="avatar" alt="" /><template v-else>{{
        Array.from(name)[0]?.toUpperCase()
      }}</template></i
    >
    <div>
      <strong>{{ name }}</strong><small v-if="self">我</small
      ><small v-if="disabled" class="off">已停用</small>
      <p v-if="name !== account">@{{ account }}</p>
    </div>
  </div>
</template>
