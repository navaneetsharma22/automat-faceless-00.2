/* global console */
import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import process from "node:process";
import { URL, fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const buildId = `automat-faceless-0.1.0-${Date.now().toString(36)}`;
const viteCli = fileURLToPath(
  new URL("../node_modules/vite/bin/vite.js", import.meta.url),
);

for (const connectorOnly of [false, true]) {
  const env = { ...process.env, AUTOMAT_BUILD_ID: buildId };
  if (connectorOnly) env.AUTOMAT_CONNECTOR_BUILD = "1";
  else delete env.AUTOMAT_CONNECTOR_BUILD;

  execFileSync(process.execPath, [viteCli, "build"], {
    env,
    stdio: "inherit",
  });
}

const distDirectory = fileURLToPath(new URL("../dist/", import.meta.url));
const cutterAssetsDirectory = join(
  distDirectory,
  "assets",
  "vids-clip-cutter",
);
const thirdPartyAssets = [
  {
    source: "../node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js",
    name: "ffmpeg-core.js",
    sha256: "c972f5abeafcd5f3949e54edfbdc74a9badb27025809feb1945d468ffbcfb7f1",
  },
  {
    source: "../node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.wasm",
    name: "ffmpeg-core.wasm",
    sha256: "2390efa7fb66e7e42dbae15427571a5ffc96b829480904c30f471f0a78967f61",
  },
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const assert = (condition, message) => {
  if (!condition)
    throw new Error(`Packaged build validation failed: ${message}`);
};
const sourcePackageJson = JSON.parse(
  await readFile(
    fileURLToPath(new URL("../package.json", import.meta.url)),
    "utf8",
  ),
);
assert(
  sourcePackageJson.dependencies?.["@ffmpeg/ffmpeg"] === "0.12.10" &&
    sourcePackageJson.dependencies?.["@ffmpeg/core"] === "0.12.6",
  "cutter FFmpeg package versions changed without reviewing packaged asset hashes",
);
await mkdir(cutterAssetsDirectory, { recursive: true });
for (const asset of thirdPartyAssets) {
  const sourcePath = fileURLToPath(new URL(asset.source, import.meta.url));
  const outputPath = join(cutterAssetsDirectory, asset.name);
  const sourceBytes = await readFile(sourcePath);
  assert(
    sha256(sourceBytes) === asset.sha256,
    `installed third-party asset changed: ${asset.name}`,
  );
  await copyFile(sourcePath, outputPath);
  const outputBytes = await readFile(outputPath);
  assert(
    sha256(outputBytes) === asset.sha256,
    `packaged third-party asset integrity failed: ${asset.name}`,
  );
  if (asset.name === "ffmpeg-core.wasm") {
    assert(
      outputBytes.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109])),
      "packaged FFmpeg WASM magic bytes are invalid",
    );
  }
}
const readTree = async (directory) => {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await readTree(path)));
    else files.push(path);
  }
  return files;
};
const sourceManifest = JSON.parse(
  await readFile(
    fileURLToPath(new URL("../public/manifest.json", import.meta.url)),
    "utf8",
  ),
);
const packagedManifest = JSON.parse(
  await readFile(join(distDirectory, "manifest.json"), "utf8"),
);
assert(
  JSON.stringify(packagedManifest) === JSON.stringify(sourceManifest),
  "dist/manifest.json does not match public/manifest.json",
);
assert(
  packagedManifest.background?.service_worker === "background.js",
  "manifest does not reference the packaged background worker",
);

const packagedFiles = await readTree(distDirectory);
const javascriptBundles = packagedFiles.filter((path) => path.endsWith(".js"));
const ffmpegWorkerBundles = packagedFiles.filter((path) =>
  /^worker-[a-zA-Z0-9_-]+\.js$/.test(relative(join(distDirectory, "assets"), path)),
);
assert(
  ffmpegWorkerBundles.length === 1 &&
    sha256(await readFile(ffmpegWorkerBundles[0])) ===
      "2454160b3c6c6393a277636322bf1418248713515d656b7d2179f142c252c197",
  "the bundled FFmpeg worker must match the pinned single-thread worker asset",
);
assert(
  javascriptBundles.includes(join(distDirectory, "background.js")),
  "background.js is missing",
);
assert(
  javascriptBundles.includes(join(distDirectory, "connection-probe.js")),
  "standalone connection-probe.js is missing",
);

const buildIdPattern = /automat-faceless-0\.1\.0-[a-z0-9-]+/g;
const thirdPartyJavaScriptPaths = new Set(
  thirdPartyAssets
    .filter((asset) => asset.name.endsWith(".js"))
    .map((asset) => join(cutterAssetsDirectory, asset.name)),
);
for (const path of javascriptBundles) {
  if (thirdPartyJavaScriptPaths.has(path)) continue;
  if (ffmpegWorkerBundles.includes(path)) continue;
  const source = await readFile(path, "utf8");
  const ids = [...new Set(source.match(buildIdPattern) ?? [])];
  assert(
    ids.length === 1 && ids[0] === buildId,
    `${relative(distDirectory, path)} must contain only the current build ID`,
  );
}
assert(
  thirdPartyJavaScriptPaths.size === 1 &&
    thirdPartyJavaScriptPaths.size ===
      thirdPartyAssets.filter((asset) => asset.name.endsWith(".js")).length,
  "the FFmpeg JavaScript asset allowlist must remain explicit and bounded",
);

const dashboardHtml = await readFile(join(distDirectory, "index.html"), "utf8");
const dashboardScripts = [
  ...dashboardHtml.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+\.js)["']/g),
].map((match) => match[1]);
assert(
  dashboardScripts.length > 0,
  "dashboard entry does not reference a JavaScript bundle",
);
for (const script of dashboardScripts)
  assert(
    packagedFiles.includes(join(distDirectory, script)),
    `dashboard bundle is missing: ${script}`,
  );

console.info(
  `Packaged outputs validated (${buildId}; ${javascriptBundles.length} JavaScript bundles).`,
);
