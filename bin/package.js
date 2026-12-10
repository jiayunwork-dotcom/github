const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");
const slugify = require("slugify");

const ROOT_DIR = path.resolve(__dirname, "..");

// Source maps are uploaded to Sentry during `pnpm build` and must never be
// shipped inside the app package: neither as standalone .map files nor as
// mapping references (or inline maps) inside the packaged HTML, JS or CSS.
const SOURCE_MAP_FILE = /\.map$/;
const PACKAGED_TEXT_FILE = /\.(?:html?|css|m?js)$/i;
const SOURCE_MAP_REFERENCE = /\/\/[#@]\s*sourceMappingURL=|\/\*[#@]\s*sourceMappingURL=/;

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf8"));

const listDistFiles = (distDir) => {
  const absolutePaths = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolutePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
      } else if (entry.isFile()) {
        absolutePaths.push(absolutePath);
      }
    }
  };
  walk(distDir);

  return absolutePaths.sort().map((absolutePath) => ({
    absolutePath,
    // Zip entry names always use forward slashes, even on Windows.
    entryName: path.relative(distDir, absolutePath).split(path.sep).join("/"),
  }));
};

/**
 * Creates the installable app package from ./dist and returns its path.
 *
 * Every check runs before anything is written, so a failed packaging run
 * never leaves a new package behind and never overwrites an existing one:
 *  - dist must contain a manifest.json produced by `pnpm build`
 *  - the dist manifest version must match ./manifest.json, otherwise the
 *    package file name would promise a version the package does not contain
 *  - source map files and source map references stay out of the package
 *
 * Used by `pnpm package` and by CI ("Package app zip" step) so both produce
 * the same package from the same build.
 *
 * @param {object} [options]
 * @param {string} [options.rootDir] repository root containing manifest.json and dist/
 * @param {string} [options.outFile] package path relative to rootDir
 *   (defaults to build/<name>-<version>.zip)
 */
function createAppPackage({ rootDir = ROOT_DIR, outFile } = {}) {
  const manifestPath = path.join(rootDir, "manifest.json");
  const distDir = path.join(rootDir, "dist");
  const distManifestPath = path.join(distDir, "manifest.json");

  const manifest = readJson(manifestPath);

  if (!fs.existsSync(distManifestPath)) {
    throw new Error("dist/manifest.json not found - run `pnpm build` before packaging");
  }

  const distManifest = readJson(distManifestPath);
  if (distManifest.version !== manifest.version) {
    throw new Error(
      `dist was built from manifest version ${distManifest.version} but manifest.json is now ${manifest.version}`
      + " - run `pnpm build` again before packaging"
    );
  }

  const name = slugify(manifest.name, { strict: true, replacement: "" });
  const version = manifest.version.replaceAll(".", "_");
  const packagePath = path.resolve(rootDir, outFile ?? path.join("build", `${name}-${version}.zip`));

  const zip = new AdmZip();

  // Ship the root manifest so the packaged manifest always carries the same
  // version as the package file name.
  zip.addFile("manifest.json", fs.readFileSync(manifestPath));

  for (const { absolutePath, entryName } of listDistFiles(distDir)) {
    if (entryName === "manifest.json" || SOURCE_MAP_FILE.test(entryName)) {
      continue;
    }

    const content = fs.readFileSync(absolutePath);
    if (PACKAGED_TEXT_FILE.test(entryName) && SOURCE_MAP_REFERENCE.test(content.toString("utf8"))) {
      throw new Error(`${entryName} contains a source map reference - rebuild with \`pnpm build\` before packaging`);
    }

    zip.addFile(entryName, content);
  }

  fs.mkdirSync(path.dirname(packagePath), { recursive: true });
  zip.writeZip(packagePath);

  return { manifest, packagePath };
}

if (require.main === module) {
  try {
    const { manifest, packagePath } = createAppPackage({ outFile: process.argv[2] });
    console.info(`App package version ${manifest.version} created: ${path.relative(ROOT_DIR, packagePath)}`);
  } catch (error) {
    console.error(`Could not create app package: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { createAppPackage, SOURCE_MAP_FILE, SOURCE_MAP_REFERENCE };
