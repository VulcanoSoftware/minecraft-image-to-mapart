# MapArt Studio 

Turn any image into a Minecraft map art schematic, right in your browser. No server, no uploads – everything runs locally.

## Features

**Simple mode**
- Drag & drop, browse or paste (Ctrl+V) an image
- Choose the size in maps (1×1 up to 20×20)
- Pick a block template:
  - Full palette (best quality), Survival friendly
  - Wool only, Carpet only, Concrete only, Terracotta only
  - Concrete + Terracotta, Wool + Terracotta
  - Stained glass only, Wood planks only, Natural blocks, Grayscale
- Flat (2D) or 3D staircase builds
- **Import an existing schematic** (.litematic, .schem or .nbt) to view it without the source image: preview, colors, materials, placement helper, and export it to another format (for example .litematic → .schem or map files)
- Export to **.litematic** (Litematica), **.schem** (WorldEdit / FAWE), **.nbt** (structure block), **map_#.dat** (map files), PNG preview and CSV material list

**Advanced mode**
- Palette editor: turn every map color on/off and choose the block per color
- Minecraft version selection (Java 1.13 – 1.21.4+), filters blocks/colors and sets the DataVersion
- Fit modes (crop / fit / stretch), crop position, resampling, custom pixel sizes
- 14 dithering algorithms (Floyd–Steinberg, Atkinson, Jarvis–Judice–Ninke, Stucki, Burkes, Sierra family, Bayer ordered, noise), strength and serpentine scanning
- Color matching in CIELAB, CIEDE2000, OKLab, weighted RGB or plain RGB
- Brightness, contrast, saturation, gamma and hue adjustments
- Transparency handling (fill with a background color or leave empty)
- Staircase method: Valley (lowest possible build) or Classic
- Support blocks (only where needed / under every block / none), support and noobline block choice
- One file per map (zip), map-file-only mode with all 4 shades, starting map ID
- Material list with stacks and shulker boxes, colors used, placement helper for the map grid
- Preview with zoom, map grid, original view and compare slider; hover to see block info

## Hosting on GitHub Pages

The site is fully static. Either:

1. **Settings → Pages → Source: GitHub Actions** – the included workflow (`.github/workflows/pages.yml`) deploys on every push to `main`, or
2. **Settings → Pages → Deploy from a branch** – choose the branch and the `/ (root)` folder.

To run locally, serve the folder with any static web server (the Web Worker does not run from `file://`, the app then falls back to the main thread):

```bash
python3 -m http.server 8000
```

## Project structure

| File | Purpose |
| --- | --- |
| `index.html` | Page layout |
| `css/style.css` | Styling |
| `js/palette.js` | Map colors, blocks, versions and templates |
| `js/converter.js` | Image adjustments, color matching, dithering and staircase heights |
| `js/worker.js` | Runs the conversion in a Web Worker |
| `js/exporters.js` | Builds the 3D structure and writes .schem / .litematic / .nbt / .dat |
| `js/importer.js` | Reads .litematic / .schem / .nbt files and reconstructs the map |
| `js/nbt.js` | NBT reader/writer, gzip and zip helpers |
| `js/app.js` | User interface |

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.
