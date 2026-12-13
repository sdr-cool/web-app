import RTL2832U from './vendor/rtl2832u.js'

type Setup = { requestType: string; recipient: string; request: number; value: number; index: number }
interface Device {
  vendorId: number
  productId: number
  opened: boolean
  open(): Promise<void>
  close(): Promise<void>
  selectConfiguration(n: number): Promise<void>
  claimInterface(n: number): Promise<void>
  releaseInterface(n: number): Promise<void>
  transferIn(ep: number, n: number): Promise<{ data: DataView; status: string }>
  controlTransferOut(setup: Setup, b?: ArrayBuffer): Promise<{ status: string }>
  controlTransferIn(setup: Setup, n: number): Promise<{ status: string; data: DataView }>
}
const ids = [
  [0x0bda, 0x2838],
  [0x0bda, 0x2832],
  [0x1d50, 0x6089],
  [0x1d50, 0x60a1],
]
export const usb = (
  navigator as Navigator & {
    usb?: { requestDevice(o: { filters: { vendorId: number; productId: number }[] }): Promise<Device> }
  }
).usb
export const devices = ['RTL-SDR', 'HackRF One', 'Airspy R2']
const setup = (request: number, value = 0, index = 0) => ({
  requestType: 'vendor',
  recipient: 'device',
  request,
  value,
  index,
})
export class Hardware {
  format = 0
  rate = 2e6
  dev!: Device
  rtl?: InstanceType<typeof RTL2832U>
  async open(ppm: number, gain: number) {
    const d = (this.dev = await usb!.requestDevice({
      filters: ids.map(([vendorId, productId]) => ({ vendorId, productId })),
    }))
    this.format = d.productId === 0x6089 ? 1 : d.productId === 0x60a1 ? 2 : 0
    await d.open()
    await d.selectConfiguration(1)
    const send = async (s: Setup, b?: ArrayBuffer) => {
      if ((await d.controlTransferOut(s, b)).status !== 'ok') throw Error('USB OUT ' + s.request)
    }
    const read = async (s: Setup, n: number) => {
      const data = await d.controlTransferIn(s, n)
      if (data.status !== 'ok') throw Error('USB IN ' + s.request)
      return data.data.buffer as ArrayBuffer
    }
    if (!this.format) {
      const rtl = (this.rtl = new RTL2832U(
        {
          claimInterface: (n: number) => d.claimInterface(n),
          releaseInterface: (n: number) => d.releaseInterface(n),
          controlTransfer: (s: Setup & { direction: string; length: number; data: ArrayBuffer }) =>
            s.direction === 'in' ? read(s, s.length) : send(s, s.data),
        },
        ppm,
        gain < 0 ? null : gain,
      ))
      await rtl.open()
      await rtl.setSampleRate(this.rate)
    } else {
      await d.claimInterface(0)
      await send(setup(1, 0))
      if (this.format === 1) {
        await send(setup(6), new Uint32Array([this.rate, 1]).buffer)
        await send(setup(7, 1750000 & 65535, 1750000 >>> 16))
        await read(setup(19, 0, 24), 1)
        await read(setup(20, 0, 24), 1)
      } else {
        this.rate = 2500000
        await read(setup(12, 0, 1), 1)
        await read(setup(17, 0, 1), 1)
        await read(setup(18, 0, 1), 1)
        await read(setup(16, 0, 9), 1)
      }
    }
  }
  async tune(hz: number) {
    if (this.rtl) {
      await this.rtl.setCenterFrequency(hz)
      await this.rtl.resetBuffer()
    } else {
      const hack = this.format === 1
      const data = hack ? [Math.floor(hz / 1e6), hz % 1e6] : [hz]
      if (
        (await this.dev.controlTransferOut(setup(hack ? 16 : 13), new Uint32Array(data).buffer))
          .status !== 'ok'
      )
        throw Error('USB tune')
      await this.dev.controlTransferOut(setup(1, 1))
    }
  }
  async read() {
    const r = await this.dev.transferIn(1, this.format === 2 ? 131072 : 65536)
    if (r.status !== 'ok' || !r.data?.byteLength) throw Error('USB RX')
    return r.data.buffer as ArrayBuffer
  }
  async close() {
    if (this.dev?.opened) {
      try {
        if (this.rtl) await this.rtl.close()
        else await this.dev.controlTransferOut(setup(1, 0))
      } finally {
        await this.dev.close()
      }
    }
  }
}
