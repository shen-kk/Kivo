<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue'
import { CalendarDays } from '@lucide/vue'
import MascotScene from './MascotScene.vue'
const props = defineProps<{ name: string; english?: boolean; mascot?: boolean }>()
const clock = ref(new Date())
const timer = setInterval(() => (clock.value = new Date()), 30000)
const date = computed(() =>
  new Intl.DateTimeFormat(props.english ? 'en' : 'zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(clock.value),
)
const greeting = computed(() => {
  const hour = clock.value.getHours()
  return hour < 5
    ? '夜深了'
    : hour < 11
      ? '早上好'
      : hour < 14
        ? '中午好'
        : hour < 18
          ? '下午好'
          : '晚上好'
})

onUnmounted(() => clearInterval(timer))
</script>
<template>
  <section class="welcome">
    <div class="scenery" aria-hidden="true"></div>
    <div v-if="mascot" class="art">
      <slot name="art"><MascotScene compact /></slot>
    </div>
    <div class="intro">
      <p><CalendarDays :size="15" />{{ date }}</p>
      <h1>{{ english ? 'Welcome, ' : greeting + '，' }}{{ name }}</h1>
      <slot />
    </div>
  </section>
</template>
<style scoped>
.welcome {
  --sky: color-mix(in srgb, var(--primary) 8%, var(--surface));
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: var(--sky);
  border-radius: calc(var(--radius) + 5px);
  padding: clamp(16px, 2.6cqw, 30px) clamp(20px, 3.5cqw, 48px);
  display: flex;
  align-items: center;
  min-height: clamp(168px, 22cqw, 202px);
  flex: none;
}
.scenery {
  position: absolute;
  inset: 0 0 0 auto;
  width: min(74%, 950px);
  background: url('./lake.svg') right 58% / cover no-repeat;
  mask-image: linear-gradient(to right, transparent, black 54%);
  z-index: -1;
}
:root[data-mode='dark'] .scenery {
  filter: brightness(0.54) saturate(1.4);
}

.art {
  position: absolute;
  height: 80%;
  width: 26%;
  right: 5%;
  bottom: 9%;
  filter: drop-shadow(0 10px 10px #203f7c25);
}
.intro {
  width: 64%;
  min-width: 0;
}
.intro p {
  display: flex;
  align-items: center;
  gap: 8px;
}
.intro p {
  font-size: 0.93em;
  color: var(--muted);
}
h1 {
  margin: 8px 0 0;
  font-size: clamp(1.55em, 3.3cqw, 2.05em);
  font-weight: 700;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

@container (max-width: 560px) {
  .welcome {
    min-height: 150px;
    padding: 18px;
  }
  .intro {
    width: 69%;
  }
  h1 {
    font-size: 19px;
  }
  .art {
    right: 2%;
    width: 29%;
  }
}
@media (max-height: 560px) {
  .welcome {
    padding-block: 14px;
    min-height: 116px;
  }
  .intro p {
    display: none;
  }
  h1 {
    margin-top: 0;
  }
}
</style>
