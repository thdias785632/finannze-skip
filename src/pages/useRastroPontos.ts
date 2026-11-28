import { useEffect } from 'react'

/**
 * Rastro de pontos roxos que acompanham o toque/mouse na landing.
 *
 * - Pontos nascem na posição do ponteiro e se dissipam (transform/opacity só).
 * - Pool de NÓS FIXOS no DOM (máx. 28): nenhum elemento é criado ou removido
 *   durante o uso — reutilização round-robin, sem acúmulo de nós.
 * - Coordenadas em clientX/clientY (viewport), canvas em position:fixed —
 *   acompanha o dedo mesmo rolando.
 * - O canvas é pointer-events: none e fica atrás do conteúdo (z-index baixo),
 *   então nunca bloqueia scroll, links ou botões.
 * - Desligado por completo com prefers-reduced-motion: reduce.
 */

const MAX_PONTOS = 28
const VIDA_MS = 900

interface Ponto {
  el: HTMLSpanElement
  nasc: number
  x: number
  y: number
  dx: number
  dy: number
  tam: number
}

export function useRastroPontos(ativo: boolean) {
  useEffect(() => {
    if (!ativo) return

    const canvas = document.createElement('div')
    canvas.className = 'lp-rastro'
    canvas.setAttribute('aria-hidden', 'true')
    document.querySelector('.lp')?.appendChild(canvas)

    const nos: HTMLSpanElement[] = []
    for (let i = 0; i < MAX_PONTOS; i++) {
      const no = document.createElement('span')
      no.className = 'lp-rastro-ponto'
      canvas.appendChild(no)
      nos.push(no)
    }

    const pontos: Ponto[] = nos.map((el) => ({
      el,
      nasc: 0,
      x: 0,
      y: 0,
      dx: 0,
      dy: 0,
      tam: 10,
    }))
    let proximo = 0
    let ultimoX = 0
    let ultimoY = 0
    let rafId = 0

    const tick = (agora: number) => {
      let vivo = false
      for (const p of pontos) {
        if (!p.nasc) continue
        const t = (agora - p.nasc) / VIDA_MS
        if (t >= 1) {
          p.nasc = 0
          p.el.style.opacity = '0'
          continue
        }
        vivo = true
        const x = p.x + p.dx * t
        const y = p.y + p.dy * t
        const escala = 1 + t * 1.6
        p.el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${escala})`
        p.el.style.opacity = `${0.5 * (1 - t)}`
      }
      rafId = vivo ? requestAnimationFrame(tick) : 0
    }

    const soltar = (x: number, y: number, vx: number, vy: number) => {
      const p = pontos[proximo]
      proximo = (proximo + 1) % MAX_PONTOS
      const vel = Math.hypot(vx, vy) || 1
      p.nasc = performance.now()
      p.x = x
      p.y = y
      // deriva suave na direção do movimento
      p.dx = (vx / vel) * (12 + Math.random() * 26)
      p.dy = (vy / vel) * (12 + Math.random() * 26) + 8
      p.tam = 8 + Math.random() * 14
      p.el.style.width = `${p.tam}px`
      p.el.style.height = `${p.tam}px`
      if (!rafId) rafId = requestAnimationFrame(tick)
    }

    const aoMover = (e: PointerEvent) => {
      const dx = e.clientX - ultimoX
      const dy = e.clientY - ultimoY
      ultimoX = e.clientX
      ultimoY = e.clientY
      if (Math.hypot(dx, dy) < 4) return // ignora micro-movimento
      soltar(e.clientX, e.clientY, dx, dy)
    }

    // touchmove passa por aqui também (pointer events cobrem touch + mouse)
    window.addEventListener('pointermove', aoMover, { passive: true })

    return () => {
      window.removeEventListener('pointermove', aoMover)
      if (rafId) cancelAnimationFrame(rafId)
      canvas.remove()
    }
  }, [ativo])
}
