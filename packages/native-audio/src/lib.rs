//! מודול לכידת השמע הנייטיבי של «שיחה» (`@shicha/native-audio`, שלב 2):
//! חושף ל-Node.js / Electron דרך `napi-rs` לכידת שני ערוצים (`me` / `them`) ב-16kHz PCM16 Mono,
//! ביטול הד אקוסטי WebRTC AEC3 (`sonora`), ניטור החלפת התקנים ובדיקות הרשאות מערכת הפעלה.

pub mod capture;
pub mod dsp;

use std::sync::Mutex;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;

pub use capture::{
    check_windows_comm_render_mismatch, enumerate_audio_endpoints, inspect_os_permissions,
    AudioEndpointSummary, EmittedAudioFrame, EmittedDeviceChange, LiveDualCaptureSession,
    NativeStartConfig, OsPermissionSnapshot,
};
pub use dsp::{
    compute_rms_and_vad, downmix_interleaved_to_mono_i16, float32_to_pcm16, resample_mono_i16,
    DualChannelAecPipeline, FRAME_DURATION_MS, SAMPLES_PER_FRAME, TARGET_SAMPLE_RATE_HZ,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureBackendStrategy {
    /// Windows 10 Build >= 20348 & Windows 11: Per-process WASAPI loopback
    WindowsProcessLoopback,
    /// Windows 10 Build < 20348 fallback: Default render device WASAPI loopback
    WindowsDeviceLoopback,
    /// macOS 14.4+: Core Audio Process Tap (NSAudioCaptureUsageDescription)
    MacCoreAudioProcessTap,
    /// macOS 13.0..=14.3: ScreenCaptureKit audio-only stream
    MacScreenCaptureKit,
    /// Fallback Mock / PipeWire backend for headless CI or Linux dev
    MockLoopback,
}

/// בחירת אסטרטגיית לכידה לפי מערכת הפעלה וגרסת Build מאומתת (ראו docs/VERIFICATION.md V-01, V-02)
pub fn select_capture_strategy(
    os: &str,
    major: u32,
    minor: u32,
    build: u32,
) -> CaptureBackendStrategy {
    match os {
        "windows" | "win32" => {
            if build >= 20348 {
                CaptureBackendStrategy::WindowsProcessLoopback
            } else {
                CaptureBackendStrategy::WindowsDeviceLoopback
            }
        }
        "macos" | "darwin" => {
            if major > 14 || (major == 14 && minor >= 4) {
                CaptureBackendStrategy::MacCoreAudioProcessTap
            } else {
                CaptureBackendStrategy::MacScreenCaptureKit
            }
        }
        _ => CaptureBackendStrategy::MockLoopback,
    }
}

// ============================================================================
// N-API Exports for Node.js / Electron
// ============================================================================

#[napi(object)]
pub struct JsAudioStartOptions {
    pub mic: bool,
    pub system: bool,
    pub target_process_pid: Option<u32>,
    pub output_device_id: Option<String>,
    pub input_device_id: Option<String>,
    pub aec_enabled: Option<bool>,
    pub stream_delay_ms: Option<i32>,
}

#[napi(object)]
pub struct JsAudioFrameEvent {
    pub channel: String,
    pub pcm16_bytes: Buffer,
    pub rms: f64,
    pub has_speech: bool,
    pub sample_rate_hz: u32,
}

#[napi(object)]
pub struct JsDeviceChangeEvent {
    pub kind: String,
    pub device_id: String,
    pub recovered_within_sla: bool,
}

#[napi(object)]
pub struct JsPermissionReport {
    pub os: String,
    pub microphone: String,
    pub system_audio: String,
    pub screen_recording: String,
    pub requires_relaunch: bool,
}

#[napi(object)]
pub struct JsAudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub direction: String,
    pub is_default: bool,
}

#[napi]
pub fn select_capture_strategy_name(os: String, major: u32, minor: u32, build: u32) -> String {
    format!("{:?}", select_capture_strategy(&os, major, minor, build))
}

#[napi]
pub fn get_audio_permissions(prompt_user: Option<bool>) -> Result<JsPermissionReport> {
    let snap = inspect_os_permissions(prompt_user.unwrap_or(false)).map_err(Error::from_reason)?;
    Ok(JsPermissionReport {
        os: snap.os,
        microphone: snap.microphone,
        system_audio: snap.system_audio,
        screen_recording: snap.screen_recording,
        requires_relaunch: snap.requires_relaunch,
    })
}

#[napi]
pub fn list_audio_devices() -> Result<Vec<JsAudioDeviceInfo>> {
    let endpoints = enumerate_audio_endpoints().map_err(Error::from_reason)?;
    Ok(endpoints
        .into_iter()
        .map(|ep| JsAudioDeviceInfo {
            id: ep.id,
            name: ep.name,
            direction: ep.direction,
            is_default: ep.is_default,
        })
        .collect())
}

/// הרצת מנוע WebRTC AEC3 האמיתי (ב-Rust) על באפרים של PCM16 16kHz Mono —
/// מאפשר בדיקות אוטומטיות ואינטגרציה של ביטול ההד (AC-10) גם בסביבות CI ללא כרטיס קול פיזי!
#[napi]
pub fn process_offline_aec_pcm16(
    mic_pcm16_le: Buffer,
    system_pcm16_le: Buffer,
    stream_delay_ms: Option<i32>,
) -> Result<Buffer> {
    if mic_pcm16_le.len() % 2 != 0 || system_pcm16_le.len() % 2 != 0 {
        return Err(Error::from_reason(
            "PCM16 buffers must have an even byte length",
        ));
    }

    let mic_samples: Vec<i16> = mic_pcm16_le
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]))
        .collect();
    let sys_samples: Vec<i16> = system_pcm16_le
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]))
        .collect();

    let mut pipeline = DualChannelAecPipeline::new(true, stream_delay_ms.unwrap_or(0));
    let pairs = pipeline.push_16k_mono(&mic_samples, &sys_samples);

    let mut clean_bytes = Vec::with_capacity(pairs.len() * SAMPLES_PER_FRAME * 2);
    for pair in pairs {
        for sample in pair.me_pcm16 {
            clean_bytes.extend_from_slice(&sample.to_le_bytes());
        }
    }

    Ok(Buffer::from(clean_bytes))
}

#[napi]
pub struct NativeAudioEngine {
    session: Mutex<Option<LiveDualCaptureSession>>,
}

#[napi]
impl NativeAudioEngine {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    #[napi]
    pub fn is_running(&self) -> bool {
        self.session
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.is_running()))
            .unwrap_or(false)
    }

    #[napi]
    pub fn start(
        &self,
        options: JsAudioStartOptions,
        on_frame: ThreadsafeFunction<JsAudioFrameEvent, (), JsAudioFrameEvent, Status, false>,
        on_device_change: ThreadsafeFunction<
            JsDeviceChangeEvent,
            (),
            JsDeviceChangeEvent,
            Status,
            false,
        >,
    ) -> Result<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| Error::from_reason("NativeAudioEngine mutex poisoned"))?;

        if let Some(existing) = guard.take() {
            existing.stop();
        }

        let cfg = NativeStartConfig {
            mic: options.mic,
            system: options.system,
            target_process_pid: options.target_process_pid,
            output_device_id: options.output_device_id,
            input_device_id: options.input_device_id,
            aec_enabled: options.aec_enabled.unwrap_or(true),
            stream_delay_ms: options.stream_delay_ms.unwrap_or(20),
        };

        let live = LiveDualCaptureSession::start(
            cfg,
            move |frame: EmittedAudioFrame| {
                let ev = JsAudioFrameEvent {
                    channel: frame.channel,
                    pcm16_bytes: Buffer::from(frame.pcm16_le_bytes),
                    rms: frame.rms as f64,
                    has_speech: frame.has_speech,
                    sample_rate_hz: frame.sample_rate_hz,
                };
                let _ = on_frame.call(ev, ThreadsafeFunctionCallMode::NonBlocking);
            },
            move |change: EmittedDeviceChange| {
                let ev = JsDeviceChangeEvent {
                    kind: change.kind,
                    device_id: change.device_id,
                    recovered_within_sla: change.recovered_within_sla,
                };
                let _ = on_device_change.call(ev, ThreadsafeFunctionCallMode::NonBlocking);
            },
        )
        .map_err(Error::from_reason)?;

        *guard = Some(live);
        Ok(())
    }

    #[napi]
    pub fn stop(&self) -> Result<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| Error::from_reason("NativeAudioEngine mutex poisoned"))?;
        if let Some(existing) = guard.take() {
            existing.stop();
        }
        Ok(())
    }
}

impl Default for NativeAudioEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;

    #[test]
    fn selects_windows_process_loopback_from_build_20348() {
        assert_eq!(
            select_capture_strategy("windows", 10, 0, 22631),
            CaptureBackendStrategy::WindowsProcessLoopback
        );
        assert_eq!(
            select_capture_strategy("windows", 10, 0, 19045),
            CaptureBackendStrategy::WindowsDeviceLoopback
        );
    }

    #[test]
    fn selects_macos_core_audio_tap_from_14_4() {
        assert_eq!(
            select_capture_strategy("macos", 15, 1, 0),
            CaptureBackendStrategy::MacCoreAudioProcessTap
        );
        assert_eq!(
            select_capture_strategy("macos", 14, 4, 0),
            CaptureBackendStrategy::MacCoreAudioProcessTap
        );
        assert_eq!(
            select_capture_strategy("macos", 14, 3, 0),
            CaptureBackendStrategy::MacScreenCaptureKit
        );
        assert_eq!(
            select_capture_strategy("macos", 13, 6, 0),
            CaptureBackendStrategy::MacScreenCaptureKit
        );
    }

    #[test]
    fn resamples_48khz_stereo_and_8khz_bluetooth_to_16khz_mono() {
        // Stereo 48kHz (960 samples/ch = 20ms) -> downmix -> resample 16kHz = 320 samples
        let stereo_48k: Vec<i16> = (0..960)
            .flat_map(|i| {
                let s = ((2.0 * PI * 440.0 * (i as f64) / 48_000.0).sin() * 12000.0) as i16;
                [s, s]
            })
            .collect();
        let mono_48k = downmix_interleaved_to_mono_i16(&stereo_48k, 2);
        assert_eq!(mono_48k.len(), 960);
        let mono_16k = resample_mono_i16(&mono_48k, 48_000, 16_000);
        assert_eq!(mono_16k.len(), SAMPLES_PER_FRAME);

        // Bluetooth Hands-Free 8kHz (160 samples = 20ms) -> upsample 16kHz = 320 samples
        let bt_8k: Vec<i16> = (0..160)
            .map(|i| ((2.0 * PI * 300.0 * (i as f64) / 8_000.0).sin() * 10000.0) as i16)
            .collect();
        let bt_16k = resample_mono_i16(&bt_8k, 8_000, 16_000);
        assert_eq!(bt_16k.len(), SAMPLES_PER_FRAME);
    }

    #[test]
    fn webrtc_aec3_cancels_speakerphone_echo_above_95_percent_ac10() {
        // סימולציית נציג ברמקולים (AC-10):
        // ערוץ הלקוח (them) מנגן אות דיבור מורכב במשך 3 שניות (48,000 דגימות ב-16kHz),
        // והמיקרופון (me) קולט הד אקוסטי מושהה (20ms = 320 דגימות) בעוצמה 45%.
        let total_samples = 16_000 * 3;
        let delay_samples = 320usize; // 20ms acoustic path delay

        let customer_signal: Vec<i16> = (0..total_samples)
            .map(|n| {
                let t = n as f64 / 16_000.0;
                // מעטפת הברות דיבור + מספר הרמוניות תדר קול אנושי
                let envelope = (2.0 * PI * 3.0 * t).sin().abs();
                let voice = 0.55 * (2.0 * PI * 210.0 * t).sin()
                    + 0.30 * (2.0 * PI * 420.0 * t).sin()
                    + 0.15 * (2.0 * PI * 780.0 * t).sin();
                (envelope * voice * 16_000.0) as i16
            })
            .collect();

        let mut mic_with_echo = vec![0i16; total_samples];
        for n in delay_samples..total_samples {
            mic_with_echo[n] = ((customer_signal[n - delay_samples] as f64) * 0.45) as i16;
        }

        let mut pipeline = DualChannelAecPipeline::new(true, 20);
        let pairs = pipeline.push_16k_mono(&mic_with_echo, &customer_signal);
        assert_eq!(pairs.len(), 150); // 150 frames * 20ms = 3.0s

        // בודקים את המחצית השנייה (אחרי התכנסות הפילטר האדפטיבי של WebRTC AEC3):
        let steady_start_frame = 60;
        let mut raw_echo_energy = 0.0f64;
        let mut residual_energy = 0.0f64;
        let mut non_speech_frames = 0usize;
        let steady_frames = &pairs[steady_start_frame..];

        for (idx, pair) in steady_frames.iter().enumerate() {
            let sample_offset = (steady_start_frame + idx) * SAMPLES_PER_FRAME;
            let raw_slice = &mic_with_echo[sample_offset..sample_offset + SAMPLES_PER_FRAME];
            raw_echo_energy += raw_slice
                .iter()
                .map(|&s| (s as f64) * (s as f64))
                .sum::<f64>();
            residual_energy += pair
                .me_pcm16
                .iter()
                .map(|&s| (s as f64) * (s as f64))
                .sum::<f64>();
            if !pair.me_has_speech {
                non_speech_frames += 1;
            }
        }

        let suppression_ratio = 1.0 - (residual_energy / raw_echo_energy);
        assert!(
            suppression_ratio >= 0.95,
            "Expected >= 95% echo energy suppression (AC-10), got {:.2}%",
            suppression_ratio * 100.0
        );
        let silence_gate_ratio = (non_speech_frames as f64) / (steady_frames.len() as f64);
        assert!(
            silence_gate_ratio >= 0.95,
            "Expected >= 95% of echo-only frames to not trigger rep VAD (AC-10), got {:.2}%",
            silence_gate_ratio * 100.0
        );
    }
}
