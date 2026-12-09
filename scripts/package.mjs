import { build, Platform, Arch } from 'electron-builder';
import config from '../electron-builder.config.cjs';

if (process.platform !== 'win32') throw new Error('Build the Windows installer on Windows.');
const directory = process.argv.includes('--dir');
const version = process.env.TRANSPLATE_PACKAGE_VERSION;
const output = process.env.TRANSPLATE_PACKAGE_OUTPUT;
const outputs = await build({
  targets: Platform.WINDOWS.createTarget(directory ? 'dir' : 'nsis', Arch.x64),
  publish: 'never',
  config: { ...config, ...(output ? { directories: { ...config.directories, output } } : {}), ...(version ? { extraMetadata: { version } } : {}) },
});
console.log(`Packaged: ${outputs.join(', ') || 'release/win-unpacked'}`);
