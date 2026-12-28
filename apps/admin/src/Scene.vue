<script setup lang="ts">
import { MascotScene, type MascotPose } from '@kit/ui'
import idle from './elephant-hd-0.webp'
import hide from './elephant-hd-1.webp'
import peek from './elephant-hd-2.webp'
import pet from './elephant-hd-3.webp'

defineProps<{ compact?: boolean; pose?: MascotPose }>()
const sheets = [idle, hide, peek, pet]
const loadRenderer = () => import('./scene')
</script>
<template>
  <MascotScene :compact="compact" :pose="pose" :sheets="sheets" :load-renderer="loadRenderer" />
</template>
