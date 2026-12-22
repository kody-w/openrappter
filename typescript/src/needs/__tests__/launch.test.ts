import { expect, it } from 'vitest';
import { launch } from '../launch.js';

const windows = process.platform === 'win32';

it('starts a program as it is on every system', () => {
  expect(launch('/opt/tools/notify', ['id'])).toEqual(['/opt/tools/notify', ['id']]);
  expect(launch('C:\\tools\\notify.exe', ['id'])).toEqual(['C:\\tools\\notify.exe', ['id']]);
});

it('hands a Node script to this Node on Windows only', () => {
  expect(launch('C:\\tools\\notify.MJS', ['id'])).toEqual(
    windows ? [process.execPath, ['C:\\tools\\notify.MJS', 'id']] : ['C:\\tools\\notify.MJS', ['id']]);
});

it('hands a PowerShell script to PowerShell on Windows only', () => {
  const [program, args] = launch('C:\\tools\\notify.ps1', ['id']);
  if (!windows) return expect([program, args]).toEqual(['C:\\tools\\notify.ps1', ['id']]);
  expect(program.toLowerCase()).toMatch(/\\system32\\windowspowershell\\v1\.0\\powershell\.exe$/);
  expect(args).toEqual(['-NoProfile', '-NonInteractive', '-File', 'C:\\tools\\notify.ps1', 'id']);
});
