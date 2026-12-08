//! עיבוד אותות דיגיטלי (DSP) בזמן אמת עבור «שיחה»:
//! - המרת ערוצים מרובים (Stereo/Multichannel) ל-Mono
//! - דגימה מחדש (Resampling) מכל קצב (48kHz, 44.1kHz, 8kHz Bluetooth Hands-Free) ל-16kHz
//! - ביטול הד אקוסטי (WebRTC AEC3), סינון רעשים (NS), בקרת עוצמה (AGC2) ו-High-Pass Filter דרך `sonora`
//! - גלאי דיבור קל (VAD) וחלוקה למסגרות של 20ms (320 דגימות PCM16)

use sonora::config::{EchoCanceller, GainController2, HighPassFilter, NoiseSuppression};
use sonora::{AudioProcessing, Config, StreamConfig};

pub const TARGET_SAMPLE_RATE_HZ: u32 = 16_000;
pub const WEBRTC_BLOCK_MS: usize = 10;
pub const WEBRTC_BLOCK_SAMPLES: usize =
    (TARGET_SAMPLE_RATE_HZ as usize * WEBRTC_BLOCK_MS) / 1000; // 160 samples (10ms @ 16kHz)
pub const FRAME_DURATION_MS: u32 = 20;
pub const SAMPLES_PER_FRAME: usize =
    (TARGET_SAMPLE_RATE_HZ as usize * FRAME_DURATION_MS as usize) / 1000; // 320 samples (20ms @ 16kHz)

/// המרת דגימות Float32 בטווח [-1.0, 1.0] ל-PCM16 mono בטוח מפני גזירה (clipping)
pub fn float32_to_pcm16(samples: &[f32]) -> Vec<i16> {
    samples
        .iter()
        .map(|&s| {
            let clamped = s.clamp(-1.0, 1.0);
            if clamped < 0.0 {
                (clamped * 32768.0) as i16
            } else {
                (clamped * 32767.0) as i16
            }
        })
        .collect()
}

/// ערבוב רב-ערוצי (Interleaved Stereo / Multichannel) לערוץ Mono יחיד
pub fn downmix_interleaved_to_mono_i16(interleaved: &[i16], channels: u16) -> Vec<i16> {
    let ch = channels.max(1) as usize;
    if ch == 1 {
        return interleaved.to_vec();
    }
    let frame_count = interleaved.len() / ch;
    let mut mono = Vec::with_capacity(frame_count);
    for frame in interleaved.chunks_exact(ch) {
        let sum: i32 = frame.iter().map(|&s| s as i32).sum();
        mono.push((sum / ch as i32) as i16);
    }
    mono
}

/// דגימה מחדש ליניארית מהירה מכל קצב מקור (כולל 48kHz, 44.1kHz ו-8kHz Bluetooth Hands-Free) ל-16kHz
pub fn resample_mono_i16(input: &[i16], src_rate_hz: u32, dst_rate_hz: u32) -> Vec<i16> {
    if input.is_empty() || src_rate_hz == 0 || dst_rate_hz == 0 {
        return Vec::new();
    }
    if src_rate_hz == dst_rate_hz {
        return input.to_vec();
    }
    // אופטימיזציה מהירה ליחס שלם 48kHz -> 16kHz (מיצוע אנטי-אליאסינג 3:1)
    if src_rate_hz == 48_000 && dst_rate_hz == 16_000 {
        let mut out = Vec::with_capacity(input.len() / 3);
        for tri in input.chunks_exact(3) {
            let avg = (tri[0] as i32 + tri[1] as i32 + tri[2] as i32) / 3;
            out.push(avg as i16);
        }
        return out;
    }

    let ratio = src_rate_hz as f64 / dst_rate_hz as f64;
    let out_len = ((input.len() as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    let last_idx = input.len() - 1;

    for i in 0..out_len {
        let src_pos = (i as f64) * ratio;
        let idx0 = (src_pos.floor() as usize).min(last_idx);
        let idx1 = (idx0 + 1).min(last_idx);
        let frac = src_pos - (idx0 as f64);
        let s0 = input[idx0] as f64;
        let s1 = input[idx1] as f64;
        let interp = s0 + (s1 - s0) * frac;
        out.push(interp.round().clamp(-32768.0, 32767.0) as i16);
    }
    out
}

/// חישוב אנרגיית RMS מנורמלת בטווח [0.0, 1.0] וגלאי דיבור קל (VAD)
pub fn compute_rms_and_vad(pcm16: &[i16], vad_rms_threshold: f32) -> (f32, bool) {
    if pcm16.is_empty() {
        return (0.0, false);
    }
    let sum_sq: f64 = pcm16
        .iter()
        .map(|&s| {
            let norm = (s as f64) / 32768.0;
            norm * norm
        })
        .sum();
    let rms = (sum_sq / (pcm16.len() as f64)).sqrt() as f32;
    (rms, rms >= vad_rms_threshold)
}

/// צינור עיבוד דו-ערוצי מבוסס WebRTC AEC3 (`sonora`) ב-16kHz Mono:
/// מזין את שמע המערכת (לקוח / `them`) כ-Render Reference ומנקה את ההד מערוץ המיקרופון (נציג / `me`).
pub struct DualChannelAecPipeline {
    apm: AudioProcessing,
    aec_enabled: bool,
    mic_pending: Vec<i16>,
    sys_pending: Vec<i16>,
}

#[derive(Debug, Clone)]
pub struct Processed20msPair {
    /// ערוץ המיקרופון הנקי מהד ("אני" / `me`) — 320 דגימות PCM16 (20ms @ 16kHz)
    pub me_pcm16: Vec<i16>,
    /// ערוץ שמע המערכת ("לקוח" / `them`) — 320 דגימות PCM16 (20ms @ 16kHz)
    pub them_pcm16: Vec<i16>,
    pub me_rms: f32,
    pub me_has_speech: bool,
    pub them_rms: f32,
    pub them_has_speech: bool,
}

impl DualChannelAecPipeline {
    pub fn new(aec_enabled: bool, stream_delay_ms: i32) -> Self {
        let config = Config {
            high_pass_filter: Some(HighPassFilter::default()),
            echo_canceller: if aec_enabled {
                Some(EchoCanceller::default())
            } else {
                None
            },
            noise_suppression: Some(NoiseSuppression::default()),
            gain_controller2: Some(GainController2::default()),
            ..Config::default()
        };

        let stream_cfg = StreamConfig::new(TARGET_SAMPLE_RATE_HZ, 1);
        let mut apm = AudioProcessing::builder()
            .config(config)
            .capture_config(stream_cfg)
            .render_config(stream_cfg)
            .build();

        let _ = apm.set_stream_delay_ms(stream_delay_ms.clamp(0, 300));

        Self {
            apm,
            aec_enabled,
            mic_pending: Vec::with_capacity(SAMPLES_PER_FRAME * 2),
            sys_pending: Vec::with_capacity(SAMPLES_PER_FRAME * 2),
        }
    }

    pub fn is_aec_enabled(&self) -> bool {
        self.aec_enabled
    }

    /// הזנת דגימות 16kHz Mono משני הערוצים וקבלת מסגרות 20ms (320 דגימות) מסונכרנות ונקיות מהד
    pub fn push_16k_mono(&mut self, mic_16k: &[i16], sys_16k: &[i16]) -> Vec<Processed20msPair> {
        self.mic_pending.extend_from_slice(mic_16k);
        self.sys_pending.extend_from_slice(sys_16k);

        let available_pairs =
            (self.mic_pending.len().min(self.sys_pending.len())) / SAMPLES_PER_FRAME;
        let mut out = Vec::with_capacity(available_pairs);

        for _ in 0..available_pairs {
            let sys_20ms: Vec<i16> = self.sys_pending.drain(0..SAMPLES_PER_FRAME).collect();
            let mic_20ms: Vec<i16> = self.mic_pending.drain(0..SAMPLES_PER_FRAME).collect();

            let mut clean_mic_20ms = vec![0i16; SAMPLES_PER_FRAME];
            let mut render_scratch = [0i16; WEBRTC_BLOCK_SAMPLES];

            // עיבוד בשני בלוקים של 10ms (160 דגימות) כפי שדורש מנוע WebRTC AEC3
            for sub in 0..2 {
                let start = sub * WEBRTC_BLOCK_SAMPLES;
                let end = start + WEBRTC_BLOCK_SAMPLES;
                let sys_10ms = &sys_20ms[start..end];
                let mic_10ms = &mic_20ms[start..end];
                let dst_10ms = &mut clean_mic_20ms[start..end];

                let _ = self.apm.process_render_i16(sys_10ms, &mut render_scratch);
                if self.apm.process_capture_i16(mic_10ms, dst_10ms).is_err() {
                    dst_10ms.copy_from_slice(mic_10ms);
                }
            }

            let (me_rms, me_has_speech) = compute_rms_and_vad(&clean_mic_20ms, 0.015);
            let (them_rms, them_has_speech) = compute_rms_and_vad(&sys_20ms, 0.015);

            out.push(Processed20msPair {
                me_pcm16: clean_mic_20ms,
                them_pcm16: sys_20ms,
                me_rms,
                me_has_speech,
                them_rms,
                them_has_speech,
            });
        }

        out
    }
}
