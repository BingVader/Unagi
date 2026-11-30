import * as vscode from 'vscode';
import { execFile } from 'child_process';

export interface PushNotificationOptions {
  onOpen?: () => void;
  onMarkDone?: () => void;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Dispatch a native OS push notification (non-blocking, best-effort) so alerts
 * reach the user even when VS Code is minimized or the companion is turned off.
 */
function sendOsPushNotification(title: string, body: string): void {
  if (process.platform === 'win32') {
    const safeTitle = escapeXml(title);
    const safeBody = escapeXml(body);
    const xml = `<toast><visual><binding template="ToastText02"><text id="1">${safeTitle}</text><text id="2">${safeBody}</text></binding></visual></toast>`;
    const script = [
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
      '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
      '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
      `$xml.LoadXml('${xml.replace(/'/g, "''")}')`,
      '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
      "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($toast)"
    ].join('\n');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 8000 },
      () => { /* best-effort */ }
    );
    return;
  }

  if (process.platform === 'darwin') {
    const safeTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const safeBody = body.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    execFile('osascript', ['-e', `display notification "${safeBody}" with title "${safeTitle}"`], { timeout: 5000 }, () => {});
    return;
  }

  if (process.platform === 'linux') {
    execFile('notify-send', [title, body], { timeout: 5000 }, () => {});
  }
}

/**
 * Show both a VS Code notification (with action buttons) and an OS-level push notification.
 */
export function sendPushNotification(title: string, body: string, opts: PushNotificationOptions = {}): void {
  sendOsPushNotification(title, body);

  const actions: string[] = [];
  if (opts.onMarkDone) actions.push('Mark Done');
  if (opts.onOpen) actions.push('Open UNAGI');

  void vscode.window.showInformationMessage(`${title}: ${body}`, ...actions).then(selection => {
    if (selection === 'Mark Done') {
      opts.onMarkDone?.();
    } else if (selection === 'Open UNAGI') {
      opts.onOpen?.();
    }
  });
}
