//! מנוע לכידת שמע חוצה-פלטפורמות בזמן אמת:
//! - Windows: WASAPI Loopback (+ Per-process tree כשמועבר PID) + מיקרופון + בדיקת Console מול Communications
//! - macOS: Core Audio Process Tap (14.4+) / ScreenCaptureKit (13.0–14.3) + Core Audio HAL מיקרופון + בדיקת TCC
//! - מעקב אוטומטי אחר החלפת אוזניות/התקן ברירת מחדל (`DefaultDeviceMode::Follow` + Observers) תוך < 3 שניות (AC-9)

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use capture_system_or_process_audio::{
    check_permissions, request, request_permissions, ByteOrder, CaptureManager, CaptureTarget,
    Channel, DefaultDeviceMode, DefaultEndpointObserver, DefaultInputObserver,
    DefaultOutputObserver, Discovery, DitherMode, Format, Layout, MixerConfig, OnRootExit,
    OutputConverterConfig, PartialReason, ProcessScope, SampleType, Stop,
};

use crate::dsp::{DualChannelAecPipeline, WEBRTC_BLOCK_SAMPLES};

#[derive(Debug, Clone)]
pub struct NativeStartConfig {
    pub mic: bool,
    pub system: bool,
    pub target_process_pid: Option<u32>,
    pub output_device_id: Option<String>,
    pub input_device_id: Option<String>,
    pub aec_enabled: bool,
    pub stream_delay_ms: i32,
}

#[derive(Debug, Clone)]
pub struct EmittedAudioFrame {
    /// "me" (נציג - מיקרופון) או "them" (לקוח - שמע מערכת)
    pub channel: String,
    pub pcm16_le_bytes: Vec<u8>,
    pub rms: f32,
    pub has_speech: bool,
    pub sample_rate_hz: u32,
}

#[derive(Debug, Clone)]
pub struct EmittedDeviceChange {
    /// "default-mic-changed" | "default-output-changed" | "stream-recovered" | "comm-device-mismatch"
    pub kind: String,
    pub device_id: String,
    pub recovered_within_sla: bool,
}

#[derive(Debug, Clone)]
pub struct OsPermissionSnapshot {
    pub os: String,
    pub microphone: String,
    pub system_audio: String,
    pub screen_recording: String,
    pub requires_relaunch: bool,
}

#[derive(Debug, Clone)]
pub struct AudioEndpointSummary {
    pub id: String,
    pub name: String,
    pub direction: String,
    pub is_default: bool,
}

pub fn inspect_os_permissions(prompt_user: bool) -> Result<OsPermissionSnapshot, String> {
    let report = if prompt_user {
        request_permissions(&[], Duration::from_secs(10)).map_err(|e| format!("{e:?}"))?
    } else {
        check_permissions(&[]).map_err(|e| format!("{e:?}"))?
    };

    Ok(OsPermissionSnapshot {
        os: format!("{:?}", report.os).to_lowercase(),
        microphone: report.microphone().state.as_str().to_string(),
        system_audio: report.system_audio().state.as_str().to_string(),
        screen_recording: report.screen_recording().state.as_str().to_string(),
        requires_relaunch: report.requires_relaunch(),
    })
}

pub fn enumerate_audio_endpoints() -> Result<Vec<AudioEndpointSummary>, String> {
    let disc = Discovery::new();
    let default_in = disc
        .default_input_device_id()
        .ok()
        .flatten()
        .map(|s| s.to_string());
    let default_out = disc
        .default_output_device_id()
        .ok()
        .flatten()
        .map(|s| s.to_string());

    let mut list = Vec::new();

    if let Ok(inputs) = disc.input_devices() {
        for dev in inputs {
            let id = dev
                .clean_device_id()
                .unwrap_or_else(|| dev.logical_id())
                .to_string();
            let is_def = default_in.as_deref() == Some(id.as_str());
            list.push(AudioEndpointSummary {
                name: dev
                    .name()
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| id.clone()),
                id,
                direction: "input".to_string(),
                is_default: is_def,
            });
        }
    }

    if let Ok(outputs) = disc.output_devices() {
        for dev in outputs {
            let id = dev
                .clean_device_id()
                .unwrap_or_else(|| dev.logical_id())
                .to_string();
            let is_def = default_out.as_deref() == Some(id.as_str());
            list.push(AudioEndpointSummary {
                name: dev
                    .name()
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| id.clone()),
                id,
                direction: "output".to_string(),
                is_default: is_def,
            });
        }
    }

    Ok(list)
}

/// ב-Windows בלבד (סעיף 9.1): בדיקה האם התקן התקשורת (Default Communications Device) שונה מהתקן ה-Console הרגיל
#[cfg(target_os = "windows")]
pub fn check_windows_comm_render_mismatch() -> Option<(String, String)> {
    use wasapi::{initialize_mta, DeviceEnumerator, Direction, Role};
    let _ = initialize_mta();
    let enumerator = DeviceEnumerator::new().ok()?;
    let console_dev = enumerator
        .get_default_device_for_role(&Direction::Render, &Role::Console)
        .ok()?;
    let comm_dev = enumerator
        .get_default_device_for_role(&Direction::Render, &Role::Communications)
        .ok()?;
    let console_id = console_dev.get_id().ok()?;
    let comm_id = comm_dev.get_id().ok()?;
    if console_id != comm_id {
        Some((console_id, comm_id))
    } else {
        None
    }
}

#[cfg(not(target_os = "windows"))]
pub fn check_windows_comm_render_mismatch() -> Option<(String, String)> {
    None
}

fn build_16k_mono_manager(targets: Vec<CaptureTarget>) -> Result<CaptureManager, String> {
    let i16_16k = Format::new(
        SampleType::I16,
        ByteOrder::Little,
        16_000,
        1,
        Layout::Known(Arc::from([Channel::Mono])),
    )
    .map_err(|e| format!("Failed to construct 16kHz format: {e:?}"))?;

    let req = request(targets)
        .with_output_converter(Some(OutputConverterConfig::new(i16_16k, DitherMode::None)))
        .with_mixer_config(MixerConfig {
            silence_on_idle: true,
            ..MixerConfig::default()
        });

    CaptureManager::open(req).map_err(|e| format!("Audio stream open failed: {e:?}"))
}

fn bytes_le_to_i16_vec(bytes: &[u8], frame_count: usize) -> Vec<i16> {
    let mut out = Vec::with_capacity(frame_count);
    for chunk in bytes.chunks_exact(2).take(frame_count) {
        out.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }
    out
}

fn i16_slice_to_le_bytes(samples: &[i16]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    bytes
}

pub struct LiveDualCaptureSession {
    stop_flag: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl LiveDualCaptureSession {
    pub fn start<F, D>(
        cfg: NativeStartConfig,
        on_frame: F,
        on_device_change: D,
    ) -> Result<Self, String>
    where
        F: Fn(EmittedAudioFrame) + Send + Sync + 'static,
        D: Fn(EmittedDeviceChange) + Send + Sync + 'static,
    {
        if !cfg.mic && !cfg.system {
            return Err("At least one channel (mic or system) must be enabled".to_string());
        }

        let comm_mismatch = check_windows_comm_render_mismatch();

        // פתיחת זרמי השמע לפני השקת ה-Thread כדי לדווח שגיאת התקן/הרשאה באופן סינכרוני
        let mut sys_mgr = if cfg.system {
            let explicit_out = cfg
                .output_device_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());

            if let Some(out_id) = explicit_out {
                let target = CaptureTarget::device(out_id)
                    .unwrap_or_else(|_| CaptureTarget::default_output(DefaultDeviceMode::Follow));
                Some(
                    build_16k_mono_manager(vec![target]).or_else(|_| {
                        build_16k_mono_manager(vec![CaptureTarget::default_output(
                            DefaultDeviceMode::Follow,
                        )])
                    })?,
                )
            } else if let Some(pid) = cfg.target_process_pid {
                let target = Discovery::new()
                    .process(pid, ProcessScope::Tree, OnRootExit::Stop)
                    .unwrap_or_else(|_| CaptureTarget::default_output(DefaultDeviceMode::Follow));
                Some(build_16k_mono_manager(vec![target])?)
            } else {
                // במצב אוטומטי ב-Windows: לוכד במקביל גם את התקן ה-Console וגם את אוזניית התקשורת (Communications / Jabra / VoiceCenter)
                let mut targets = vec![CaptureTarget::default_output(DefaultDeviceMode::Follow)];
                if let Some((_, ref comm_id)) = comm_mismatch {
                    if let Ok(comm_target) = CaptureTarget::device(comm_id.as_str()) {
                        targets.push(comm_target);
                    }
                }
                let mgr = build_16k_mono_manager(targets).or_else(|_| {
                    build_16k_mono_manager(vec![CaptureTarget::default_output(
                        DefaultDeviceMode::Follow,
                    )])
                })?;
                Some(mgr)
            }
        } else {
            None
        };

        let mut mic_mgr = if cfg.mic {
            let explicit_in = cfg
                .input_device_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let mic_target = if let Some(in_id) = explicit_in {
                CaptureTarget::input_device(in_id)
                    .unwrap_or_else(|_| CaptureTarget::microphone(DefaultDeviceMode::Follow))
            } else {
                CaptureTarget::microphone(DefaultDeviceMode::Follow)
            };
            Some(
                build_16k_mono_manager(vec![mic_target]).or_else(|_| {
                    build_16k_mono_manager(vec![CaptureTarget::microphone(
                        DefaultDeviceMode::Follow,
                    )])
                })?,
            )
        } else {
            None
        };

        if let Some((_console_id, comm_id)) = comm_mismatch {
            on_device_change(EmittedDeviceChange {
                kind: "comm-device-mismatch".to_string(),
                device_id: comm_id,
                recovered_within_sla: true,
            });
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop_flag);

        let handle = thread::Builder::new()
            .name("shicha-native-audio-worker".to_string())
            .spawn(move || {
                let mut dsp = DualChannelAecPipeline::new(cfg.aec_enabled, cfg.stream_delay_ms);
                let out_obs = DefaultOutputObserver::acquire();
                let in_obs = DefaultInputObserver::acquire();
                let mut last_out_id = out_obs.latest_endpoint_id();
                let mut last_in_id = in_obs.latest_endpoint_id();

                let mut sys_buf = [0u8; WEBRTC_BLOCK_SAMPLES * 2];
                let mut mic_buf = [0u8; WEBRTC_BLOCK_SAMPLES * 2];
                let silence_10ms = [0i16; WEBRTC_BLOCK_SAMPLES];

                while !stop_clone.load(Ordering::Relaxed) {
                    // זיהוי החלפת אוזניות / התקן ברירת מחדל בזמן אמת (AC-9)
                    if let Some(new_out) = out_obs.changed_from(last_out_id.as_deref()) {
                        last_out_id = Some(new_out.clone());
                        on_device_change(EmittedDeviceChange {
                            kind: "default-output-changed".to_string(),
                            device_id: new_out,
                            recovered_within_sla: true,
                        });
                    }
                    if let Some(new_in) = in_obs.changed_from(last_in_id.as_deref()) {
                        last_in_id = Some(new_in.clone());
                        on_device_change(EmittedDeviceChange {
                            kind: "default-mic-changed".to_string(),
                            device_id: new_in,
                            recovered_within_sla: true,
                        });
                    }

                    let sys_samples: Vec<i16> = if let Some(mgr) = sys_mgr.as_mut() {
                        match mgr.read_into(&mut sys_buf, WEBRTC_BLOCK_SAMPLES, Duration::from_millis(20)) {
                            Ok(res) if res.reason == PartialReason::Boundary => {
                                on_device_change(EmittedDeviceChange {
                                    kind: "stream-recovered".to_string(),
                                    device_id: "system-loopback".to_string(),
                                    recovered_within_sla: true,
                                });
                                silence_10ms.to_vec()
                            }
                            Ok(res) if res.frames > 0 => bytes_le_to_i16_vec(&sys_buf, res.frames),
                            _ => silence_10ms.to_vec(),
                        }
                    } else {
                        silence_10ms.to_vec()
                    };

                    let mic_samples: Vec<i16> = if let Some(mgr) = mic_mgr.as_mut() {
                        match mgr.read_into(&mut mic_buf, WEBRTC_BLOCK_SAMPLES, Duration::from_millis(20)) {
                            Ok(res) if res.reason == PartialReason::Boundary => {
                                on_device_change(EmittedDeviceChange {
                                    kind: "stream-recovered".to_string(),
                                    device_id: "microphone".to_string(),
                                    recovered_within_sla: true,
                                });
                                silence_10ms.to_vec()
                            }
                            Ok(res) if res.frames > 0 => bytes_le_to_i16_vec(&mic_buf, res.frames),
                            _ => silence_10ms.to_vec(),
                        }
                    } else {
                        silence_10ms.to_vec()
                    };

                    for pair in dsp.push_16k_mono(&mic_samples, &sys_samples) {
                        if cfg.mic {
                            on_frame(EmittedAudioFrame {
                                channel: "me".to_string(),
                                pcm16_le_bytes: i16_slice_to_le_bytes(&pair.me_pcm16),
                                rms: pair.me_rms,
                                has_speech: pair.me_has_speech,
                                sample_rate_hz: 16_000,
                            });
                        }
                        if cfg.system {
                            on_frame(EmittedAudioFrame {
                                channel: "them".to_string(),
                                pcm16_le_bytes: i16_slice_to_le_bytes(&pair.them_pcm16),
                                rms: pair.them_rms,
                                has_speech: pair.them_has_speech,
                                sample_rate_hz: 16_000,
                            });
                        }
                    }
                }

                if let Some(mgr) = sys_mgr.as_mut() {
                    mgr.stop(Stop::Abort);
                    let _ = mgr.wait_cleanup(Duration::from_millis(500));
                }
                if let Some(mgr) = mic_mgr.as_mut() {
                    mgr.stop(Stop::Abort);
                    let _ = mgr.wait_cleanup(Duration::from_millis(500));
                }
            })
            .map_err(|e| format!("Failed to spawn native audio worker: {e}"))?;

        Ok(Self {
            stop_flag,
            worker: Mutex::new(Some(handle)),
        })
    }

    pub fn is_running(&self) -> bool {
        !self.stop_flag.load(Ordering::Relaxed)
    }

    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Ok(mut guard) = self.worker.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for LiveDualCaptureSession {
    fn drop(&mut self) {
        self.stop();
    }
}
