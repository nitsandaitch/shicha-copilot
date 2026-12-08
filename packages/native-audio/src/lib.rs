//! שלד מודול השמע הנייטיבי של «שיחה» (שלב 0 — יורחב למימוש מלא ב-napi-rs בשלב 2).
//! אחראי על לכידת שני ערוצים (מיקרופון = נציג, שמע מערכת = לקוח), AEC ודגימה ל-16kHz PCM16.

pub const TARGET_SAMPLE_RATE_HZ: u32 = 16_000;
pub const FRAME_DURATION_MS: u32 = 20;
pub const SAMPLES_PER_FRAME: usize = (TARGET_SAMPLE_RATE_HZ as usize * FRAME_DURATION_MS as usize) / 1000;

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
    /// Fallback Mock backend for headless CI / unsupported OS in MVP
    MockLoopback,
}

/// בחירת אסטרטגיית לכידה לפי מערכת הפעלה וגרסת Build מאומתת (ראו docs/VERIFICATION.md V-01, V-02)
pub fn select_capture_strategy(os: &str, major: u32, minor: u32, build: u32) -> CaptureBackendStrategy {
    match os {
        "windows" => {
            if build >= 20348 {
                CaptureBackendStrategy::WindowsProcessLoopback
            } else {
                CaptureBackendStrategy::WindowsDeviceLoopback
            }
        }
        "macos" => {
            if major > 14 || (major == 14 && minor >= 4) {
                CaptureBackendStrategy::MacCoreAudioProcessTap
            } else {
                CaptureBackendStrategy::MacScreenCaptureKit
            }
        }
        _ => CaptureBackendStrategy::MockLoopback,
    }
}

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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn converts_float32_frames_to_clamped_pcm16() {
        assert_eq!(SAMPLES_PER_FRAME, 320);
        let pcm = float32_to_pcm16(&[-1.5, -1.0, 0.0, 0.5, 1.5]);
        assert_eq!(pcm[0], -32768);
        assert_eq!(pcm[1], -32768);
        assert_eq!(pcm[2], 0);
        assert!(pcm[3] > 16380 && pcm[3] <= 16384);
        assert_eq!(pcm[4], 32767);
    }
}
