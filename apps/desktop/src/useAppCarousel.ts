import { ref, watch, type Ref } from 'vue'

// Touch and trackpad scrolling use native scroll snapping. Only mouse dragging needs emulation.
export function useAppCarousel(pages: Ref<number>) {
  const track = ref<HTMLElement>()
  const page = ref(0)
  const clamp = (index: number) => Math.max(0, Math.min(index, pages.value - 1))
  function goTo(index: number, instant = false) {
    const el = track.value
    const target = clamp(index)
    if (instant) page.value = target
    if (!el) return
    if (!instant && el.contains(document.activeElement)) el.focus({ preventScroll: true })
    el.scrollTo({ left: target * el.clientWidth, behavior: instant ? 'instant' : 'auto' })
  }
  function syncPage() {
    const el = track.value
    if (el?.clientWidth) page.value = clamp(Math.round(el.scrollLeft / el.clientWidth))
  }
  watch(pages, () => goTo(page.value, true), { flush: 'post' })
  watch(track, () => (page.value = 0))

  let drag: { id: number; x: number; start: number; index: number } | undefined
  function startDrag(e: PointerEvent) {
    const el = track.value
    if (!el || e.pointerType !== 'mouse' || e.button !== 0 || pages.value < 2) return
    drag = { id: e.pointerId, x: e.clientX, start: el.scrollLeft, index: page.value }
  }
  function moveDrag(e: PointerEvent) {
    const el = track.value
    if (!el || !drag || drag.id !== e.pointerId || !(e.buttons & 1)) return
    const delta = drag.x - e.clientX
    if (!el.hasPointerCapture(e.pointerId)) {
      if (Math.abs(delta) < 6) return
      el.setPointerCapture(e.pointerId)
      el.classList.add('dragging')
    }
    el.scrollLeft = drag.start + delta
  }
  function endDrag(e: PointerEvent) {
    const el = track.value
    if (!el || !drag || drag.id !== e.pointerId) return
    const { index, x } = drag
    drag = undefined
    if (!el.classList.contains('dragging')) return
    const delta = x - e.clientX
    const step =
      e.type === 'pointerup' && Math.abs(delta) >= Math.min(64, el.clientWidth * 0.12)
        ? Math.sign(delta)
        : 0
    el.classList.remove('dragging')
    goTo(index + step)
  }
  return { track, page, goTo, syncPage, startDrag, moveDrag, endDrag }
}
