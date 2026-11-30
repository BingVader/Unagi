import * as vscode from 'vscode';
import { CompanionViewProvider } from './CompanionViewProvider';
import { DesktopCompanion } from './DesktopCompanion';
import { CharacterStudio } from './CharacterStudio';
import * as path from 'path';

export function activate(context: vscode.ExtensionContext): void {
  // Initialize UNAGI View Provider
  const provider = new CompanionViewProvider(context.extensionUri, context.globalState);
  const userCharacterDir = path.join(context.globalStorageUri.fsPath, 'characters');
  provider.setUserCharacterDir(userCharacterDir);

  // Status Bar Item for live Focus Timer & Sprints count
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = 'unagi.focus';
  context.subscriptions.push(statusBarItem);
  provider.setStatusBarItem(statusBarItem);

  // Register WebviewViewProvider for UNAGI Sidebar
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      CompanionViewProvider.viewType,
      provider,
      {
        webviewOptions: {
          retainContextWhenHidden: true
        }
      }
    )
  );

  // Register Commands
  const registerCmd = (id: string, cb: () => void) => {
    context.subscriptions.push(vscode.commands.registerCommand(id, cb));
  };

  registerCmd('unagi.focus', () => provider.focus());
  registerCmd('companion.focus', () => provider.focus());

  registerCmd('unagi.toggleTimer', () => provider.toggleTimer());
  registerCmd('companion.toggleTimer', () => provider.toggleTimer());

  registerCmd('unagi.openInEditor', () => provider.openInEditor());
  registerCmd('unagi.toggleCompanion', () => { void provider.toggleCompanion(); });

  // Desktop companion: a native always-on-top window that roams the whole screen (Windows).
  const desktopSetting = () => vscode.workspace.getConfiguration('unagi.desktopCompanion');
  const desktop = new DesktopCompanion(
    context,
    () => provider.focus(),
    () => { void desktopSetting().update('enabled', false, vscode.ConfigurationTarget.Global); },
    () => provider.currentCharacter()
  );
  context.subscriptions.push(
    desktop,
    provider.onDidAlert(alert => desktop.say(alert)),
    provider.onDidChangeDialogue(() => desktop.sendCharacter())
  );

  const syncDesktop = () => {
    if (desktopSetting().get<boolean>('enabled', false)) void desktop.start();
    else desktop.stop();
  };
  syncDesktop();

  registerCmd('unagi.sayQuote', () => provider.sayQuote());
  registerCmd('unagi.chooseCharacter', () => { void provider.chooseCharacter(); });

  // Custom characters made from photos live in global storage, so they survive extension updates.
  const studio = new CharacterStudio(context.extensionUri, userCharacterDir, id => {
    void vscode.workspace.getConfiguration('unagi.companion').update('character', id, vscode.ConfigurationTarget.Global);
  });
  registerCmd('unagi.createCharacter', () => studio.open());
  registerCmd('unagi.deleteCharacter', () => { void provider.deleteCharacter(); });

  registerCmd('unagi.toggleDesktopCompanion', () => {
    if (!DesktopCompanion.supported) {
      vscode.window.showInformationMessage('UNAGI: the desktop companion is Windows-only for now. The in-view companion still works.');
      return;
    }
    const next = !desktopSetting().get<boolean>('enabled', false);
    void desktopSetting().update('enabled', next, vscode.ConfigurationTarget.Global);
  });

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('unagi.desktopCompanion')) syncDesktop();
      if (e.affectsConfiguration('unagi.companion.character')) desktop.sendCharacter();
      if (e.affectsConfiguration('unagi.companion.movement')) desktop.sendMode();
      if (e.affectsConfiguration('unagi.water')) provider.resetWaterTimer();
      if (e.affectsConfiguration('unagi.quotes')) provider.resetQuoteTimer();
      if (e.affectsConfiguration('unagi.companion') || e.affectsConfiguration('unagi.desktopCompanion') || e.affectsConfiguration('unagi.water')) {
        provider.broadcastCompanionConfig();
      }
    })
  );

  const handleAddTask = async () => {
    const taskText = await vscode.window.showInputBox({
      prompt: 'UNAGI: Enter new Sprint Task',
      placeHolder: 'e.g. Implement caching middleware'
    });

    if (!taskText || !taskText.trim()) return;

    const priorityPick = await vscode.window.showQuickPick(
      [
        { label: '🔴 High Priority', value: 'high' as const },
        { label: '🟡 Medium Priority', value: 'medium' as const },
        { label: '🟢 Low Priority', value: 'low' as const }
      ],
      { placeHolder: 'Select Task Priority' }
    );

    const priority = priorityPick ? priorityPick.value : 'medium';

    if (provider.isActiveSprintDaily()) {
      const timeInput = await vscode.window.showInputBox({
        prompt: 'Optional reminder time (24h HH:MM, e.g. 14:30) — leave empty to skip',
        placeHolder: 'HH:MM (optional)',
        validateInput: val => (!val || /^([01]\d|2[0-3]):([0-5]\d)$/.test(val.trim())) ? undefined : 'Enter time as HH:MM (e.g. 09:30 or 14:30)'
      });
      if (timeInput === undefined) return;

      const dueTime = timeInput.trim() || undefined;
      let notifyMode: 'at' | 'before5' | 'before10' | 'before15' | 'before30' | 'both10' | undefined;
      if (dueTime) {
        const modePick = await vscode.window.showQuickPick(
          [
            { label: '🔔 At scheduled time (Pending)', value: 'at' as const },
            { label: '⏰ 5 minutes before (Coming up)', value: 'before5' as const },
            { label: '⏰ 10 minutes before (Coming up)', value: 'before10' as const },
            { label: '⏰ 15 minutes before (Coming up)', value: 'before15' as const },
            { label: '⏰ 30 minutes before (Coming up)', value: 'before30' as const },
            { label: '⏰🔔 Both (10m before + At time)', value: 'both10' as const }
          ],
          { placeHolder: 'When should UNAGI notify you?' }
        );
        notifyMode = modePick ? modePick.value : 'at';
      }

      provider.addQuickTask(taskText.trim(), priority, dueTime, notifyMode);
      vscode.window.showInformationMessage(`UNAGI: Sprint Task added: "${taskText.trim()}"${dueTime ? ` (⏰ ${dueTime})` : ''}`);
      return;
    }

    const durInput = await vscode.window.showInputBox({
      prompt: 'Optional timer duration (e.g. 30m, 45, 1.5h) — starts when set In Progress',
      placeHolder: 'e.g. 25m or 1h (optional)',
      validateInput: val => {
        if (!val || !val.trim()) return undefined;
        return /^\d+(\.\d+)?\s*(m|min|mins|h|hr|hrs)?$/i.test(val.trim()) ? undefined : 'Enter duration like 25m, 45, or 1.5h';
      }
    });
    if (durInput === undefined) return;

    let durationMinutes: number | undefined;
    const rawDur = durInput.trim().toLowerCase();
    if (rawDur) {
      const num = parseFloat(rawDur);
      durationMinutes = /h/.test(rawDur) ? Math.round(num * 60) : Math.round(num);
    }

    provider.addQuickTask(taskText.trim(), priority, undefined, undefined, undefined, durationMinutes);
    vscode.window.showInformationMessage(`UNAGI: Sprint Task added: "${taskText.trim()}"${durationMinutes ? ` (⏱️ ${durationMinutes}m)` : ''}`);
  };

  registerCmd('unagi.addTask', handleAddTask);
  registerCmd('companion.addTask', handleAddTask);
}

export function deactivate(): void {}
