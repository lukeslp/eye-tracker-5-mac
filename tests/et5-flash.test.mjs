import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import test from 'node:test';

const cli = fileURLToPath(new URL('../tools/et5-flash.mjs', import.meta.url));

test('firmware validation commands fail before writing output or accessing USB', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'et5-validation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, data) => {
    const path = join(dir, name);
    writeFileSync(path, data);
    return path;
  };
  const usb = file('usb.cjs', "module.exports = { findByIds() { throw new Error('unexpected USB access'); } };\n");
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      env: { ...process.env, ET5_USB: usb }, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(result.stderr, /unexpected USB access/);
    return result;
  };

  const blob = Buffer.alloc(64, 0x44);
  blob.writeUInt32LE(0x98bc07fe, 0);
  const header = Buffer.alloc(24);
  header.writeUInt32LE(0x5a6b22f3, 0);
  header.writeUInt32LE(crc32(blob), 16);
  header.writeUInt32LE(blob.length, 20);
  const trailer = Buffer.from('d26823eb40000000', 'hex');
  const blobPath = file('blob.bin', blob);
  const headerPath = file('header.bin', header);

  await t.test('check accepts a matching header', () => {
    assert.equal(run('check', blobPath, headerPath).status, 0);
  });

  await t.test('check and flash reject mismatched or missing headers', () => {
    for (const offset of [0, 16, 20]) {
      const bad = Buffer.from(header);
      bad[offset] ^= 1;
      const badPath = file(`bad-header-${offset}.bin`, bad);
      for (const command of ['check', 'flash']) {
        const result = run(command, blobPath, badPath);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /validation failed|refusing to flash/);
      }
    }
    const result = run('check', blobPath);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /matching stored header is required/);
  });

  await t.test('trailer writes exactly eight bytes after a matching header', () => {
    const service = file('service.bin', Buffer.concat([header, blob, trailer]));
    const output = join(dir, 'trailer.bin');
    assert.equal(run('trailer', service, blobPath, output).status, 0);
    assert.deepEqual(readFileSync(output), trailer);
  });

  await t.test('trailer failures neither create nor overwrite output', () => {
    const badHeader = Buffer.from(header);
    badHeader[16] ^= 1;
    const wrongLength = Buffer.from(trailer);
    wrongLength.writeUInt32LE(blob.length + 1, 4);
    const cases = [
      [Buffer.concat([badHeader, blob, trailer]), /header before the blob does not match/],
      [Buffer.concat([blob, trailer]), /header before the blob does not match/],
      [Buffer.concat([header, blob, trailer.subarray(0, 7)]), /trailer must be 8 bytes/],
      [Buffer.concat([header, blob, wrongLength]), /don't end in its length/],
      [Buffer.concat([header, blob, trailer, header, blob, trailer]), /blob found more than once/],
    ];
    for (const [data, error] of cases) {
      const service = file('bad-service.bin', data);
      const output = join(dir, 'missing-trailer.bin');
      let result = run('trailer', service, blobPath, output);
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
      assert.equal(existsSync(output), false);
      const existing = file('existing-trailer.bin', 'keep this output');
      result = run('trailer', service, blobPath, existing);
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
      assert.equal(readFileSync(existing, 'utf8'), 'keep this output');
    }
  });
});
