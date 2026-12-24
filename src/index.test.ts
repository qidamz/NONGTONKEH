import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');

function extractPureCore() {
  const startMarker = html.lastIndexOf('<script>');
  const endMarker = html.lastIndexOf('</script>');
  assert.ok(startMarker > 0 && endMarker > startMarker, 'Main inline script must exist in index.html');
  const script = html.slice(startMarker + '<script>'.length, endMarker);

  // Ensure boot() doesn't run in VM; expose pure functions & CONFIG
  const cutIdx = script.indexOf('/* ==================== STATE APLIKASI ==================== */');
  assert.ok(cutIdx > 0, 'State marker must exist in inline script');
  const pureCode = script.slice(0, cutIdx) + '\n;({ CONFIG, generateLicenseCode, validateLicenseCode, normalizeDeviceId, detectStreamEngine, toggleXtreamUrlEngine, parseM3U, addDaysToIsoDate, compactToDisplayDate });';

  const context = vm.createContext({ Math, Date, Number, String, Array, RegExp, encodeURIComponent });
  return vm.runInContext(pureCode, context);
}

const core = extractPureCore();

test('no crypto.subtle is used anywhere in index.html', () => {
  assert.equal(html.includes('crypto.subtle'), false);
});

test('CONFIG contains exact 2 playlist URLs and admin WA number', () => {
  assert.equal(core.CONFIG.playlists.length, 2);
  assert.equal(core.CONFIG.playlists[0].url, 'https://masterplayer.pro/playlist/Rizon875/Rizon875/m3u_plus');
  assert.equal(core.CONFIG.playlists[1].url, 'https://masterplayer.pro/playlist/Edisumardi96/Edisumardi96/m3u_plus');
  assert.equal(core.CONFIG.adminWa, '6289610949350');
  assert.equal(core.CONFIG.adminPin, '202699');
  assert.ok(core.CONFIG.licenseSecret.length >= 8);
});

test('no URL input, file upload, or demo playlist exists in client UI', () => {
  assert.equal(html.includes('type="file"'), false);
  assert.equal(/playlist\s*demo/i.test(html), false);
  assert.equal(/input.*m3u/i.test(html), false);
});

test('offline license code lifecycle: ACTIVE, SCHEDULED, EXPIRED, WRONG_DEVICE, BAD_SIG', () => {
  const dev = 'NK-AB12-CD34';
  const code = core.generateLicenseCode(dev, '2026-12-20', '2027-01-19', 'BLN', core.CONFIG.licenseSecret);
  assert.ok(code.startsWith('NK1-AB12-CD34-20261220-20270119-BLN-'));

  const active = core.validateLicenseCode(code, dev, '20261223', core.CONFIG.licenseSecret);
  assert.equal(active.valid, true);
  assert.equal(active.status, 'ACTIVE');
  assert.equal(active.daysLeft, 28);

  const scheduled = core.validateLicenseCode(code, dev, '20261218', core.CONFIG.licenseSecret);
  assert.equal(scheduled.valid, true);
  assert.equal(scheduled.status, 'SCHEDULED');
  assert.equal(scheduled.daysUntilStart, 2);

  const expired = core.validateLicenseCode(code, dev, '20270120', core.CONFIG.licenseSecret);
  assert.equal(expired.valid, true);
  assert.equal(expired.status, 'EXPIRED');

  const wrongDev = core.validateLicenseCode(code, 'NK-ZZ99-YY88', '20261223', core.CONFIG.licenseSecret);
  assert.equal(wrongDev.valid, false);
  assert.equal(wrongDev.status, 'WRONG_DEVICE');

  const tampered = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
  const badSig = core.validateLicenseCode(tampered, dev, '20261223', core.CONFIG.licenseSecret);
  assert.equal(badSig.valid, false);
  assert.equal(badSig.status, 'BAD_SIG');
});

test('stream engine detection & Xtream toggle work accurately', () => {
  assert.equal(core.detectStreamEngine('https://ex.com/live/ch1.m3u8'), 'hls');
  assert.equal(core.detectStreamEngine('https://ex.com/live/ch1.ts?token=abc'), 'ts');
  assert.equal(core.detectStreamEngine('https://masterplayer.pro/live/user/pass/12345'), 'ts');
  assert.equal(core.detectStreamEngine('https://masterplayer.pro/user/pass/98765'), 'ts');
  assert.equal(core.detectStreamEngine('https://masterplayer.pro:443/movie/Rizon875/Rizon875/496.mp4'), 'mp4');
  assert.equal(core.detectStreamEngine('https://masterplayer.pro:443/series/Rizon875/Rizon875/12.mkv'), 'mp4');

  assert.equal(
    core.toggleXtreamUrlEngine('https://masterplayer.pro/live/u/p/123', 'hls'),
    'https://masterplayer.pro/live/u/p/123.m3u8'
  );
  assert.equal(
    core.toggleXtreamUrlEngine('https://masterplayer.pro/live/u/p/123.m3u8?a=1', 'ts'),
    'https://masterplayer.pro/live/u/p/123.ts?a=1'
  );
  assert.equal(
    core.toggleXtreamUrlEngine('https://masterplayer.pro/u/p/123.ts', 'hls'),
    'https://masterplayer.pro/u/p/123.m3u8'
  );
  assert.equal(
    core.toggleXtreamUrlEngine('https://masterplayer.pro:443/movie/Rizon875/Rizon875/496.mp4', 'hls'),
    'https://masterplayer.pro:443/movie/Rizon875/Rizon875/496.mp4'
  );
});

test('parseM3U parses tvg-logo, group-title, name, and engine', () => {
  const sample = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-name="RCTI HD" tvg-logo="https://img/rcti.png" group-title="Nasional",RCTI',
    'https://srv/live/u/p/101',
    '#EXTINF:-1 tvg-logo="" group-title="Olahraga",Sports Live',
    'https://srv/hls/sports.m3u8',
  ].join('\n');

  const chs = core.parseM3U(sample);
  assert.equal(chs.length, 2);
  assert.equal(chs[0].name, 'RCTI');
  assert.equal(chs[0].group, 'Nasional');
  assert.equal(chs[0].logo, 'https://img/rcti.png');
  assert.equal(chs[0].engine, 'ts');
  assert.equal(chs[1].name, 'Sports Live');
  assert.equal(chs[1].group, 'Olahraga');
  assert.equal(chs[1].engine, 'hls');
});

test('normalizeDeviceId handles loose user input cleanly', () => {
  assert.equal(core.normalizeDeviceId('nk-ab12-cd34'), 'NK-AB12-CD34');
  assert.equal(core.normalizeDeviceId('AB12CD34'), 'NK-AB12-CD34');
  assert.equal(core.normalizeDeviceId('bad'), '');
});
