# On-device AI files (background removal)

Used by the "AI" option of a template's background swap. Runs fully offline on the booth PC; no photo leaves the computer.

| File | What | Licence | Source |
| --- | --- | --- | --- |
| `vision_wasm_internal.js` / `.wasm` | MediaPipe Tasks Vision runtime (WebAssembly) | Apache-2.0 (confirmed in the npm package.json) | `@mediapipe/tasks-vision` 1.2.3 |
| `selfie_multiclass_256x256.tflite` | MediaPipe Selfie Multiclass Segmenter (background, hair, body-skin, face-skin, clothes, others), 16 MB | Apache-2.0 per a third-party model page; **Google's own model card for this exact file was not found: verify it before selling** (see https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter) | https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite |

Compared on a hard group photo: the multiclass model kept costume hats and overlapping people; the small binary selfie model (`selfie_segmenter`, 249 KB) and DeepLab v3 lost parts of them.
Do NOT swap in RMBG-1.4 / RMBG-2.0 (BRIA): their weights are non-commercial without a paid licence.
Packaged by `forge.config.cjs` (`extraResource`) and served to the window only through the internal `koko-ai://` protocol (a fixed list of file names).
