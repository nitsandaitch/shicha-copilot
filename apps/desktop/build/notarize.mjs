import { execFile } from 'node:child_process';
import console from 'node:console';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * סקריפט Notarization ל-macOS (electron-builder afterSign hook — סעיף 9.7, AC-25).
 * קורא אישורים אך ורק ממשתני סביבה של CI — לעולם ללא סודות בקוד!
 * משתני CI נתמכים:
 *   APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
 *   או APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER
 */
export default async function afterSignNotarize(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  const hasAppleId =
    Boolean(process.env.APPLE_ID) &&
    Boolean(process.env.APPLE_APP_SPECIFIC_PASSWORD) &&
    Boolean(process.env.APPLE_TEAM_ID);
  const hasApiKey =
    Boolean(process.env.APPLE_API_KEY) &&
    Boolean(process.env.APPLE_API_KEY_ID) &&
    Boolean(process.env.APPLE_API_ISSUER);

  if (!hasAppleId && !hasApiKey) {
    console.log(
      '[notarize] דילוג על Apple Notarization — חסרים משתני CI (APPLE_ID או APPLE_API_KEY). מתאים לבניית פיתוח מקומית בלבד.'
    );
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  const zipPath = path.join(context.appOutDir, `${appName}-notarize.zip`);

  console.log(`[notarize] דוחס ${appPath} לשליחה ל-notarytool...`);
  await execFileAsync('ditto', ['-c', '-k', '--keepParent', appPath, zipPath]);

  const submitArgs = ['notarytool', 'submit', zipPath, '--wait'];
  if (hasApiKey) {
    submitArgs.push(
      '--key',
      process.env.APPLE_API_KEY,
      '--key-id',
      process.env.APPLE_API_KEY_ID,
      '--issuer',
      process.env.APPLE_API_ISSUER
    );
  } else {
    submitArgs.push(
      '--apple-id',
      process.env.APPLE_ID,
      '--password',
      process.env.APPLE_APP_SPECIFIC_PASSWORD,
      '--team-id',
      process.env.APPLE_TEAM_ID
    );
  }

  console.log('[notarize] שולח ל-Apple Notary Service וממתין לאישור...');
  await execFileAsync('xcrun', submitArgs);

  console.log(`[notarize] מצמיד כרטיס notarization (stapler staple) ל-${appPath}...`);
  await execFileAsync('xcrun', ['stapler', 'staple', appPath]);
  console.log('[notarize] הושלם בהצלחה.');
}
