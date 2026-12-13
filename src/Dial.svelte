<script lang="ts">
  import { session as s, mhz } from './session.svelte'
  import Icon from './Icon.svelte'
  let {
    edit,
    favorite,
    saved,
    scan,
    seek,
  }: {
    edit: () => void
    favorite: () => void
    saved: boolean
    scan: () => void
    seek: (dir: number) => void
  } = $props()
  let origin = 0,
    start = 0,
    drag = false,
    timer = 0,
    repeat = 0
  let width = $state(600),
    step = $derived(s.settings.step[s.mode]),
    unit = $derived(s.mode === 0 ? 50 : step)
  let gap = $derived(width < 520 ? 13 : Math.max(12, width / 61))
  let shown = $derived(s.dial)
  let major = $derived(unit * 10)
  let anchor = $derived(Math.floor(shown / major) * major)
  function down(e: PointerEvent) {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    origin = e.clientX
    start = s.freq
    drag = true
  }
  function move(e: PointerEvent) {
    if (!drag) return
    const f = start + Math.round(((origin - e.clientX) * unit) / gap / step) * step
    if (f !== s.freq) s.tune(f)
  }
  function hold(e: PointerEvent, dir: number) {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    s.step(dir)
    timer = window.setTimeout(() => (repeat = window.setInterval(() => s.step(dir), 95)), 400)
  }
  function release() {
    clearTimeout(timer)
    clearInterval(repeat)
  }
</script>
<section class="card dial">
  <div class="dial-head">
    <div class="switch">{#each ['FM','AM'] as m,i}<button class:active={s.mode===i} onclick={()=>s.setMode(i)}>{m}</button>{/each}</div>
    <div class="tools">
      <div class="meter" title="SNR {s.snr.toFixed(1)} dB">
        <div>{#each Array(12) as _,i}<i class:on={i<Math.max(0,Math.ceil((s.level+90)/5.5))}></i>{/each}</div>
        {s.level<=-120?'—':Math.round(s.level)} <small>dBFS</small>
      </div>
      <span class="divider"></span>
      <button class:lit={saved} onclick={favorite} title={s.t('收藏频率','Save frequency')}><Icon name="star" fill={saved} size={23}/></button>
    </div>
  </div>
  <div class="readout">
    {#each [-1,1] as d}
      {#if d===1}
        <button class="number" onclick={edit} title={s.t('输入频率','Enter frequency')}>
          <strong class:long={shown>=100000} class:verylong={shown>=1000000}>{mhz(shown)}</strong>
          <span>MHz</span>
        </button>
      {/if}
      <button class="nudge" title={d===1?s.t('升频','Tune up'):s.t('降频','Tune down')} onpointerdown={e=>hold(e,d)} onlostpointercapture={release} onpointerup={release} onclick={e=>{if(!e.detail)s.step(d)}}><Icon name={d===1?'plus':'minus'} size={25}/></button>
    {/each}
  </div>
  <div class="ruler" role="slider" aria-label={s.t('调频','Frequency')} aria-valuenow={shown} aria-valuemin={s.mode?1000:87500} aria-valuemax={s.mode?1700000:108000} tabindex="0" bind:clientWidth={width}
    onpointerdown={down} onpointermove={move} onlostpointercapture={()=>drag=false}
    onwheel={e=>{e.preventDefault();s.step(e.deltaY>0?-1:1)}}
    onkeydown={e=>{if(e.key==='ArrowLeft')s.step(-1);if(e.key==='ArrowRight')s.step(1)}}>
    {#each Array(101) as _,i}
      {@const f=anchor+(i-50)*unit}
      <i class:big={i%10===0} class:med={i%5===0} style:left={'calc(50% + '+((f-shown)/unit*gap)+'px)'}>
        {#if i%10===0}<span>{(f/1000).toFixed(s.mode?3:1)}</span>{/if}
      </i>
    {/each}
    <div class="needle"></div>
  </div>
  <div class="transport">
    <label class="step mini">
      <span>{s.t('步进','Step')}</span>{step} kHz<Icon name="chevron-down" size={15}/>
      <select aria-label={s.t('调频步进','Step')} bind:value={s.settings.step[s.mode]}>
        {#each s.mode?[1,5,8.333,10,12.5,25,50,100]:[10,50,100,200,500] as n}<option value={n}>{n} kHz</option>{/each}
      </select>
    </label>
    <div class="player">
      <button title={s.t('上一频道','Previous station')} onclick={()=>seek(-1)}><Icon name="skip-back" fill size={21}/></button>
      <button class="play" disabled={s.busy} title={s.playing?s.t('暂停','Pause'):s.t('播放','Play')} onclick={()=>s.playing?s.pause():s.start()}><Icon name={s.playing?'pause':'play'} fill size={26}/></button>
      <button title={s.t('下一频道','Next station')} onclick={()=>seek(1)}><Icon name="skip-forward" fill size={21}/></button>
    </div>
    <button class="scan" onclick={scan}><Icon name="scan-search" size={19}/>{s.scan?s.t('扫描中','Scanning'):s.t('搜台','Scan')}</button>
  </div>
</section>
