<script lang="ts">
  import { flushSync } from 'svelte'
  import Icon from './Icon.svelte'
  import Dial from './Dial.svelte'
  import Spectrum from './Spectrum.svelte'
  import { session as s, store, read, clock, mhz, modes, type Station, type Entry } from './session.svelte'
  const t = s.t
  const seed = ['音乐之声', '新闻广播', '城市之声', '交通广播', '经典音乐', '都市生活']
  const english = ['Music Radio', 'News Radio', 'City FM', 'Traffic Radio', 'Classical', 'Urban Life']
  const initial = [89900, 93400, 98100, 101700, 103700, 107700].map((freq, i) => ({
    freq,
    name: seed[i],
    folder: '常用电台',
    mode: 0,
  }))
  const folderList = read('folders', ['常用电台', '航空频率'])
  let folders = $state<string[]>(folderList)
  let stations = $state<Station[]>(read('stations', initial))
  let folder = $state(read('folder', folderList[0]))
  let items = $derived(stations.filter((x) => x.folder === folder))
  let saved = $derived(stations.findIndex((x) => x.freq === s.freq && x.mode === s.mode))
  let panel = $state(''),
    hist = $state(false),
    filter = $state(-1),
    draft = $state<Station>({ ...initial[0] }),
    index = $state(-1)
  let input = $state(''),
    name = $state(''),
    lastVolume = 65,
    dialog: HTMLDialogElement
  let from = $state(''),
    search = $state('')
  let visible = $derived(
    s.history.filter(
      (e) =>
        (filter === -1 || e.mode === filter) &&
        [e.id, e.name, e.raw].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
    ),
  )
  let titles = $derived({
    device: t('接收设备', 'Receiver'),
    settings: t('接收设置', 'Settings'),
    freq: t('输入频率', 'Frequency'),
    station: index < 0 ? t('收藏频率', 'Save station') : t('编辑收藏', 'Edit station'),
    folder: t('管理文件夹', 'Folders'),
    scan: s.mode ? t('持续监听', 'Monitor band') : t('搜索电台', 'Scan stations'),
    detail: t('信号详情', 'Signal details'),
    clear: t('清空历史记录？', 'Clear all history?'),
  })
  type Panel = keyof typeof titles
  let selected = $state<Entry>()
  function label(x: string) {
    return x === '常用电台'
      ? t(x, 'Presets')
      : x === '航空频率'
        ? t(x, 'Airband')
        : s.en && seed.includes(x)
          ? english[seed.indexOf(x)]
          : x
  }
  $effect(() => {
    store('folders', folders)
    store('stations', stations)
    store('folder', folder)
  })
  $effect(() => {
    document.documentElement.lang = s.en ? 'en' : 'zh-CN'
  })
  $effect(() => {
    store('settings', s.settings)
    store('frequencies', s.frequencies)
  })
  function show(p: Panel) {
    panel = p
    flushSync()
    if (!dialog.open) dialog.showModal()
    if (p === 'freq' || p === 'folder' || p === 'station') {
      const field = dialog.querySelector('input')
      field?.focus()
      field?.select()
    }
  }
  function close() {
    if (dialog.open) dialog.close()
    panel = ''
  }
  function switchTab(n: number) {
    hist = n === 3
    if (!hist) {
      s.setMode(n === 0 ? (s.mode < 2 ? s.mode : 0) : n + 1)
      if (s.demo && n > 0) s.pause()
    }
  }
  function edit(i: number, freq = s.freq) {
    index = i
    draft = i < 0 ? { freq, mode: s.mode, name: '', folder } : { ...stations[i] }
    show('station')
  }
  function save() {
    draft.name = draft.name.trim() || modes[draft.mode] + ' ' + mhz(draft.freq)
    if (index < 0) stations.push({ ...draft })
    else stations[index] = { ...draft }
    folder = draft.folder
    close()
  }
  function newFolder() {
    name = name.trim()
    if (!name || folders.includes(name)) return
    folders.push(name)
    if (from === 'station') {
      draft.folder = name
      show('station')
    } else {
      folder = name
      close()
    }
    name = ''
  }
  function tune(x: { mode: number; freq: number }) {
    hist = false
    s.setMode(x.mode)
    s.tune(x.freq)
    close()
  }
  function seek(d: number) {
    const fs = s.hits.length
      ? s.hits.map((x) => x.freq)
      : stations.filter((x) => x.mode === s.mode && x.folder === folder).map((x) => x.freq)
    if (!fs.length) {
      scan()
      return
    }
    fs.sort((a, b) => (a - b) * d)
    s.tune(fs.find((f) => (f - s.freq) * d > 0) ?? fs[0])
  }
  function scan() {
    input = mhz(s.freq)
    show('scan')
    if (s.mode === 0 && !s.scan && !s.hits.length) s.startScan()
  }
  function toggleMute() {
    if (s.settings.volume) {
      lastVolume = s.settings.volume
      s.settings.volume = 0
    } else s.settings.volume = lastVolume
  }
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(visible, null, 2)], { type: 'application/json' }),
    )
    a.download = 'waveband-' + Date.now() + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const nav = ['radio', 'ship', 'plane', 'history']
  let labels = $derived([t('收音机', 'Radio'), 'AIS', 'ADS-B', t('历史记录', 'History')])
  let audioLabels = $derived([t('音量', 'Volume'), t('静噪', 'Squelch'), t('降噪', 'Noise reduction')])
  let audioIcons = $derived([s.settings.volume ? 'volume-2' : 'volume-x', 'audio-lines', 'waves'])
  let lower = $derived(s.mode ? (s.device === 'HackRF One' ? 1 : 24) : 87.5),
    upper = $derived(s.mode ? 1700 : 108)
  let valid = $derived(Number(input) >= lower && Number(input) <= upper)
</script>

<header>
  <div class="bar shell">
    <button class="brand" onclick={()=>switchTab(0)}><img src="./logo.svg" alt=""/>sdr.cool</button>
    <nav>
      {#each labels as text,i}
        <button class:active={hist?i===3:i===0?s.mode<2:s.mode===i+1} onclick={()=>switchTab(i)}><Icon name={nav[i]} size={19}/>{text}</button>
      {/each}
    </nav>
    <div class="utilities">
      <button class="device" title={t('连接设备','Connect device')} onclick={()=>show('device')} disabled={s.busy}><Icon name="usb" size={16}/><span class="dot" class:connected={!s.demo}></span>{s.busy?t('连接中','Connecting'):s.demo?t('演示模式','Demo'):s.device}<Icon name="chevron-down" size={15}/></button>
      <span class="divider"></span>
      <button title={t('切换为英文','简体中文')} onclick={()=>s.en=!s.en}><Icon name="languages" size={21}/></button>
      <button title={t('设置','Settings')} onclick={()=>show('settings')}><Icon name="settings" size={21}/></button>
    </div>
  </div>
</header>
<main class="shell">
{#if hist}
  <section class="card history">
    <div class="title"><h2><Icon name="history"/>{labels[3]}<small>{visible.length}</small></h2>
      <div class="tools">
        <button disabled={!visible.length} title={t('导出 JSON','Export JSON')} onclick={download}><Icon name="download"/></button>
        <button disabled={!s.history.length} title={t('清空历史','Clear history')} onclick={()=>show('clear')}><Icon name="trash-2"/></button>
      </div>
    </div>
    <div class="filters">
      <select bind:value={filter}><option value={-1}>{t('全部','All')}</option>{#each modes as m,i}<option value={i}>{m}</option>{/each}</select>
      <input type="search" bind:value={search} placeholder={t('搜索频率、呼号或标识','Search frequency, callsign or ID')}/>
    </div>
    {#each visible as e}
      <button class="logrow" onclick={()=>{selected=e;show('detail')}}>
        <span class="tag">{modes[e.mode]}</span>
        <b>{e.name||e.id}</b>
        <span>{e.mode<2?Math.round(e.level??0)+' dBFS':(e.course!=null?Math.round(e.course)+'°':'')}</span>
        <time>{new Date(e.time).toLocaleDateString()} {clock(e.time)}</time>
        <Icon name="chevron-right" size={16}/>
      </button>
    {:else}
      <div class="empty"><Icon name="history" size={38}/>{s.history.length?t('没有匹配的信号','No matches'):t('接收设备的信号记录将显示在这里','Received signals will appear here')}</div>
    {/each}
  </section>
{:else if s.mode>1}
  {#await import('./Tracker.svelte')}
    <div class="empty">{t('载入地图…','Loading map…')}</div>
  {:then module}
    <module.default connect={()=>show('device')} />
  {:catch}
    <div class="empty">{t('首次载入地图需要网络','Connect once to load the map')}</div>
  {/await}
{:else}
  <div class="dashboard">
    <Dial edit={()=>{input=mhz(s.freq);show('freq')}} favorite={()=>edit(saved)} saved={saved>=0} {scan} {seek}/>
    <section class="card audio">
      <div class="title">
        <h2><Icon name="sliders-horizontal"/>{t('音频控制','Audio')}</h2>
        {#if s.mode===1}
          <button class="am-window" aria-pressed={s.settings.wideAM}
            title={t('同时收听上下 5 kHz 内的 AM 语音','Monitor AM voices within ±5 kHz')}
            onclick={()=>s.settings.wideAM=!s.settings.wideAM}>±5 kHz</button>
        {/if}
        <button title={t('重置','Reset')} onclick={()=>s.resetAudio()}><Icon name="rotate-ccw" size={18}/></button>
      </div>
      {#each audioLabels as text,i}
        {@const value=i===0?s.settings.volume:i===1?s.settings.squelch[s.mode]:s.settings.noise[s.mode]}
        {@const max=i===1?40:100}
        <div class="slider">
          <div class="row"><span>{#if i===0}<button title={t('静音','Mute')} onclick={toggleMute}><Icon name={audioIcons[i]} size={18}/></button>{:else}<Icon name={audioIcons[i]} size={18}/>{/if}{text}</span>
            <output>{value}{i===1?' dB':'%'}</output></div>
          <input type="range" aria-label={text} min="0" {max} {value} style:--value={value/max*100+'%'}
            oninput={e=>{const v=+e.currentTarget.value;if(i===0)s.settings.volume=v;else if(i===1)s.settings.squelch[s.mode]=v;else s.settings.noise[s.mode]=v}}/>
        </div>
      {/each}
      <button class="row voice" role="switch" aria-checked={s.settings.voice[s.mode]} onclick={()=>s.settings.voice[s.mode]=!s.settings.voice[s.mode]}>
        <span><Icon name="mic" size={18}/>{t('人声增强','Voice enhancement')}</span><i></i>
      </button>
    </section>
    <Spectrum/>
    <section class="card favorites">
      <div class="title">
        <h2><Icon name="star"/>{t('我的收藏','Favorites')}</h2>
        <button title={t('管理文件夹','Manage folders')} onclick={()=>{from='';show('folder')}}><Icon name="folder-plus"/></button>
      </div>
      <label class="folder mini"><Icon name="folder" size={18}/><b>{label(folder)}</b><small>{items.length}</small><Icon name="chevron-down" size={17}/>
        <select aria-label={t('收藏夹','Folder')} bind:value={folder}>{#each folders as f}<option value={f}>{label(f)}</option>{/each}</select>
      </label>
      <div class="stations">
        {#each items as item}
          {@const active=item.freq===s.freq&&item.mode===s.mode}
          <div class="station" class:active>
            <button onclick={()=>tune(item)}>
              {#if active}<span class="equalizer" class:moving={s.playing}><i></i><i></i><i></i><i></i><i></i></span>
              {:else}<span class="tag">{modes[item.mode]}</span>{/if}
              <b>{label(item.name)}</b><span class="station-freq">{mhz(item.freq)}</span>
            </button>
            <button title={t('编辑收藏','Edit station')} onclick={()=>edit(stations.indexOf(item))}><Icon name="more-horizontal" size={19}/></button>
          </div>
        {:else}
          <button class="empty" onclick={()=>edit(-1)}><Icon name="plus"/>{t('收藏当前频率','Save this frequency')}</button>
        {/each}
      </div>
    </section>
  </div>
{/if}
</main>

<dialog bind:this={dialog} onclose={()=>panel=''} onclick={e=>{if(e.target===dialog)close()}}>
  <div class="modal">
    <div class="title"><h2>{titles[panel as Panel]}</h2><button onclick={close} title={t('关闭','Close')}><Icon name="x"/></button></div>
    {#if panel==='device'}
      <div class="connection"><Icon name="usb" size={28}/><div><b>{s.demo?'RTL-SDR · HackRF · Airspy':s.device}</b><p>{s.demo?t('当前为演示模式，未接收真实信号。','Demo mode. No live signals.'):s.rate/1e6+' MS/s · WebUSB'}</p></div></div>
      {#if s.demo}
        <p>{t('使用 Chrome 连接 USB 接收器，在弹窗中选择设备。','Use Chrome and choose your receiver in the USB dialog.')}</p>
        <button class="primary" onclick={()=>{close();s.connect()}}><Icon name="plug"/>{t('连接设备','Connect device')}</button>
      {:else}
        <button class="primary" onclick={()=>{close();s.disconnect()}}><Icon name="unplug"/>{t('断开设备','Disconnect')}</button>
      {/if}
    {:else if panel==='settings'}
      <label>{t('语言','Language')}<select bind:value={s.en}><option value={false}>简体中文</option><option value={true}>English</option></select></label>
      <label>RTL-SDR · {t('增益','Gain')}<select bind:value={s.settings.gain}><option value={-1}>{t('自动','Auto')}</option>{#each [5,10,15,20,25,30,35,40,45] as n}<option value={n}>{n} dB</option>{/each}</select></label>
      <label>RTL-SDR · {t('频率校正','Correction')} ({s.settings.ppm} ppm)<input type="range" min="-100" max="100" bind:value={s.settings.ppm} style:--value={(s.settings.ppm+100)/2+'%'}/></label>
      <p>{t('增益和校正将在下次连接时生效。','Gain and correction apply on reconnect.')}</p>
      <button class="primary" onclick={()=>show('device')}>{t('接收设备','Receiver')}</button>
    {:else if panel==='freq'}
      <form onsubmit={e=>{e.preventDefault();if(valid){s.tune(+input*1000);close()}}}>
        <label>{modes[s.mode]} · {lower} – {upper} MHz<input inputmode="decimal" bind:value={input} onfocus={e=>e.currentTarget.select()}/></label>
        <button class="primary" disabled={!valid}>{t('调谐','Tune')}</button>
      </form>
    {:else if panel==='station'}
      <form onsubmit={e=>{e.preventDefault();save()}}>
        <label>{modes[draft.mode]} · {mhz(draft.freq)} MHz<input placeholder={t('电台名称','Station name')} maxlength="48" bind:value={draft.name}/></label>
        <div class="row">
          <select bind:value={draft.folder}>{#each folders as f}<option value={f}>{label(f)}</option>{/each}</select>
          <button type="button" title={t('新建文件夹','New folder')} onclick={()=>{from='station';show('folder')}}><Icon name="folder-plus"/></button>
        </div>
        <button class="primary">{t('保存','Save')}</button>
        {#if index>=0}<button type="button" class="danger" onclick={()=>{stations.splice(index,1);close()}}>{t('取消收藏','Remove station')}</button>{/if}
      </form>
    {:else if panel==='folder'}
      <form onsubmit={e=>{e.preventDefault();newFolder()}}>
        <input bind:value={name} placeholder={t('新文件夹名称','New folder')} maxlength="32"/>
        <button class="primary" disabled={!name.trim()||folders.includes(name.trim())}>{t('新建文件夹','Create folder')}</button>
      </form>
      {#each folders as f}
        {@const count=stations.filter(x=>x.folder===f).length}
        <div class="row"><span><Icon name="folder" size={17}/>{label(f)} ({count})</span>
          <button disabled={!!count||folders.length===1||draft.folder===f&&from==='station'} title={t('删除空文件夹','Delete empty folder')} onclick={()=>{folders=folders.filter(k=>k!==f);if(folder===f)folder=folders[0]}}><Icon name="trash-2" size={17}/></button>
        </div>
      {/each}
    {:else if panel==='scan'}
      {#if s.mode===1}
        <label>{t('中心频率','Center frequency')} · MHz<input inputmode="decimal" bind:value={input} disabled={s.scan}/></label>
        <div class="row">
          <select aria-label={t('范围','Range')} disabled={s.scan} bind:value={s.settings.radius}>{#each [100,250,500,750] as n}<option value={n}>± {n} kHz</option>{/each}</select>
          <select aria-label={t('间隔','Spacing')} disabled={s.scan} bind:value={s.settings.spacing}>{#each [8333.333,12500,25000] as n}<option value={n}>{(n/1000).toFixed(3)} kHz</option>{/each}</select>
        </div>
      {:else}
        <div class="row"><span>87.5 – 108 MHz</span><span>{s.progress}%</span></div>
        <progress max="100" value={s.progress}></progress>
      {/if}
      <button class="primary" disabled={!valid&&!s.scan} onclick={()=>{if(s.scan)s.stopScan();else{if(s.mode)s.tune(+input*1000);s.startScan()}}}>{s.scan?t('停止扫描','Stop scan'):s.hits.length?t('重新扫描','Rescan'):t('开始扫描','Start scan')}</button>
      <p>{s.demo?t('演示数据 · ','Demo · '):''}{s.hits.length} {t('个频道','stations')}{s.scan?' · '+mhz(s.dial)+' MHz':''}</p>
      {#each s.hits as hit}
        <div class="row hit">
          <button onclick={()=>tune({freq:hit.freq,mode:s.mode})}>{mhz(hit.freq)} <small>{Math.round(hit.power)} dBFS</small> <time>{clock(hit.time)}</time></button>
          <button title={t('收藏','Favorite')} onclick={()=>edit(stations.findIndex(x=>x.freq===hit.freq&&x.mode===s.mode),hit.freq)}><Icon name="star" size={17}/></button>
        </div>
      {/each}
    {:else if panel==='detail'&&selected}
      <b>{modes[selected.mode]} · {selected.id} {selected.name??''}</b>
      <p>{new Date(selected.time).toLocaleString()} · {mhz(selected.freq)} MHz</p>
      {#if selected.mode<2}
        <button class="primary" onclick={()=>tune(selected!)}>{t('调谐','Tune')}</button>
      {:else}
        <p>{selected.lat!=null?selected.lat.toFixed(5)+', '+selected.lon?.toFixed(5):''} {selected.course!=null?selected.course.toFixed(1)+'°':''} {selected.speed!=null?selected.speed.toFixed(1)+' kt':''} {selected.alt!=null?selected.alt+' ft':''}</p>
        <code>{selected.raw}</code>
      {/if}
    {:else if panel==='clear'}
      <button class="danger" onclick={()=>{s.history=[];store('history',[]);close()}}>{t('确认清空','Delete all')}</button>
    {/if}
  </div>
</dialog>
{#if s.toast}<button class="toast" onclick={()=>s.toast=''}>{s.toast}</button>{/if}
