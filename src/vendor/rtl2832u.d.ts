export default class RTL2832U {
  constructor(connection:object,ppm:number,gain:number|null)
  open():Promise<void>
  setSampleRate(rate:number):Promise<number>
  setCenterFrequency(hz:number):Promise<number>
  resetBuffer():Promise<void>
  close():Promise<void>
}
