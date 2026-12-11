/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tap-to-Record Custom Script Maker.
 * Records real operator actions, console commands, and Android tap/key events
 * into clean multi-step Custom Scripts with automatic inter-step wait guards.
 */

import type { CustomScriptTarget } from './customScriptsStore';

export interface RecorderCapturedStep {
  id: string;
  cmd: string;
  capturedAtMs: number;
  label?: string;
}

export interface RecordableDeviceAction {
  id: string;
  label: string;
  command: string;
  hint: string;
}

export const RECORDABLE_DEVICE_GESTURES: RecordableDeviceAction[] = [
  {
    id: 'tap_bottom_cta',
    label: 'Tap Next / Bottom Button',
    command: 'adb: input tap 540 1980',
    hint: 'Simulates tapping primary Next/Continue area on 1080p display',
  },
  {
    id: 'tap_center',
    label: 'Tap Screen Center',
    command: 'adb: input tap 540 1100',
    hint: 'Taps mid-screen dialog or prompt',
  },
  {
    id: 'swipe_up',
    label: 'Swipe Up / Scroll',
    command: 'adb: input swipe 540 1650 540 520 260',
    hint: 'Scrolls down terms/menus cleanly',
  },
  {
    id: 'key_home',
    label: 'Press Home Key',
    command: 'adb: input keyevent 3',
    hint: 'KEYCODE_HOME (3)',
  },
  {
    id: 'key_back',
    label: 'Press Back Key',
    command: 'adb: input keyevent 4',
    hint: 'KEYCODE_BACK (4)',
  },
  {
    id: 'key_enter',
    label: 'Press Enter / Confirm',
    command: 'adb: input keyevent 66',
    hint: 'KEYCODE_ENTER (66)',
  },
  {
    id: 'check_focus',
    label: 'Read Current Screen',
    command: 'adb: dumpsys window windows | grep -E "mCurrentFocus|mFocusedApp" | head -n 2',
    hint: 'Logs active foreground Activity',
  },
  {
    id: 'complete_oobe',
    label: 'Mark OOBE Provisioned',
    command: 'adb: settings put global device_provisioned 1 && settings put secure user_setup_complete 1',
    hint: 'Marks Android setup wizard complete',
  },
];

export function appendRecordedStep(
  existing: RecorderCapturedStep[],
  cmd: string,
  nowMs: number = Date.now(),
  label?: string
): RecorderCapturedStep[] {
  const clean = cmd.trim();
  if (!clean) return existing;
  return [
    ...existing,
    {
      id: `rec_${nowMs}_${existing.length}`,
      cmd: clean,
      capturedAtMs: nowMs,
      label,
    },
  ];
}

/**
 * Formats captured commands into a clean runnable Custom Script body, inserting
 * smart settle delays whenever real operator pauses exceeded 1.5 seconds.
 */
export function buildRecordedScriptBody(
  steps: RecorderCapturedStep[],
  target: CustomScriptTarget = 'console_multi',
  titleHint = 'Recorded Operator Macro'
): string {
  if (steps.length === 0) return '';
  const lines: string[] = [
    `# PowerStage Tap-to-Record — ${titleHint}`,
    `# Recorded ${steps.length} action${steps.length === 1 ? '' : 's'} with timing guards`,
  ];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (i > 0) {
      const gapMs = step.capturedAtMs - steps[i - 1].capturedAtMs;
      if (gapMs >= 1500) {
        const waitSec = Math.max(1, Math.min(8, Math.round(gapMs / 1000)));
        if (target === 'adb_shell' || target === 'termux_bash' || target === 'fastboot_sh') {
          lines.push(`sleep ${waitSec}`);
        } else {
          lines.push(`adb: sleep ${waitSec}`);
        }
      }
    }

    let formattedCmd = step.cmd.trim();
    if (target === 'adb_shell' && formattedCmd.toLowerCase().startsWith('adb:')) {
      formattedCmd = formattedCmd.slice(4).trim();
    } else if (
      (target === 'termux_bash' || target === 'fastboot_sh') &&
      formattedCmd.toLowerCase().startsWith('host:')
    ) {
      formattedCmd = formattedCmd.slice(5).trim();
    }
    if (step.label) {
      lines.push(`# Step ${i + 1}: ${step.label}`);
    }
    lines.push(formattedCmd);
  }

  return lines.join('\n');
}
