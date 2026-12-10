import { sentryVitePlugin } from "@sentry/vite-plugin";
import fs from "fs";
import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import copy from "rollup-plugin-copy";

const PORT = process.env.VITE_DEV_SERVER_PORT
  ? parseInt(process.env.VITE_DEV_SERVER_PORT)
  : undefined;

// Name the Sentry release after the app version so every build uploads its
// source maps to a release of its own and older versions keep resolving to
// their original locations. Release names may not contain slashes, so the
// npm scope separator is flattened ("@deskpro-apps/github" becomes
// "deskpro-apps-github").
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "manifest.json"), "utf-8"));
const sentryRelease = `${manifest.name.replace(/^@/, "").replace(/\//g, "-")}@${manifest.version}`;

// https://vitejs.dev/config/
export default defineConfig({
  base: "",
  plugins: [
    react(),
    ...(
      process.env.SENTRY_DISABLED !== "true" && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
        ? [sentryVitePlugin({
          org: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          release: {
            name: sentryRelease,
            // Commit association needs VCS integration on the Sentry
            // instance - source maps must upload without it.
            setCommits: false,
          },
          // Keep builds hermetic: only talk to the configured Sentry instance.
          telemetry: false,
        })] : []
    ),
  ],
  server: {
    host: true,
    port: PORT,
    allowedHosts: true
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    // Hidden source maps: the .map files are still emitted for the Sentry
    // upload above, but the bundled HTML/JS/CSS carries no mapping URL and
    // no inline map, so nothing map-related leaks into the app package.
    sourcemap: "hidden",
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE") {
          return;
        }
        warn(warning);
      },
      plugins: [
        copy({
          hook: "writeBundle",
          targets: [
            { src: "./manifest.json", dest: "./dist/" },
            { src: "./DESCRIPTION.md", dest: "./dist/" },
            { src: "./SETUP.md", dest: "./dist/" },
            { src: "./icon.svg", dest: "./dist/" },
            { src: "./docs", dest: "./dist/" },
          ],
        }),
      ],
    },
  },
});
