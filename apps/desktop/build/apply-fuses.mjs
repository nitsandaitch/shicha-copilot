import console from 'node:console';
import path from 'node:path';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';

/**
 * מדיניות Electron Fuses להקשחת בינארי הייצור (סעיף 11.1, שלב 9):
 * - השבתת RunAsNode, NODE_OPTIONS ו-CLI Inspect למניעת הזרקת קוד לבינארי החתום.
 * - הפעלת אימות שלמות ASAR (`EnableEmbeddedAsarIntegrityValidation`) וטעינה מ-ASAR בלבד.
 * - הצפנת עוגיות ומניעת הרשאות עודפות לפרוטוקול file://.
 */
export const ELECTRON_FUSES_POLICY = Object.freeze({
  version: FuseVersion.V1,
  resetAdHocDarwinSignature: true,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
});

function resolveExecutablePath(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const productFilename = packager.appInfo.productFilename;
  if (electronPlatformName === 'darwin') {
    return path.join(appOutDir, `${productFilename}.app`);
  }
  if (electronPlatformName === 'win32') {
    return path.join(appOutDir, `${productFilename}.exe`);
  }
  return path.join(appOutDir, packager.executableName ?? productFilename.toLowerCase());
}

/**
 * Hook של electron-builder (`afterPack`) המופעל לפני חתימת הקוד (afterSign)
 * כדי להחיל Electron Fuses על הבינארי לפני Authenticode / Apple codesign.
 */
export default async function afterPackApplyFuses(context) {
  const executablePath = resolveExecutablePath(context);
  console.log(`[fuses] מחיל Electron Fuses מאובטחים על ${executablePath}...`);
  await flipFuses(executablePath, ELECTRON_FUSES_POLICY);
  console.log('[fuses] Electron Fuses הוחלו בהצלחה (RunAsNode=false, NODE_OPTIONS=false, ASAR Integrity=true).');
}
