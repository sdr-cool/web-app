<script lang="ts">
  import { onMount } from 'svelte'
  import L from 'leaflet'
  import 'leaflet/dist/leaflet.css'
  import { session as s, clock, modes, mhz, type Entry } from './session.svelte'
  import Icon from './Icon.svelte'
  let { connect }: { connect: () => void } = $props()
  let node: HTMLDivElement, map: L.Map, layer: L.LayerGroup
  const t = s.t
  let selected = $state(''),
    ready = $state(false),
    key = '',
    last = 0,
    timeout = 0
  let ships = $derived(s.mode === 2)
  let track = $derived(ships ? 'ship' : 'plane')
  type Target = Entry & { path: L.LatLngTuple[] }
  const examples = [
    [
      ['412000001', 'SEA 01', 31.42, 121.68, 83, 12],
      ['412000002', 'SEA 02', 31.28, 121.81, 322, 8],
      ['412000003', 'SEA 03', 31.36, 121.61, 115, 19],
    ],
    [
      ['DE0001', 'FLIGHT 01', 31.46, 121.24, 15, 307],
      ['DE0002', 'FLIGHT 02', 31.12, 121.69, 240, 215],
      ['DE0003', 'FLIGHT 03', 31.36, 121.86, 312, 260],
    ],
  ] as const
  let targets = $derived.by(() => {
    const entries: Entry[] = s.demo
      ? (examples[s.mode - 2]?.map(([id, name, lat, lon, course, speed]) => ({
          id,
          name,
          lat,
          lon,
          course,
          speed,
          time: Date.now(),
          mode: s.mode,
          kind: 0,
          freq: s.freq,
        })) ?? [])
      : s.history.filter((x) => x.mode === s.mode).reverse()
    const byId = new Map<string, Target>()
    for (const e of entries) {
      const path = byId.get(e.id)?.path ?? []
      if (e.lat != null && e.lon != null) path.push([e.lat, e.lon])
      byId.set(e.id, { ...byId.get(e.id), ...e, path })
    }
    return [...byId.values()].sort((a, b) => b.time - a.time)
  })
  let chosen = $derived(targets.find((x) => x.id === selected))
  function focus(x: Target) {
    selected = x.id
    if (x.lat != null && x.lon != null) map.panTo([x.lat, x.lon])
  }
  function fit() {
    const points = targets.flatMap((x) => x.path.slice(-1))
    if (points.length)
      map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: ships ? 12 : 9 })
  }
  function draw() {
    if (!map) return
    last = Date.now()
    layer.clearLayers()
    for (const x of targets) {
      if (x.lat == null || x.lon == null) continue
      const active = x.id === selected,
        color = active ? '#fff' : '#bcfa58'
      const loc: L.LatLngTuple = [x.lat, x.lon]
      const rotation = x.heading ?? x.course
      const shape =
        rotation == null
          ? '<circle cx="16" cy="16" r="6"/>'
          : ships
            ? '<path d="M16 2 24 14 23 28 9 28 8 14Z"/>'
            : '<path d="M16 1Q18 1 18 6L19 12 31 19 31 21 18 18 18 26 23 29 23 31 16 30 9 31 9 29 14 26 14 18 1 21 1 19 13 12 14 6Q14 1 16 1Z"/>'
      const icon = L.divIcon({
        className: 'target',
        iconSize: [32, 32],
        html:
          '<svg viewBox="0 0 32 32" fill="' +
          color +
          '" style="transform:rotate(' +
          (rotation ?? 0) +
          'deg)">' +
          shape +
          '</svg>',
      })
      const mark = L.marker(loc, { icon })
        .addTo(layer)
        .on('click', () => focus(x))
      const tag = document.createElement('span')
      tag.textContent = x.name || x.id
      mark.bindTooltip(tag, { permanent: true, direction: 'bottom', offset: [0, 11] })
      if (x.path.length > 1)
        L.polyline(x.path, { color, opacity: active ? 0.92 : 0.45, weight: 2 }).addTo(layer)
    }
    const next = s.mode + '/' + s.demo
    if (key !== next && targets.some((x) => x.lat != null)) {
      fit()
      key = next
    }
  }
  onMount(() => {
    map = L.map(node, { attributionControl: false, zoomControl: false, trackResize: false }).setView(
      [31.3, 121.6],
      9,
    )
    layer = L.layerGroup().addTo(map)
    L.control.zoom({ position: 'bottomright' }).addTo(map)
    L.control.attribution({ prefix: false }).addTo(map)
    // OSM requires a web Referer. A double-clicked file:// page cannot provide one.
    const basemap =
      location.protocol === 'file:'
        ? L.tileLayer.wms('https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi', {
            layers: 'BlueMarble_ShadedRelief_Bathymetry',
            format: 'image/jpeg',
            className: 'earth-base',
            maxNativeZoom: 8,
            maxZoom: 19,
            attribution: '<a href="https://www.earthdata.nasa.gov/">NASA GIBS · Blue Marble</a>',
          })
        : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            className: 'osm-base',
            maxZoom: 19,
            updateWhenIdle: true,
            referrerPolicy: 'strict-origin-when-cross-origin',
            attribution:
              '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
          })
    basemap.addTo(map)
    // Coordinates remain visible on a local grid if internet tiles are unavailable.
    const Grid = L.GridLayer.extend({
      createTile(c: L.Coords) {
        const tile = document.createElement('div')
        const at = map.unproject([256 * c.x, 256 * c.y], c.z)
        tile.style.cssText =
          'border-top:1px solid #7699aa24;border-left:1px solid #7699aa24;color:#879bab99;padding:6px;font:10px monospace'
        tile.textContent = at.lat.toFixed(3) + '°, ' + at.lng.toFixed(3) + '°'
        return tile
      },
    })
    new Grid().addTo(map)
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(node)
    ready = true
    return () => {
      clearTimeout(timeout)
      observer.disconnect()
      map.remove()
    }
  })
  $effect(() => {
    if (!ready) return
    void targets
    void selected
    clearTimeout(timeout)
    timeout = window.setTimeout(draw, Math.max(0, last + 350 - Date.now()))
  })
  $effect(() => {
    void s.mode
    void s.demo
    selected = ''
    key = ''
  })
</script>
<section class="card tracker">
  <div class="title">
    <h2><Icon name={track}/>{modes[s.mode]} <small>{ships?'161.975 / 162.025':mhz(s.freq)} MHz</small></h2>
    <button class="scan" onclick={()=>s.demo?connect():s.playing?s.pause():s.start()}>
      <Icon name={s.demo?'usb':s.playing?'pause':'play'} size={17}/>{s.demo?t('连接设备','Connect'):s.playing?t('暂停','Pause'):t('接收','Receive')}
    </button>
  </div>
  <div class="split">
    <div class="chart">
      <div bind:this={node} class="map"></div>
      <button class="locate" title={t('显示所有目标','Fit targets')} onclick={fit}><Icon name="crosshair"/></button>
    </div>
    <aside>
      <h3>{s.demo?t('演示目标','Demo targets'):t('最近接收','Recent contacts')} · {targets.length}</h3>
      {#if chosen}
        <div class="detail">
          <b>{chosen.name||chosen.id}</b>
          <p>{chosen.id} · {clock(chosen.time)}</p>
          <p>{chosen.lat!=null?chosen.lat.toFixed(5)+'°, '+chosen.lon?.toFixed(5)+'°':t('等待位置报文','Waiting for position')}</p>
          <p>{chosen.course!=null?t('航迹角 ','Track ')+chosen.course.toFixed(1)+'°':''} {chosen.heading!=null?t('艏向 ','Heading ')+chosen.heading+'°':''} {chosen.alt!=null?chosen.alt+' ft':''}</p>
          <code>{chosen.raw??''}</code>
        </div>
      {/if}
      {#each targets as x}
        <button class="targetRow" class:active={selected===x.id} onclick={()=>focus(x)}>
          <Icon name={track}/><span>{x.name||x.id}<small>{x.name?x.id:clock(x.time)}</small></span>
          <span>{x.course!=null?x.course.toFixed(1)+'°':'–'}<small>{x.speed!=null?x.speed.toFixed(1)+' kt':'–'}</small></span>
          {#if x.course!=null}<span style:transform={'rotate('+(x.course-45)+'deg)'}><Icon name="navigation" size={17}/></span>{/if}
        </button>
      {:else}
        <div class="empty"><Icon name="radio" size={34}/>{t('等待有效报文','Waiting for messages')}</div>
      {/each}
    </aside>
  </div>
</section>
<style>
  .tracker .title {
    padding: 18px 22px;
  }
  .split {
    display: grid;
    grid-template-columns: 2fr minmax(320px, 1fr);
    border-top: 1px solid var(--line);
  }
  .chart,
  aside {
    height: clamp(500px, 72vh, 940px);
  }
  .chart {
    position: relative;
    isolation: isolate;
  }
  .map {
    height: 100%;
    background: #0c151c;
  }
  .map :global(.osm-base .leaflet-tile) {
    filter: invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.87) saturate(0.55);
  }
  .map :global(.earth-base .leaflet-tile) {
    filter: brightness(0.7) saturate(0.7);
  }
  .locate {
    position: absolute;
    top: 16px;
    right: 16px;
    z-index: 800;
    width: 40px;
    height: 40px;
    background: #20272c !important;
    color: white;
  }
  aside {
    padding: 20px;
    overflow: auto;
  }
  h3 {
    font-size: 16px;
    margin: 0 0 14px;
  }
  .detail {
    padding: 14px 16px;
    background: #101418;
    border-radius: 10px;
    margin-bottom: 12px;
  }
  .detail b {
    color: var(--lime);
  }
  .detail p {
    font-size: 13px;
  }
  .detail code {
    font-size: 12px;
  }
  .targetRow {
    display: grid;
    width: 100%;
    grid-template-columns: 24px 1fr auto 20px;
    text-align: left;
    padding: 14px 10px;
    color: var(--ink);
    gap: 12px;
  }
  .targetRow.active {
    background: #273122;
    color: var(--lime);
  }
  .targetRow span:nth-child(3) {
    text-align: right;
  }
  .targetRow small {
    display: block;
    margin-top: 5px;
  }
  .targetRow span:last-child {
    color: var(--lime);
  }
  :global(.leaflet-tooltip) {
    background: #192229e3;
    border: 1px solid #38444a;
    color: white;
    padding: 2px 6px;
    font: 11px var(--mono);
  }
  :global(.leaflet-tooltip:before) {
    display: none;
  }
  :global(.leaflet-control-zoom a),
  :global(.leaflet-control-attribution) {
    background: #192128 !important;
    color: #e0e6ed !important;
    border-color: #333 !important;
  }
  :global(.leaflet-control-attribution a) {
    color: #9db3c1;
  }
  :global(.target svg) {
    filter: drop-shadow(0 2px 3px #000);
  }
  @media (max-width: 760px) {
    .split {
      display: block;
    }
    .chart {
      height: 48vh;
    }
    aside {
      height: auto;
      max-height: 55vh;
    }
    .tracker .title {
      padding: 12px;
    }
    .title small {
      font-size: 10px;
      max-width: 92px;
    }
    h2 {
      gap: 6px;
    }
  }
</style>
