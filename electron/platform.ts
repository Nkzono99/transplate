import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { configurePlatform } from '../src/backend/platform';
import { run } from './process';

configurePlatform({
  ...fs, readFile: fs.readFile as import('../src/backend/platform').BackendPlatform['readFile'], path, randomUUID, homedir: os.homedir, environment: () => process.env,
  hash: value => createHash('sha256').update(value).digest('hex'),
  gunzip: value => promisify(gunzip)(value, { maxOutputLength: 100_000_000 }), run,
});
