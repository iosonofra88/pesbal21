# PES 2021 — PS4 BAL Editor (Web)

100% client-side, static browser editor for decrypted **eFootball PES 2021** Become A Legend PS4 saves (`data.bin` or decrypted **GarlicSaves** `.zip` / `BL00000000` folders). Nothing is uploaded to any server: all binary parsing, editing, and ZIP packaging run locally inside your browser memory.

**Live App (GitHub Pages):** https://iosonofra88.github.io/pesbal21/

## Features

- **Direct GarlicSaves ZIP & `data.bin` support**: drop a decrypted GarlicSaves `.zip`, `BL00000000` folder, or `data.bin` and export a clean GarlicSaves-ready `.zip` (`data.bin` + `sce_sys/`) with fast zero-bloat packaging via `fflate`.
- **5 Languages (EN default + IT, ES, DE, FR)**: authentic in-game PES 2021 names for all **25 Abilities**, **13 Positions**, **41 Player Skills**, **7 COM Playing Styles**, **21 Playing Styles**, and **214 Nationalities** (`Country.bin`).
- **Live PES 2021 OVR & 6-Axis Hexagon Radar**: real-time OVR estimation and animated 6-axis comparison against **14,693** official PES 2021 players.
- **Interactive 2D Pitch Map**: click or keyboard-cycle (`A`/`B`/`C`) all 13 positions with instant visual pulse feedback.
- **Appearance, Boots & Base Copy**: **30** official `Boots.bin` models with colors/materials, `14` physique sliders (`P1..P14`), automatic `Edited Face` bit handling (`0` = editable in-game, `>0` = Base Copy active), and **35,486 Player IDs + 230 Legends** (`Player.bin` + save roster filter).
- **Motions & 4-Aspect Mixer**: mix Face, Physique, Animations, and Celebrations (`0–162`) with real PES 2021 player examples from **28,621** profiles plus persistent browser custom notes (`localStorage` + JSON import/export).

## How to Use on PS4

1. **Retail PS4 (GarlicSaves Online)**: copy your BAL save from PS4 to USB, compress `BL00000000` + `.bin` to `.zip`, decrypt on GarlicSaves Online, drop the decrypted `.zip` into this Web editor, export the clean GarlicSaves `.zip`, re-sign/encrypt on GarlicSaves Online, and copy back to PS4.
2. **Jailbroken PS4 (Apollo Save Tool)**: export decrypted save files, edit `data.bin` in this Web editor, download `data.bin`, and re-import & resign with Apollo.
