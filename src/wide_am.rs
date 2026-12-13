//! Monitor AM carriers across a 10 kHz window. Detect carriers before envelope
//! detection so that two transmitters cannot beat against one another in the audio.
use super::{db, mag, Audio, Controls, Mixer, Spectrum, IQ, TAU};

const RATE: f32 = 50_000.;
const FFT: usize = 512;
const BIN: f32 = RATE / FFT as f32;
const HALF_WIDTH_HZ: f32 = 5_000.;
const TAPS: usize = 65;
const CHANNELS: usize = 3;

fn low_pass(cutoff: f32, rate: f32) -> [f32; TAPS] {
    let mut taps = std::array::from_fn(|i| {
        let x = i as f32 - (TAPS / 2) as f32;
        let window = 0.54 + 0.46 * (TAU * x / (TAPS - 1) as f32).cos();
        let a = TAU * cutoff / rate;
        window * if x == 0. { a } else { (a * x).sin() / x }
    });
    let total: f32 = taps.iter().sum();
    for tap in &mut taps {
        *tap /= total
    }
    taps
}

struct Delay {
    ring: [IQ; 2 * TAPS],
    pos: usize,
}
impl Delay {
    fn new() -> Self {
        Self {
            ring: [(0., 0.); 2 * TAPS],
            pos: 0,
        }
    }
    fn push(&mut self, x: IQ) {
        self.ring[self.pos] = x;
        self.ring[self.pos + TAPS] = x;
        self.pos = (self.pos + 1) % TAPS;
    }
    fn filtered(&self, taps: &[f32; TAPS]) -> IQ {
        let samples = &self.ring[self.pos..self.pos + TAPS];
        let mut sum = (0., 0.);
        for (&(x, y), &w) in samples.iter().zip(taps) {
            sum.0 += x * w;
            sum.1 += y * w;
        }
        sum
    }
}

struct Channel {
    hz: f32,
    delay: Delay,
    mixer: Mixer,
    audio: Audio,
}
impl Channel {
    fn new(hz: f32) -> Self {
        Self {
            hz,
            delay: Delay::new(),
            mixer: Mixer::new(),
            audio: Audio::default(),
        }
    }
}

pub(super) struct WideAm {
    sum: IQ,
    count: usize,
    decimator: Delay,
    anti_alias: [f32; TAPS],
    voice_filter: [f32; TAPS],
    baseband: Vec<IQ>,
    scratch: Vec<IQ>,
    fft: Spectrum<FFT>,
    channels: Vec<Channel>,
}

impl WideAm {
    pub fn new() -> Self {
        Self {
            sum: (0., 0.),
            count: 0,
            decimator: Delay::new(),
            anti_alias: low_pass(18500., 250000.),
            voice_filter: low_pass(3650., RATE),
            baseband: vec![],
            scratch: vec![],
            fft: Spectrum::new(),
            channels: vec![],
        }
    }
    // First reduce the USB stream to 250 kHz, then to 50 kHz with a
    // symmetric FIR. Keep the filter and timing across USB block boundaries.
    fn decimate(&mut self, iq: &[IQ], rate: f32) {
        self.baseband.clear();
        let factor = (rate / 250000.).round() as usize;
        for &(x, y) in iq {
            self.sum.0 += x;
            self.sum.1 += y;
            self.count += 1;
            if self.count.is_multiple_of(factor) {
                self.decimator
                    .push((self.sum.0 / factor as f32, self.sum.1 / factor as f32));
                self.sum = (0., 0.);
                if self.count == factor * 5 {
                    self.count = 0;
                    self.baseband
                        .push(self.decimator.filtered(&self.anti_alias))
                }
            }
        }
    }

    fn carriers(&mut self) -> Vec<(f32, f32, f32)> {
        let data = &self.baseband;
        if data.len() < FFT {
            return vec![];
        }
        self.fft.analyze(&data[(data.len() - FFT) / 2..][..FFT]);
        let p = &self.fft.power;
        // Estimate a local floor, independent of the strong broadcast stations
        // that may be elsewhere in the full capture.
        let mut band = p[FFT / 2 - 150..FFT / 2 + 150].to_vec();
        let floor = db(*band.select_nth_unstable_by(150, f32::total_cmp).1) + 1.6;
        let mut peaks = vec![];
        let radius = (HALF_WIDTH_HZ / BIN).ceil() as usize;
        for i in FFT / 2 - radius..=FFT / 2 + radius {
            // Reject modulation sidebands, including those of an out-of-window
            // transmitter. Allow separate channels on a 5 kHz or wider raster.
            if p[i] <= p[i - 1] || p[i] <= p[i + 1] || p[i - 45..=i + 45].iter().any(|&v| v > p[i])
            {
                continue;
            }
            let level = db(p[i]);
            let snr = level - floor;
            if snr < 11. {
                continue;
            }
            // Allow 10 Hz of Hann peak estimation error at the two edges.
            let (a, b) = (db(p[i - 1]), db(p[i + 1]));
            let frac = 0.5 * (a - b) / (a + b - 2. * level).min(-0.001);
            let hz = (i as f32 - (FFT / 2) as f32 + frac) * BIN;
            if hz.abs() <= HALF_WIDTH_HZ + 10. {
                peaks.push((hz.clamp(-HALF_WIDTH_HZ, HALF_WIDTH_HZ), level, snr))
            }
        }
        peaks.sort_unstable_by(|a, b| b.1.total_cmp(&a.1));
        peaks.truncate(CHANNELS);
        peaks
    }

    pub fn decode(&mut self, iq: &[IQ], rate: f32, c: &Controls, out: &mut Vec<f32>) -> (f32, f32) {
        self.decimate(iq, rate);
        let mut peaks = self.carriers();
        let (_, level, snr) = peaks.first().copied().unwrap_or((0., -130., 0.));
        // With squelch disabled the listener can still hear a weak centre channel.
        if c.sql == 0. && peaks.is_empty() {
            peaks.push((0., -130., 0.))
        }
        out.resize(self.baseband.len(), 0.);
        let mut tracks = Vec::with_capacity(CHANNELS);
        for (hz, _, strength) in peaks {
            let mut ch =
                if let Some(i) = self.channels.iter().position(|x| (x.hz - hz).abs() < 500.) {
                    self.channels.swap_remove(i)
                } else {
                    Channel::new(hz)
                };
            ch.hz = hz;
            tracks.push((ch, strength));
        }
        for ch in self.channels.drain(..) {
            if tracks.len() < CHANNELS && c.sql > 0. && (ch.audio.hold > 0 || ch.audio.gate > 0.001)
            {
                tracks.push((ch, 0.))
            }
        }
        for (mut ch, strength) in tracks {
            let open = ch.audio.open(c, strength);
            if !open && ch.audio.hold == 0 && ch.audio.gate < 0.001 {
                continue;
            }
            self.scratch.clone_from(&self.baseband);
            ch.mixer.translate(&mut self.scratch, ch.hz, RATE);
            for (&z, v) in self.scratch.iter().zip(out.iter_mut()) {
                ch.delay.push(z);
                let raw = mag(ch.delay.filtered(&self.voice_filter)).sqrt();
                *v += ch.audio.output(raw, c, strength, open);
            }
            self.channels.push(ch);
        }
        for sample in out.iter_mut() {
            *sample = sample.clamp(-c.volume, c.volume)
        }
        (level, snr)
    }
}
