import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const packageMeta = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

if (manifest.manifest_version !== 3) throw new Error('仅支持 Manifest V3');
if (manifest.version !== packageMeta.version) throw new Error('manifest 与 package 版本不一致');

const requiredFiles = [
  manifest.devtools_page,
  manifest.background?.service_worker,
  ...Object.values(manifest.icons || {}),
  'bridge.js',
  'inject.js',
  'panel.html',
  'panel.css',
  'panel.js',
  'icons/devtools-icon.svg',
  'src/text-format.js',
  'src/stream-parser.js',
  'src/protocol-registry.js',
  'src/stream-assembler.js',
  'src/exporters.js',
  'src/sample-streams.js',
];

for (const file of requiredFiles) {
  if (file) await access(path.join(root, file));
}

const requiredKeys = [
  'extName',
  'extShortName',
  'extDescription',
  'tabStream',
  'tabData',
  'tabHeaders',
  'tabRaw',
  'emptyTitle',
  'loadSample',
];

for (const locale of ['en', 'zh_CN', 'ja', 'fr']) {
  const messages = JSON.parse(
    await readFile(path.join(root, '_locales', locale, 'messages.json'), 'utf8')
  );
  for (const key of requiredKeys) {
    if (!messages[key]?.message) throw new Error(`${locale} 缺少 ${key}`);
  }
  const name = messages.extName.message;
  const shortName = messages.extShortName.message;
  const desc = messages.extDescription.message;
  if (name.length > 75) throw new Error(`${locale} extName 超过 Chrome 商店 75 字符上限 (${name.length})`);
  if (shortName.length > 12) throw new Error(`${locale} extShortName 超过 12 字符推荐上限 (${shortName.length})`);
  if (desc.length > 132) throw new Error(`${locale} extDescription 超过 Chrome 商店 132 字符上限 (${desc.length})`);

  // Yellow Argon guardrail: catch duplicate Latin words inside extName (e.g. "SSE Inspector: SSE, ...")
  const words = (name.toLowerCase().match(/[a-z0-9]{2,}/g) || []);
  const seen = new Set();
  for (const w of words) {
    if (seen.has(w)) throw new Error(`${locale} extName 存在重复关键词 "${w}"（易触发 Chrome 商店 Yellow Argon 拒审）`);
    seen.add(w);
  }
}

// Yellow Argon guardrail: ban explicit "Keywords:" / "Tags:" spam blocks in store submission doc
const releaseDocPath = path.join(root, 'store', `release-v${manifest.version}.md`);
try {
  const releaseDoc = await readFile(releaseDocPath, 'utf8');
  if (/^\s*(Keywords|Tags)\s*:/im.test(releaseDoc)) {
    throw new Error(`store/release-v${manifest.version}.md 包含 "Keywords:"/"Tags:" 堆词行（会触发 Chrome 商店 Yellow Argon 拒审）`);
  }
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

console.log(`校验通过：MV3 v${manifest.version}（已验证 4 语种 CWS EO 字段长度与 Yellow Argon 反堆词规则）`);
