# mprint

Make button pins: add a sheet of pin designs (or single pictures), tap the pins you want, and
print a page of them at actual size, with dashed cut lines and a 2-inch ruler.

Live at https://mprint.itsybit.se (and https://prototype.itsybit.se/mprint/).

At home, the pink "At home? Print on the studio printer" button opens itsyPrint's pin printer
(http://192.168.1.108:8631/pins), which prints straight on the Epson.

Everything runs in the browser, on any phone, nothing to install: circle finding, the AI
sharpener (Real-ESRGAN anime model on ONNX Runtime Web 1.20.1, WebAssembly) and the PDF (jsPDF).
Pictures never leave the device.

- `src/web/`: the page. `node scripts/check.mjs` checks it.
- Pushing main deploys `src/web/` by FTP to `/mprint/` and `/prototype/mprint/`.
- `web.config` gives IIS the `.wasm` and `.mjs` types.

Started as a Claude artifact. Printing straight to the studio Epson is planned as itsyPrint's
pin mode (Event Book book m_mx9de5hik1lux, context "mprint").
