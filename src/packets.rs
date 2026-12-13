use super::{filter, mag, phase, rotate, IQ, TAU};
use serde_json::{json, Value};
use std::collections::HashMap;

fn bits(p: &[u8], start: usize, len: usize) -> u32 {
    (start..start + len).fold(0, |x, i| (x << 1) | ((p[i / 8] >> (7 - i % 8)) & 1) as u32)
}
fn signed(n: u32, width: usize) -> i32 {
    ((n << (32 - width)) as i32) >> (32 - width)
}
fn name(p: &[u8], start: usize, count: usize) -> String {
    (0..count)
        .map(|i| bits(p, start + i * 6, 6) as u8)
        .map(|n| match n {
            0 => b' ',
            1..=31 => n + 64,
            _ => n,
        } as char)
        .collect::<String>()
        .trim()
        .into()
}
fn hex(p: &[u8]) -> String {
    p.iter().map(|b| format!("{b:02X}")).collect()
}

#[derive(Default)]
struct Hdlc {
    raw: Vec<bool>,
    flag: u8,
    started: bool,
}
impl Hdlc {
    fn bit(&mut self, b: bool) -> Option<Vec<u8>> {
        self.flag = (self.flag << 1) | b as u8;
        self.raw.push(b);
        if self.raw.len() > 1400 {
            self.raw.clear();
            self.started = false
        }
        if self.flag != 0x7e {
            return None;
        }
        let valid = self.started && self.raw.len() >= 64;
        self.started = true;
        let data = std::mem::take(&mut self.raw);
        if !valid {
            return None;
        }
        let (mut ones, mut n, mut byte, mut crc) = (0, 0, 0u8, 0xffffu16);
        let mut bytes = vec![];
        for &bit in &data[..data.len() - 8] {
            if ones == 5 {
                ones = 0;
                if bit {
                    return None;
                }
                continue;
            }
            ones = if bit { ones + 1 } else { 0 };
            let mix = (crc & 1) ^ (bit as u16);
            crc = (crc >> 1) ^ if mix != 0 { 0x8408 } else { 0 };
            byte |= (bit as u8) << n;
            n += 1;
            if n == 8 {
                bytes.push(byte);
                byte = 0;
                n = 0
            }
        }
        if n != 0 || crc != 0xf0b8 || bytes.len() < 7 {
            return None;
        }
        bytes.truncate(bytes.len() - 2);
        Some(bytes)
    }
}

pub(super) struct Ais {
    osc: IQ,
    delta: IQ,
    low: [IQ; 4],
    sum: IQ,
    n: usize,
    prev: IQ,
    clock: f32,
    decision: bool,
    last: bool,
    discriminator: f32,
    frame: Hdlc,
    channel: char,
}
impl Ais {
    pub fn new(offset: f32, rate: f32) -> Self {
        let (s, c) = (-TAU * offset / rate).sin_cos();
        Self {
            osc: (1., 0.),
            delta: (c, s),
            low: [(0., 0.); 4],
            sum: (0., 0.),
            n: 0,
            prev: (0., 0.),
            clock: 0.,
            decision: false,
            last: false,
            discriminator: 0.,
            frame: Hdlc::default(),
            channel: if offset < 0. { 'A' } else { 'B' },
        }
    }
    pub fn feed(&mut self, iq: &[IQ], rate: f32, out: &mut Vec<Value>) {
        let a = 1. - (-TAU * 13000. / rate).exp();
        for &x in iq {
            let mut z = rotate(x, self.osc);
            self.osc = rotate(self.osc, self.delta);
            for pole in &mut self.low {
                z = filter(pole, z, a)
            }
            self.sum.0 += z.0;
            self.sum.1 += z.1;
            self.n += 1;
            if self.n < (rate / 50000.) as usize {
                continue;
            }
            self.n = 0;
            let v = phase(self.sum, self.prev);
            self.prev = self.sum;
            self.sum = (0., 0.);
            self.discriminator += 0.65 * (v - self.discriminator);
            let high = self.discriminator > 0.;
            // Correct the symbol clock at GMSK transitions. Decode NRZI at bit centres.
            if high != self.decision {
                self.clock -= 0.55 * (self.clock - self.clock.round());
                self.decision = high;
            }
            let next = self.clock + 9600. / 50000.;
            if self.clock < 0.5 && next >= 0.5 {
                if let Some(bytes) = self.frame.bit(high == self.last) {
                    if let Some(msg) = vessel(&bytes, self.channel) {
                        out.push(msg)
                    }
                }
                self.last = high;
            }
            self.clock = if next >= 1. { next - 1. } else { next };
        }
        let gain = mag(self.osc).sqrt().recip();
        self.osc = (self.osc.0 * gain, self.osc.1 * gain);
    }
}

fn vessel(p: &[u8], channel: char) -> Option<Value> {
    if p.len() < 5 {
        return None;
    }
    let kind = bits(p, 0, 6);
    let mut o =
        json!({"id":format!("{:09}",bits(p,8,30)),"kind":kind,"channel":channel,"raw":hex(p)});
    let base = match kind {
        1..=3 if p.len() >= 21 => 50,
        18 | 19 if p.len() >= 21 => 46,
        5 if p.len() >= 29 => {
            o["name"] = json!(name(p, 112, 20));
            return Some(o);
        }
        24 if p.len() >= 20 && bits(p, 38, 2) == 0 => {
            o["name"] = json!(name(p, 40, 20));
            return Some(o);
        }
        _ => return Some(o),
    };
    let lon = signed(bits(p, base + 11, 28), 28) as f64 / 600000.;
    let lat = signed(bits(p, base + 39, 27), 27) as f64 / 600000.;
    if lon.abs() <= 180. && lat.abs() <= 90. {
        o["lat"] = json!(lat);
        o["lon"] = json!(lon)
    }
    let speed = bits(p, base, 10);
    if speed < 1023 {
        o["speed"] = json!(speed as f64 / 10.)
    }
    let course = bits(p, base + 66, 12);
    let heading = bits(p, base + 78, 9);
    if course < 3600 {
        o["course"] = json!(course as f64 / 10.)
    }
    if heading < 360 {
        o["heading"] = json!(heading)
    }
    if kind == 19 && p.len() >= 33 {
        o["name"] = json!(name(p, 143, 20))
    }
    Some(o)
}

#[derive(Default, Clone, Copy)]
struct Cpr {
    time: f64,
    y: f64,
    x: f64,
}
fn nl(lat: f64) -> f64 {
    use std::f64::consts::PI;
    if lat.abs() >= 87. {
        return 1.;
    }
    (2. * PI / (1. - (1. - (PI / 30.).cos()) / lat.to_radians().cos().powi(2)).acos()).floor()
}
fn position([a, b]: [Cpr; 2], odd: usize) -> Option<(f64, f64)> {
    if a.time == 0. || b.time == 0. || (a.time - b.time).abs() > 10000. {
        return None;
    }
    let j = (59. * a.y - 60. * b.y + 0.5).floor();
    let lat = |n: f64, y: f64| {
        let r = 360. / n * (j.rem_euclid(n) + y);
        if r >= 270. {
            r - 360.
        } else {
            r
        }
    };
    let lats = [lat(60., a.y), lat(59., b.y)];
    let n = nl(lats[0]);
    if n != nl(lats[1]) || lats[odd].abs() > 90. {
        return None;
    }
    let m = (a.x * (n - 1.) - b.x * n + 0.5).floor();
    let ni = (n - odd as f64).max(1.);
    let lon = 360. / ni * (m.rem_euclid(ni) + [a, b][odd].x);
    Some((lats[odd], if lon > 180. { lon - 360. } else { lon }))
}

#[derive(Default)]
pub(super) struct ModeS {
    power: Vec<f32>,
    clock: f32,
    positions: HashMap<u32, [Cpr; 2]>,
}
impl ModeS {
    fn parse(&mut self, p: &[u8; 14], now: f64) -> Option<Value> {
        if !matches!(p[0] >> 3, 17 | 18) {
            return None;
        }
        let mut crc = 0u32;
        for &b in p {
            crc ^= (b as u32) << 16;
            for _ in 0..8 {
                crc = (crc << 1) ^ if crc & 0x800000 != 0 { 0xfff409 } else { 0 };
            }
        }
        if crc & 0xffffff != 0 {
            return None;
        }
        let id = bits(p, 8, 24);
        let tc = p[4] >> 3;
        let mut o = json!({"id":format!("{id:06X}"),"kind":tc,"raw":hex(p)});
        match tc {
            1..=4 => o["name"] = json!(name(p, 40, 8)),
            9..=18 | 20..=22 => {
                let alt = bits(p, 40, 12);
                if tc >= 20 {
                    o["alt"] = json!((alt as f32 * 3.28084).round())
                } else if alt & 16 != 0 {
                    o["alt"] = json!((((alt >> 1) & 0x7f0) | (alt & 15)) as i32 * 25 - 1000)
                }
                let odd = bits(p, 53, 1) as usize;
                if self.positions.len() > 8192 {
                    self.positions
                        .retain(|_, v| v.iter().any(|c| now - c.time < 10000.))
                }
                let pair = self.positions.entry(id).or_default();
                pair[odd] = Cpr {
                    time: now,
                    y: bits(p, 54, 17) as f64 / 131072.,
                    x: bits(p, 71, 17) as f64 / 131072.,
                };
                if let Some((lat, lon)) = position(*pair, odd) {
                    o["lat"] = json!(lat);
                    o["lon"] = json!(lon)
                }
            }
            19 if matches!(p[4] & 7, 1 | 2) => {
                let component = |i| {
                    (bits(p, i + 1, 10) as f64 - 1.) * if bits(p, i, 1) == 1 { -1. } else { 1. }
                };
                if bits(p, 46, 10) > 0 && bits(p, 57, 10) > 0 {
                    let (e, n) = (component(45), component(56));
                    o["speed"] = json!(e.hypot(n) * if p[4] & 7 == 2 { 4. } else { 1. });
                    o["course"] = json!(e.atan2(n).to_degrees().rem_euclid(360.));
                }
            }
            _ => (),
        }
        Some(o)
    }
    pub fn feed(&mut self, iq: &[IQ], rate: f32, now: f64, out: &mut Vec<Value>) {
        // Work at two amplitude samples per Mode S bit, retaining split frames.
        for &x in iq {
            self.clock += 2000000.;
            if self.clock >= rate {
                self.power.push(mag(x));
                self.clock -= rate
            }
        }
        let mut i = 0;
        while i + 240 <= self.power.len() {
            let s = &self.power[i..i + 240];
            i += 1;
            if s[0] <= s[1] || s[2] <= s[3] || s[7] <= s[6] || s[9] <= s[10] {
                continue;
            }
            let energy = s[0] + s[2] + s[7] + s[9];
            if energy
                < 1.6
                    * (s[1]
                        + s[3]
                        + s[4]
                        + s[5]
                        + s[6]
                        + s[8]
                        + s[10]
                        + s[11]
                        + s[12]
                        + s[13]
                        + s[14]
                        + s[15])
            {
                continue;
            }
            let mut p = [0u8; 14];
            for (k, pair) in s[16..].chunks_exact(2).enumerate() {
                p[k / 8] |= ((pair[0] > pair[1]) as u8) << (7 - k % 8);
            }
            if let Some(msg) = self.parse(&p, now) {
                out.push(msg);
                i += 239
            }
        }
        self.power.drain(..i);
    }
}
