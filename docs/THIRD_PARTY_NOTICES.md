# Third-party notices

PDF rendering and text selection use [PDF.js](https://github.com/mozilla/pdf.js), Copyright Mozilla Foundation, under the Apache License, Version 2.0. `src/components/pdf-text-layer.css` adapts the text-layer layout rules from PDF.js. The distribution includes the PDF.js license at `resources/app.asar/dist/pdf-assets/LICENSE`.

The renderer bundles React (MIT), Lucide (ISC), KaTeX (MIT), and smol-toml (MIT). The desktop runtime is Electron (MIT and bundled Chromium/Node.js components). Electron's bundled license files remain in the packaged app folder.

The GUI palette is based on Night Owl Light by Sarah Drasner (MIT). The license is included in [NightOwl-LICENSE.txt](licenses/NightOwl-LICENSE.txt).

Updates use electron-updater (MIT) and its production dependencies. Their package license files are included in `resources/app.asar/node_modules/`. The installer is generated with electron-builder and NSIS; these build tools are not bundled as application dependencies.
