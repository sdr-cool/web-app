<script lang="ts">
  import { icons } from './icons'
  let { name, size = 20, fill = false }: { name: string; size?: number; fill?: boolean } = $props()
</script>
<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={fill?'currentColor':'none'} stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">{@html icons[name]}</svg>
