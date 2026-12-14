use std::f32::consts::TAU;
use wasm_bindgen::prelude::*;
mod packets;
use packets::{Ais, ModeS};

mod wide_am;
use wide_am::WideAm;
type IQ = (f32, f32);
fn mag((x, y): IQ) -> f32 {
    x * x + y * y
}
fn rotate((x, y): IQ, (a, b): IQ) -> IQ {
    (x * a - y * b, x * b + y * a)
}
fn db(p: f32) -> f32 {
    10. * p.max(1e-13).log10()
}
fn smooth(s: &mut f32, x: f32, a: f32) -> f32 {
    *s += a * (x - *s);
    *s
}
fn filter(s: &mut IQ, x: IQ, a: f32) -> IQ {
    (smooth(&mut s.0, x.0, a), smooth(&mut s.1, x.1, a))
}
fn phase(x: IQ, y: IQ) -> f32 {
    (x.1 * y.0 - x.0 * y.1).atan2(x.0 * y.0 + x.1 * y.1)
}

struct Spectrum<const N: usize> {
    window: Vec<f32>,
    twiddle: Vec<IQ>,
    power: Vec<f32>,
    floor: f32,
}
impl<const N: usize> Spectrum<N> {
    fn new() -> Self {
        let twiddle: Vec<_> = (0..N)
            .map(|i| (-TAU * i as f32 / N as f32).sin_cos())
            .map(|(s, c)| (c, s))
            .collect();
        let window = twiddle.iter().map(|x| (1. - x.0) / N as f32).collect();
        Self {
            twiddle,
            window,
            power: vec![0.; N],
            floor: -100.,
        }
    }
    fn analyze(&mut self, data: &[IQ]) {
        let mut buf = [(0., 0.); N];
        self.power.fill(0.);
        let frames = (data.len() / N).min(6);
        if frames == 0 {
            return;
        }
        for f in 0..frames {
            for (i, &w) in self.window.iter().enumerate() {
                let (x, y) = data[f * (data.len() / frames) + i];
                buf[i.reverse_bits() >> (usize::BITS - N.ilog2())] = (x * w, y * w);
            }
            let mut m = 1;
            while m < N {
                for pair in buf.chunks_exact_mut(m * 2) {
                    for i in 0..m {
                        let (x, y) = pair[i];
                        let (a, b) = rotate(pair[i + m], self.twiddle[i * N / (2 * m)]);
                        pair[i] = (x + a, y + b);
                        pair[i + m] = (x - a, y - b);
                    }
                }
                m *= 2;
            }
            for (i, &x) in buf.iter().enumerate() {
                self.power[(i + N / 2) % N] += mag(x) / frames as f32;
            }
        }
        let mut sorted = self.power.clone();
        self.floor = db(*sorted.select_nth_unstable_by(N / 4, f32::total_cmp).1);
    }
    fn channel(&self, offset: f32, rate: f32, am: bool) -> (f32, f32) {
        let index = (N as f32 * (0.5 + offset / rate)).round() as usize;
        let width = if am {
            2
        } else {
            (42000. * N as f32 / rate) as usize
        };
        if index < width || index + width >= N {
            return (-130., 0.);
        }
        let bins = &self.power[index - width..=index + width];
        let avg = bins.iter().sum::<f32>() / bins.len() as f32;
        let strength = if am {
            bins.iter().copied().fold(0., f32::max)
        } else {
            avg
        };
        (db(avg * bins.len() as f32 / 1.5), db(strength) - self.floor)
    }
}

#[derive(Default)]
struct Audio {
    rf: [IQ; 4],
    sum: IQ,
    n: usize,
    last: IQ,
    base: f32,
    lp: [f32; 4],
    envelope: f32,
    hold: usize,
    gate: f32,
}

#[wasm_bindgen]
pub struct Receiver {
    fft: Spectrum<2048>,
    dc: IQ,
    offset: f32,
    mixer: Mixer,
    wide: Option<WideAm>,
    audio: Audio,
    ais: [Ais; 2],
    adsb: ModeS,
    iq: Vec<IQ>,
    rate: f32,
    samples: Vec<f32>,
    messages: Vec<serde_json::Value>,
    level: f32,
    snr: f32,
    osc: f32,
    time: f32,
    air_sign: f32,
    air_last: f32,
    shift: Vec<IQ>,
    shift_index: usize,
}

#[wasm_bindgen]
impl Receiver {
    #[wasm_bindgen(constructor)]
    pub fn new(rate: f32) -> Self {
        Self {
            fft: Spectrum::new(),
            dc: (0., 0.),
            offset: 0.,
            mixer: Mixer::new(),
            wide: None,
            audio: Audio::default(),
            ais: [Ais::new(-25000., rate), Ais::new(25000., rate)],
            adsb: ModeS::default(),
            iq: vec![],
            rate,
            samples: vec![],
            messages: vec![],
            level: -130.,
            snr: 0.,
            osc: 0.,
            time: 0.,
            air_sign: 1.,
            air_last: 0.,
            shift: vec![],
            shift_index: 0,
        }
    }
    // Digital tuning changes only the channel filters. The capture FFT, USB
    // stream and RF DC estimate stay in the original coordinate system.
    pub fn tune(&mut self, hz: f32, wide_am: bool) {
        if self.offset == hz && wide_am == self.wide.is_some() {
            return;
        }
        self.offset = hz;
        self.audio = Audio::default();
        self.wide = wide_am.then(WideAm::new);
    }

    // Move the AM carrier away from hardware DC and the DC rejection notch.
    // The tuner is 62.5 kHz above the capture centre in this mode.
    pub fn offset_tuning(&mut self) {
        let period = (self.rate / 62500.).round() as usize;
        self.shift = (0..period)
            .map(|n| {
                let (s, c) = (TAU * n as f32 / period as f32).sin_cos();
                (c, s)
            })
            .collect();
        self.shift_index = 0;
    }

    // Interleaved unsigned RTL, signed HackRF, or unpacked real Airspy at Fs/4 IF.
    #[allow(clippy::too_many_arguments)] // Scalar WASM ABI avoids allocating an options object for every block.
    pub fn process(
        &mut self,
        bytes: &[u8],
        format: u8,
        mode: u8,
        volume: f32,
        sql: f32,
        nr: f32,
        voice: bool,
        now: f64,
    ) {
        self.iq.clear();
        if format == 2 {
            for b in bytes.chunks_exact(4) {
                let x = u16::from_le_bytes([b[0], b[1]]) as f32 - 2048.;
                let y = u16::from_le_bytes([b[2], b[3]]) as f32 - 2048.;
                // Airspy has inverted IF. Align odd samples with the even branch.
                let q = y * self.air_sign / 2048.;
                self.iq
                    .push((x * self.air_sign / 2048., (q + self.air_last) * 0.5));
                self.air_last = q;
                self.air_sign = -self.air_sign;
            }
        } else {
            for b in bytes.chunks_exact(2) {
                let (i, q) = if format == 0 {
                    ((b[0] as f32 - 127.5) / 128., (b[1] as f32 - 127.5) / 128.)
                } else {
                    (b[0] as i8 as f32 / 128., b[1] as i8 as f32 / 128.)
                };
                self.iq.push((i, q));
            }
        }
        for v in &mut self.iq {
            let dc = filter(&mut self.dc, *v, 0.000007);
            *v = (v.0 - dc.0, v.1 - dc.1);
            if !self.shift.is_empty() {
                *v = rotate(*v, self.shift[self.shift_index]);
                self.shift_index += 1;
                if self.shift_index == self.shift.len() {
                    self.shift_index = 0
                }
            }
        }
        self.samples.clear();
        match mode {
            2 => {
                for x in &mut self.ais {
                    x.feed(&self.iq, self.rate, &mut self.messages)
                }
            }
            3 => self.adsb.feed(&self.iq, self.rate, now, &mut self.messages),
            _ => {
                self.fft.analyze(&self.iq);
                if self.offset != 0. {
                    self.mixer.translate(&mut self.iq, self.offset, self.rate);
                }
                let controls = Controls::new(mode == 1, volume, sql, nr, voice);
                if let Some(wide) = &mut self.wide {
                    (self.level, self.snr) =
                        wide.decode(&self.iq, self.rate, &controls, &mut self.samples);
                } else {
                    (self.level, self.snr) = self.fft.channel(self.offset, self.rate, mode == 1);
                    self.demod(mode == 1, &controls);
                }
            }
        }
    }
    pub fn scan(&self, am: bool, spacing: f32, radius: f32) -> Vec<f32> {
        let mut hits = vec![];
        if spacing < 1000. || radius > self.rate / 2. {
            return hits;
        }
        let n = (radius / spacing).round() as i32;
        for i in -n..=n {
            let hz = i as f32 * spacing;
            let (power, snr) = self.fft.channel(self.offset + hz, self.rate, am);
            if am && snr > 12.
                || !am
                    && snr > 8.
                    && [-1., 1.].iter().all(|d| {
                        self.fft
                            .channel(self.offset + hz + d * spacing, self.rate, false)
                            .1
                            < snr
                    })
            {
                hits.extend_from_slice(&[hz, power]);
            }
        }
        hits
    }
    pub fn spectrum(&self) -> Vec<f32> {
        self.fft.power.iter().map(|&p| db(p)).collect()
    }
    pub fn noise_floor(&self) -> f32 {
        self.fft.floor
    }
    pub fn level(&self) -> f32 {
        self.level
    }
    pub fn snr(&self) -> f32 {
        self.snr
    }
    pub fn pcm(&self) -> Vec<f32> {
        self.samples.clone()
    }
    pub fn packets(&mut self) -> String {
        let out = serde_json::to_string(&self.messages).unwrap();
        self.messages.clear();
        out
    }
    pub fn demo(&mut self, hz: f32, volume: f32, active: bool) -> Vec<f32> {
        (0..2500)
            .map(|_| {
                self.time = (self.time + 1. / 50000.) % 8.;
                let note = [0., 7., 12., 16., 14., 12., 7., 4.][(self.time * 3.) as usize % 8];
                self.osc = (self.osc + TAU * hz * 2f32.powf(note / 12.) / 50000.) % TAU;
                let beat = (self.time * 3.).fract();
                if active {
                    volume * 0.12 * self.osc.sin() * (1. - beat) * (beat * 80.).min(1.)
                } else {
                    0.
                }
            })
            .collect()
    }
}

// A phase-continuous complex local oscillator. Normalizing once per block
// bounds floating point drift without evaluating sin/cos at the IQ rate.
struct Mixer(IQ);
impl Mixer {
    fn new() -> Self {
        Self((1., 0.))
    }
    fn translate(&mut self, data: &mut [IQ], hz: f32, rate: f32) {
        let (sin, cos) = (-TAU * hz / rate).sin_cos();
        let mut osc = self.0;
        for z in data {
            *z = rotate(*z, osc);
            osc = rotate(osc, (cos, sin));
        }
        let norm = mag(osc).sqrt();
        self.0 = (osc.0 / norm, osc.1 / norm);
    }
}

struct Controls {
    am: bool,
    volume: f32,
    sql: f32,
    hp: f32,
    low: f32,
}
impl Controls {
    fn new(am: bool, volume: f32, sql: f32, nr: f32, voice: bool) -> Self {
        let hp = if voice {
            0.026
        } else if am {
            0.009
        } else {
            0.004
        };
        let cutoff = if voice {
            4800. - nr * 1350.
        } else if am {
            6100. - nr * 2200.
        } else {
            16800. - nr * 9000.
        };
        let low = 1. - (-TAU * cutoff / 50000.).exp();

        Self {
            am,
            volume,
            sql,
            hp,
            low,
        }
    }
}

impl Audio {
    fn open(&mut self, c: &Controls, snr: f32) -> bool {
        let a = self;
        let Controls { am, sql, .. } = *c;
        let open = sql <= 0. || snr > sql + if a.hold > 0 { 0. } else { 2. };
        if open {
            a.hold = if am { 8500 } else { 3000 }
        }

        open
    }
    fn output(&mut self, raw: f32, c: &Controls, snr: f32, open: bool) -> f32 {
        let a = self;
        let Controls {
            am,
            sql,
            volume,
            hp,
            low,
        } = *c;
        let mut y = raw - smooth(&mut a.base, raw, hp);
        if am {
            y /= a.base.max(0.002)
        }
        for p in &mut a.lp[..3] {
            y = smooth(p, y, low)
        }
        let attack = if y.abs() > a.envelope { 0.012 } else { 0.00014 };
        smooth(&mut a.envelope, y.abs(), attack);
        let gain = (0.29 / a.envelope.max(0.02)).min(if am { 5. } else { 2. });
        // During hang time keep weak syllables, attenuate a sudden return to noise.
        let target = if a.hold == 0 {
            0.
        } else if am && !open && snr < sql - 3. {
            0.035
        } else {
            1.
        };
        a.hold = a.hold.saturating_sub(1);
        smooth(&mut a.gate, target, if target > 0. { 0.012 } else { 0.004 });
        let y = y * gain;

        y / (1. + y.abs()) * a.gate * volume
    }
}

impl Receiver {
    fn demod(&mut self, am: bool, controls: &Controls) {
        let a = &mut self.audio;
        let dec = (self.rate / if am { 50000. } else { 250000. }).round() as usize;
        let alpha = 1. - (-TAU * if am { 9300. } else { 164000. } / self.rate).exp();
        let open = a.open(controls, self.snr);
        for &sample in &self.iq {
            let mut x = sample;
            for pole in &mut a.rf {
                x = filter(pole, x, alpha)
            }
            a.sum.0 += x.0;
            a.sum.1 += x.1;
            a.n += 1;
            if !a.n.is_multiple_of(dec) {
                continue;
            }
            let z = (a.sum.0 / dec as f32, a.sum.1 / dec as f32);
            a.sum = (0., 0.);
            let raw = if am {
                mag(z).sqrt()
            } else {
                let fm = phase(z, a.last) * 0.53;
                a.last = z;
                // 50 microsecond broadcast de-emphasis at 250 kHz.
                smooth(&mut a.lp[3], fm, 0.077)
            };
            if a.n != (self.rate / 50000.).round() as usize {
                continue;
            }
            a.n = 0;

            self.samples.push(a.output(raw, controls, self.snr, open));
        }
    }
}
