import { readFileSync, mkdirSync, copyFileSync, existsSync } from "fs";
import { join } from "path";

// manifest.json からバージョンを取得
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const version = manifest.version;
const pluginId = manifest.id;
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const versions = JSON.parse(readFileSync("versions.json", "utf8"));
if (!/^[a-z0-9-]+$/.test(pluginId) || pluginId !== pkg.name || !/^\d+\.\d+\.\d+$/.test(version) || version !== pkg.version || !manifest.minAppVersion || versions[version] !== manifest.minAppVersion) {
  throw new Error("Check plugin ID, version and minimum app version in package.json, manifest.json and versions.json.");
}

// Release/x-clipper<version>/x-clipper/ フォルダを作成
const releaseDir = join("Release", `${pluginId}${version}`, pluginId);

// リリースに必要なファイルをコピー
const files = [
  "main.js",
  "manifest.json",
  "styles.css",
  "LICENSE",
  "README.md",
  "README.ja.md",
  "CHANGELOG.md",
  "assets/clip_post_dialog.png"
];

for (const file of files) {
  if (!existsSync(file)) throw new Error(`Missing package file: ${file}`);
}

mkdirSync(join(releaseDir, "assets"), { recursive: true });
for (const file of files) {
  copyFileSync(file, join(releaseDir, file));
  console.log(`  + ${file}`);
}

console.log(`\n✅ Release package created: ${releaseDir}`);
