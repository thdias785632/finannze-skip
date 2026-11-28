import { useEffect, type RefObject } from 'react'

/**
 * Campo de pontinhos roxos no fundo da landing (inspirado em futurist-iq.com).
 *
 * - Pontos flutuam continuamente em movimento orgânico (seno com fase própria).
 * - Ao rolar, recebem um impulso proporcional à velocidade do scroll: se
 *   dispersam e uma mola os traz de volta ao repouso, reagrupando-se.
 * - Cada ponto tem uma "profundidade": acompanha o scroll (parallax), então
 *   o campo parece ancorado à página enquanto ela desliza.
 * - Pool FIXO de partículas em arrays tipados, criado uma vez: nenhuma
 *   alocação durante a animação. Um único requestAnimationFrame.
 * - Canvas fixo atrás do conteúdo (pointer-events: none em CSS): nunca
 *   captura toque, scroll ou clique.
 * - Quantidade menor no mobile e DPR limitado a 2 para manter 60fps.
 * - Não roda quando `ativo` é false (prefers-reduced-motion).
 */

const COR = '124, 58, 237'
const RAIO_MIN = 0.9
const RAIO_MAX = 2.2
const ENERGIA_MAX = 14

function quantidadePontos(): number {
  return window.innerWidth < 768 ? 64 : 130
}

export function useCampoParticulas(ref: RefObject<HTMLCanvasElement | null>, ativo: boolean) {
  useEffect(() => {
    const canvas = ref.current
    if (!ativo || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const n = quantidadePontos()
    // posição de repouso normalizada (0..1) — sobrevive a redimensionamento
    const hx = new Float32Array(n)
    const hy = new Float32Array(n)
    // deslocamento causado pelo scroll e sua velocidade
    const dx = new Float32Array(n)
    const dy = new Float32Array(n)
    const vx = new Float32Array(n)
    const vy = new Float32Array(n)
    // direção do impulso, profundidade (parallax), tamanho, opacidade, fase e velocidade da flutuação
    const angulo = new Float32Array(n)
    const profundidade = new Float32Array(n)
    const raio = new Float32Array(n)
    const alfa = new Float32Array(n)
    const fase = new Float32Array(n)
    const velocidade = new Float32Array(n)

    for (let i = 0; i < n; i++) {
      hx[i] = Math.random()
      hy[i] = Math.random()
      angulo[i] = Math.random() * Math.PI * 2
      profundidade[i] = 0.2 + Math.random() * 0.5
      raio[i] = RAIO_MIN + Math.random() * (RAIO_MAX - RAIO_MIN)
      alfa[i] = 0.25 + Math.random() * 0.35
      fase[i] = Math.random() * Math.PI * 2
      velocidade[i] = 0.0004 + Math.random() * 0.0008 // radianos por ms
    }

    let largura = window.innerWidth
    let altura = window.innerHeight
    const ajustarTamanho = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      largura = window.innerWidth
      altura = window.innerHeight
      canvas.width = Math.round(largura * dpr)
      canvas.height = Math.round(altura * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    ajustarTamanho()

    // energia do scroll: sobe com a rolagem e decai sozinha
    let ultimoScroll = window.scrollY
    let energia = 0
    let sinal = 0
    const aoRolar = () => {
      const y = window.scrollY
      const delta = y - ultimoScroll
      ultimoScroll = y
      if (delta === 0) return
      sinal = delta > 0 ? 1 : -1
      energia = Math.min(energia + Math.abs(delta) * 0.12, ENERGIA_MAX)
    }

    let rafId = 0
    let ultimo = performance.now()
    ctx.fillStyle = `rgb(${COR})`

    const tick = (agora: number) => {
      // passo normalizado para ~60fps (quadros lentos não aceleram a física)
      const passo = Math.min(agora - ultimo, 50) / 16.67
      ultimo = agora
      energia *= Math.pow(0.94, passo)
      const forca = energia * 0.35
      const atrito = Math.pow(0.9, passo)
      const scrollY = window.scrollY

      ctx.clearRect(0, 0, largura, altura)
      for (let i = 0; i < n; i++) {
        if (forca > 0.01) {
          vx[i] += Math.cos(angulo[i]) * forca * 0.6 * passo
          vy[i] += (Math.sin(angulo[i]) * forca * 0.6 + sinal * forca * 0.4) * passo
        }
        // mola de volta ao repouso: dispersa e depois reagrupa
        vx[i] = (vx[i] - dx[i] * 0.012 * passo) * atrito
        vy[i] = (vy[i] - dy[i] * 0.012 * passo) * atrito
        dx[i] += vx[i] * passo
        dy[i] += vy[i] * passo

        // flutuação contínua
        const t = agora * velocidade[i] + fase[i]
        const ondaX = Math.sin(t) * 14
        const ondaY = Math.cos(t * 0.8) * 14

        let x = hx[i] * largura + dx[i] + ondaX
        let y = hy[i] * altura - scrollY * profundidade[i] + dy[i] + ondaY
        x = ((x % largura) + largura) % largura
        y = ((y % altura) + altura) % altura

        ctx.globalAlpha = alfa[i]
        ctx.beginPath()
        ctx.arc(x, y, raio[i], 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1

      rafId = requestAnimationFrame(tick)
    }

    window.addEventListener('scroll', aoRolar, { passive: true })
    window.addEventListener('resize', ajustarTamanho)
    rafId = requestAnimationFrame(tick)

    return () => {
      window.removeEventListener('scroll', aoRolar)
      window.removeEventListener('resize', ajustarTamanho)
      cancelAnimationFrame(rafId)
      ctx.clearRect(0, 0, largura, altura)
    }
  }, [ref, ativo])
}
