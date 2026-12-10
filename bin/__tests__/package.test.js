/**
 * @jest-environment node
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const AdmZip = require("adm-zip");

const { createAppPackage } = require("../package");

const createManifest = (version) => ({
    name: "@deskpro-apps/github",
    title: "GitHub",
    version,
    targets: [{ target: "ticket_sidebar", entrypoint: "index.html" }],
});

const HOMEPAGE = "<!DOCTYPE html><html><body>"
    + "<div id=\"root\"></div>"
    + "<script type=\"module\" src=\"assets/index-abc123.js\"></script>"
    + "</body></html>\n";
const SCRIPT = "console.log(\"bug is:issue\");\n";
const STYLES = "body{margin:0}\n";

const writeFile = (filePath, content) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
};

/**
 * Builds a throwaway app folder (root manifest + dist from a "build") so
 * packaging can be tested without touching the real repository files.
 */
const createApp = ({ version = "1.0.55", distVersion } = {}) => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "github-app-package-"));

    writeFile(path.join(rootDir, "manifest.json"), JSON.stringify(createManifest(version), null, 2));
    writeFile(
        path.join(rootDir, "dist", "manifest.json"),
        JSON.stringify(createManifest(distVersion ?? version), null, 2)
    );
    writeFile(path.join(rootDir, "dist", "index.html"), HOMEPAGE);
    writeFile(path.join(rootDir, "dist", "assets", "index-abc123.js"), SCRIPT);
    writeFile(
        path.join(rootDir, "dist", "assets", "index-abc123.js.map"),
        "{\"version\":3,\"sources\":[\"../../src/utils/createSearchQuery.ts\"]}"
    );
    writeFile(path.join(rootDir, "dist", "assets", "index-abc123.css"), STYLES);
    writeFile(path.join(rootDir, "dist", "docs", "assets", "diagram.map"), "{}");

    return rootDir;
};

const readZipEntries = (zipPath) => {
    const entries = {};
    for (const entry of new AdmZip(zipPath).getEntries()) {
        entries[entry.entryName] = entry.getData();
    }
    return entries;
};

describe("createAppPackage", () => {
    let rootDirs = [];

    const makeApp = (options) => {
        const rootDir = createApp(options);
        rootDirs.push(rootDir);
        return rootDir;
    };

    afterEach(() => {
        for (const rootDir of rootDirs) {
            fs.rmSync(rootDir, { recursive: true, force: true });
        }
        rootDirs = [];
    });

    test("packages the manifest, homepage and referenced assets without any source maps", () => {
        const rootDir = makeApp({ version: "1.0.55" });

        const { manifest, packagePath } = createAppPackage({ rootDir });

        expect(manifest.version).toBe("1.0.55");
        expect(packagePath).toBe(path.join(rootDir, "build", "deskproappsgithub-1_0_55.zip"));

        const entries = readZipEntries(packagePath);
        expect(Object.keys(entries).sort()).toEqual([
            "assets/index-abc123.css",
            "assets/index-abc123.js",
            "index.html",
            "manifest.json",
        ]);
        expect(entries["assets/index-abc123.js"].toString("utf8")).toBe(SCRIPT);
        expect(entries["assets/index-abc123.css"].toString("utf8")).toBe(STYLES);
        expect(entries["index.html"].toString("utf8")).toBe(HOMEPAGE);
    });

    test("ships the root manifest so the packaged manifest matches the package version", () => {
        const rootDir = makeApp({ version: "1.0.56" });

        const { packagePath } = createAppPackage({ rootDir });

        const entries = readZipEntries(packagePath);
        expect(entries["manifest.json"].toString("utf8"))
            .toBe(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
        expect(JSON.parse(entries["manifest.json"].toString("utf8")).version).toBe("1.0.56");
    });

    test("produces identical packages for the local and CI output paths", () => {
        const rootDir = makeApp({ version: "1.0.55" });

        const local = createAppPackage({ rootDir });
        const ci = createAppPackage({ rootDir, outFile: "app.zip" });

        expect(ci.packagePath).toBe(path.join(rootDir, "app.zip"));
        expect(readZipEntries(local.packagePath)).toEqual(readZipEntries(ci.packagePath));
    });

    test("fails without overwriting anything when dist was built from an older manifest", () => {
        const rootDir = makeApp({ version: "1.0.56", distVersion: "1.0.55" });

        // A valid package built earlier for the same (new) version.
        const existingPackage = path.join(rootDir, "build", "deskproappsgithub-1_0_56.zip");
        const existingZip = new AdmZip();
        existingZip.addFile("manifest.json", Buffer.from(JSON.stringify(createManifest("1.0.56"))));
        writeFile(existingPackage, existingZip.toBuffer());
        const existingBytes = fs.readFileSync(existingPackage);

        expect(() => createAppPackage({ rootDir }))
            .toThrow(/dist was built from manifest version 1\.0\.55 but manifest\.json is now 1\.0\.56/);

        // No new package is left behind and the existing one is untouched.
        expect(fs.readdirSync(path.join(rootDir, "build"))).toEqual(["deskproappsgithub-1_0_56.zip"]);
        expect(fs.readFileSync(existingPackage)).toEqual(existingBytes);
    });

    test("fails when dist has no manifest at all", () => {
        const rootDir = makeApp();
        fs.rmSync(path.join(rootDir, "dist", "manifest.json"));

        expect(() => createAppPackage({ rootDir })).toThrow(/dist\/manifest\.json not found/);
        expect(fs.existsSync(path.join(rootDir, "build"))).toBe(false);
    });

    test.each([
        ["js", "assets/index-abc123.js", `${SCRIPT}//# sourceMappingURL=index-abc123.js.map\n`],
        ["css", "assets/index-abc123.css", `${STYLES}/*# sourceMappingURL=index-abc123.css.map */\n`],
        ["inline map", "assets/index-abc123.js", `${SCRIPT}//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozfQ==\n`],
    ])("fails when a packaged %s file references a source map", (label, entryName, content) => {
        const rootDir = makeApp();
        writeFile(path.join(rootDir, "dist", entryName), content);

        expect(() => createAppPackage({ rootDir }))
            .toThrow(new RegExp(`${entryName.replace(/[/.]/g, "\\$&")} contains a source map reference`));
        expect(fs.existsSync(path.join(rootDir, "build"))).toBe(false);
    });
});
