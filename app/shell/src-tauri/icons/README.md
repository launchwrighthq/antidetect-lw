# Shell icons

`tauri.conf.json` reads the icons in this folder. `icon-source.png` is the 1024 pixel source: a
rack of the browser emblems, in the style of the engine icon (`engine/branding/product_logo.png`).
It was rendered with fal nano-banana-pro, with the engine icon as the style reference.

Every other file is a resize of `icon-source.png`: `32x32.png`, `128x128.png`, `128x128-2x.png`,
`icon.png`, `icon.ico` and `icon.icns`. `cargo tauri icon icon-source.png` writes the same set, but
names the 256 pixel file with an at sign. The publish audit reads that name as a mail address, so
rename it to `128x128-2x.png`. `tauri.conf.json` does not read that file.
