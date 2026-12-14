<script lang="ts">
  import { onMount } from 'svelte'
  import { session as s, mhz } from './session.svelte'
  import Icon from './Icon.svelte'
  let canvas: HTMLCanvasElement,
    full = $state(false),
    waterfall = $state(true),
    frozen = $state(false)
  let span = $state(2)
  let bandwidth = $derived(Math.min(span, s.rate / 1e6))
  // Keep a fixed frequency axis during fine tuning. Pan the zoomed viewport
  // only as far as necessary to keep the selected channel in view.
  let view = $derived(
    s.center + Math.sign(s.offsetHz) * Math.max(0, Math.abs(s.offsetHz) / 1000 - bandwidth * 400),
  )
  let hover = $state<number | null>(null)
  const xAt = (e: PointerEvent | MouseEvent) =>
    (e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth
  function pick(e: MouseEvent) {
    const step = s.settings.step[s.mode] === 8.333 ? 25 / 3 : s.settings.step[s.mode]
    s.tune(Math.round((view + (xAt(e) - 0.5) * bandwidth * 1000) / step) * step)
  }
  // Waterfall stops in 5 dB steps above the FFT noise floor, starting at +5 dB.
  const colors = [
    [0, 0, 0],
    [24, 66, 155],
    [19, 141, 238],
    [36, 214, 236],
    [75, 242, 175],
    [179, 250, 94],
    [255, 236, 91],
    [255, 252, 211],
  ]
  const palette = Array.from({ length: 256 }, (_, i) => {
    const k = (i / 255) * (colors.length - 1),
      a = Math.min(colors.length - 2, Math.floor(k))
    return colors[a].map((x, j) => Math.round(x + (colors[a + 1][j] - x) * (k - a)))
  })
  onMount(() => {
    let ctx = canvas.getContext('2d')!,
      timer = 0,
      prev = '',
      prevMarker = '',
      last: typeof s.spectrum = null
    const wf = document.createElement('canvas'),
      wc = wf.getContext('2d')!
    let profile = new Float32Array(),
      sweep = new Float32Array()
    const peaks = [
      [0.065, 0.021, 0.16],
      [0.14, 0.006, 0.29],
      [0.202, 0.033, 0.5],
      [0.265, 0.004, 0.27],
      [0.37, 0.016, 0.15],
      [0.412, 0.007, 0.24],
      [0.5, 0.039, 0.82],
      [0.62, 0.005, 0.22],
      [0.69, 0.017, 0.27],
      [0.753, 0.004, 0.16],
      [0.822, 0.027, 0.6],
      [0.92, 0.009, 0.29],
      [0.96, 0.003, 0.14],
    ]
    // Decorative preview only. Live rows always come from the WASM FFT.
    function preview(x: number) {
      const p = 0.5 + ((x - 0.5) * bandwidth) / 2 + (view - s.center) / 2000
      let level = 0.09 + 0.012 * Math.cos(p * 39) + 0.016 * Math.cos(p * 80)
      for (const [c, w, a] of peaks) {
        let d = (p - c) / w
        level +=
          a *
          (0.74 * Math.exp(-Math.pow(d, 4) * 0.65) + 0.26 * Math.exp(-d * d * 0.24)) *
          (0.93 + 0.05 * Math.cos(d * 9) + 0.05 * Math.cos(d * 19))
      }
      return level
    }
    function binAt(x: number) {
      const hz = (view - s.center) * 1000 + (x - 0.5) * bandwidth * 1e6
      return Math.floor(1024 + (2048 * hz) / s.rate)
    }
    function row(y: number) {
      const line = wc.createImageData(wf.width, 1),
        pixels = line.data
      let start = binAt(0)
      for (let i = 0; i < wf.width; i++) {
        let db = 0
        if (s.demo) {
          const b = profile[Math.floor((i / wf.width) * profile.length)]
          db = (b - 0.12) * (48 + 12 * Math.random()) + 3 * (Math.random() - 0.5)
        } else if (last) {
          // Keep narrow carriers even when several FFT bins share a phone pixel.
          const end = binAt((i + 1) / wf.width)
          for (let j = start; j < Math.max(start + 1, end); j++)
            db = Math.max(db, last.bins[j] - last.floor)
          start = end
        }
        const color = palette[Math.max(0, Math.min(255, Math.floor(((db - 5) * 255) / 35)))]
        pixels.set(color, i * 4)
        pixels[i * 4 + 3] = 255
      }
      wc.putImageData(line, 0, y)
    }
    function draw() {
      if (document.hidden) return
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = Math.min(2, devicePixelRatio)
      if (!w || !h) return
      const graph = waterfall ? Math.round(h * 0.56) : h - 24,
        top = graph + 24
      const key = [w, h, waterfall, bandwidth, s.demo, s.mode, view].join()
      const reset = key !== prev
      const marker = [s.dial, s.settings.wideAM].join()
      const fresh = reset || (!frozen && (s.demo || s.spectrum !== last))
      if (!fresh && marker === prevMarker) return
      prev = key
      prevMarker = marker
      if (fresh) last = s.spectrum
      if (reset) {
        canvas.width = w * dpr
        canvas.height = h * dpr
        ctx.scale(dpr, dpr)
        wf.width = Math.min(1400, w * 2)
        wf.height = Math.max(1, Math.round(h - top))
        profile = new Float32Array(Math.max(w, 820))
        sweep = new Float32Array(profile.length)
        if (s.demo) for (let i = 0; i < profile.length; i++) profile[i] = preview(i / profile.length)
        if (waterfall) {
          wc.fillStyle = '#000'
          wc.fillRect(0, 0, wf.width, wf.height)
          if (s.demo) for (let y = 0; y < wf.height; y++) row(y)
        }
      }
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#101419'
      ctx.fillRect(0, 0, w, h)
      const path = new Path2D()
      for (let i = 0; i < profile.length; i++) {
        if (!s.demo) {
          const bin = binAt(i / profile.length)
          profile[i] = last ? Math.max(0, Math.min(1, (last.bins[bin] + 100) / 80)) : 0
        }
        const noise = s.demo
          ? (Math.random() - 0.5) * 0.14 + (Math.random() - 0.5) * (0.09 + profile[i] * 0.21)
          : 0
        const v = profile[i] + noise
        if (fresh) sweep[i] = s.demo ? v : Math.max(v, sweep[i] * 0.94)
        path.lineTo((i * w) / (profile.length - 1), graph * (1 - Math.min(0.99, Math.max(0, sweep[i]))))
      }
      const area = new Path2D(path)
      area.lineTo(w, graph)
      area.lineTo(0, graph)
      area.closePath()
      const grad = ctx.createLinearGradient(0, 0, 0, graph)
      grad.addColorStop(0, '#b6fb5766')
      grad.addColorStop(1, '#9aea5310')
      ctx.fillStyle = grad
      ctx.fill(area)
      ctx.font = '11px ui-monospace, Menlo, monospace'
      ctx.strokeStyle = '#b1bfcd25'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 4])
      for (let i = 0; i < 4; i++) {
        const y = Math.round((graph * i) / 4) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
        ctx.fillStyle = '#8a959f'
        ctx.textAlign = 'left'
        ctx.fillText(String(-20 - i * 20), 10, y + 13)
      }
      const divisions = w < 540 ? 4 : 8
      for (let i = 0; i <= divisions; i++) {
        const x = Math.round((w * i) / divisions) + 0.5
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, graph)
        ctx.stroke()
        const label = view / 1000 + (i / divisions - 0.5) * bandwidth
        ctx.fillStyle = Math.abs(label * 1000 - s.dial) < 0.001 ? '#bcfa58' : '#9da6b0'
        ctx.textAlign = i === 0 ? 'left' : i === divisions ? 'right' : 'center'
        ctx.fillText(
          label.toFixed(bandwidth < 1 || s.mode ? 3 : 2),
          Math.min(w - 9, Math.max(9, x)),
          graph + 16,
        )
      }
      ctx.setLineDash([])
      ctx.lineWidth = 1.1
      ctx.strokeStyle = '#bafa58'
      ctx.stroke(path)
      if (waterfall) {
        if (fresh) {
          wc.drawImage(wf, 0, 1)
          row(0)
        }
        ctx.drawImage(wf, 0, top, w, h - top)
      }
      const center = Math.floor(w * (0.5 + (s.dial - view) / (bandwidth * 1000)))
      ctx.fillStyle = s.mode ? '#bafa5828' : '#bafa5810'
      const pass = ((s.mode ? (s.settings.wideAM ? 0.01 : 0.008) : 0.18) * w) / bandwidth
      ctx.fillRect(center - pass / 2, 0, pass, graph)
      ctx.fillStyle = '#bcfa58'
      ctx.fillRect(center, 0, 1, graph)
      ctx.beginPath()
      ctx.moveTo(center - 5, 0)
      ctx.lineTo(center + 5, 0)
      ctx.lineTo(center, 7)
      ctx.fill()
      if (waterfall) {
        ctx.fillStyle = '#cfef8c99'
        ctx.fillRect(center, top, 1, h - top)
      }
    }
    draw()
    timer = window.setInterval(draw, 90)
    return () => clearInterval(timer)
  })
</script>
<svelte:window onkeydown={e=>{if(e.key==='Escape')full=false}}/>
<section class="spectrum card" class:full>
  <div class="title">
    <h2><Icon name="activity"/>{s.t('实时频谱','Spectrum')}</h2>
    <div class="tools">
      <label class="mini">{bandwidth} MHz<Icon name="chevron-down" size={14}/>
        <select aria-label={s.t('频谱宽度','Span')} bind:value={span}>{#each [2,1,.5,.2] as n}<option value={n}>{n} MHz</option>{/each}</select>
      </label>
      <button class:lit={waterfall} title={s.t('瀑布图','Waterfall')} aria-pressed={waterfall} onclick={()=>waterfall=!waterfall}><Icon name="layers" size={18}/></button>
      <button class:lit={frozen} title={s.t('冻结频谱','Freeze')} onclick={()=>frozen=!frozen}><Icon name={frozen?'play':'pause'} size={17}/></button>
      <button title={s.t('全屏','Expand')} onclick={()=>full=!full}><Icon name={full?'minimize':'maximize'} size={18}/></button>
    </div>
  </div>
  <div class="plot">
    <canvas bind:this={canvas} aria-label={s.t('频谱调谐','Tune spectrum')} role="button" tabindex="0" onkeydown={e=>{if(e.key==='ArrowRight')s.step(1);if(e.key==='ArrowLeft')s.step(-1)}} onclick={pick} onpointermove={e=>hover=xAt(e)} onpointerleave={()=>hover=null}></canvas>
    {#if hover!==null}<div class="cursor" style:left={hover*100+'%'}><span style:transform={hover>.75?'translateX(-100%)':''}>{mhz(view+(hover-.5)*bandwidth*1000)}</span></div>{/if}
  </div>
</section>
