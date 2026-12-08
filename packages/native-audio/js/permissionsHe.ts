export interface HebrewPermissionGuide {
  readonly platform: 'win32' | 'darwin' | 'linux';
  readonly captureMechanismLabelHe: string;
  readonly requiresScreenRecordingPermission: boolean;
  readonly requiresAppRestartAfterGrant: boolean;
  readonly microphoneDeepLink: string;
  readonly systemAudioDeepLink: string | null;
  readonly stepsHe: readonly string[];
}

/**
 * מסכי הסבר והנחיות הרשאות בעברית מלאה לפי מערכת הפעלה וגרסה (סעיפים 9.1, 9.2 ושלב 2).
 */
export function getHebrewPermissionGuide(
  platform: 'win32' | 'darwin' | 'linux',
  osMajorOrBuild: number
): HebrewPermissionGuide {
  if (platform === 'win32') {
    const hasPerProcess = osMajorOrBuild >= 20348;
    return {
      platform,
      captureMechanismLabelHe: hasPerProcess
        ? 'WASAPI Per-Process Loopback (לכידת אפליקציית השיחה בלבד ללא דרייבר)'
        : 'WASAPI Device Loopback (לכידת שמע ברירת מחדל ללא דרייבר)',
      requiresScreenRecordingPermission: false,
      requiresAppRestartAfterGrant: false,
      microphoneDeepLink: 'ms-settings:privacy-microphone',
      systemAudioDeepLink: null,
      stepsHe: [
        'שמע הצד השני ("לקוח") נלכד אוטומטית ב-Windows ללא צורך בדרייבר או בהרשאת הקלטת מסך.',
        'אשרו גישה למיקרופון תחת הגדרות Windows ← פרטיות ואבטחה ← מיקרופון ("אפשר לאפליקציות שולחן עבודה לגשת למיקרופון").',
        'לחצו על "נגן צליל בדיקה" באשף כדי לוודא ששמע המחשב מופיע כ-"לקוח" והמיקרופון כ-"אני".'
      ]
    };
  }

  if (platform === 'darwin') {
    const usesCoreAudioTap = osMajorOrBuild >= 14.4;
    if (usesCoreAudioTap) {
      return {
        platform,
        captureMechanismLabelHe: 'Core Audio Process Tap (macOS 14.4+)',
        requiresScreenRecordingPermission: false,
        requiresAppRestartAfterGrant: false,
        microphoneDeepLink:
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
        systemAudioDeepLink:
          'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
        stepsHe: [
          'אשרו גישה למיקרופון בחלון ההרשאה של macOS עבור ערוץ "אני".',
          'אשרו הרשאת "הקלטת שמע מערכת" (System Audio Recording) עבור ערוץ "לקוח" — המערכת אינה מצלמת מסך.',
          'בצעו בדיקת שמע מהירה באשף כדי לראות זיהוי נפרד של "אני" ו-"לקוח".'
        ]
      };
    }

    return {
      platform,
      captureMechanismLabelHe: 'ScreenCaptureKit Audio-Only (macOS 13.0–14.3)',
      requiresScreenRecordingPermission: true,
      requiresAppRestartAfterGrant: true,
      microphoneDeepLink:
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      systemAudioDeepLink:
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      stepsHe: [
        'אשרו גישה למיקרופון בהגדרות הפרטיות של macOS.',
        'בגרסאות macOS 13–14.3, Apple מחייבת הרשאת "Screen & System Audio Recording" כדי ללכוד שמע מערכת (וידאו אינו מוקלט לעולם).',
        'לאחר מתן ההרשאה ב-System Settings, האפליקציה תופעל מחדש אוטומטית להחלת ההרשאה.'
      ]
    };
  }

  return {
    platform,
    captureMechanismLabelHe: 'PipeWire / PulseAudio (סביבת פיתוח)',
    requiresScreenRecordingPermission: false,
    requiresAppRestartAfterGrant: false,
    microphoneDeepLink: '',
    systemAudioDeepLink: null,
    stepsHe: ['סביבת פיתוח Linux — תומכת בעיבוד WebRTC AEC3 ובסימולציית ערוצים לבדיקות CI.']
  };
}
