# 同梱する部品

- **MediaPipe Tasks Vision 0.10.14**。Google の npm パッケージから JavaScript と WebAssembly を取り出しています。SDK の許諾文は [MEDIAPIPE-LICENSE.txt](./MEDIAPIPE-LICENSE.txt) を参照してください。[MediaPipe v0.10.14](https://github.com/google-ai-edge/mediapipe/tree/v0.10.14)
- **Face Landmarker**。Google が配布している `float16/1` の顔モデルをそのまま同梱しています。Google の開発者ガイドが案内するモデルカードに Apache License 2.0 と記載されています。配布元とモデルカード側のファイルは、どちらも SHA-256 が `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` です。[Google の開発者ガイド](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker#models) · [モデルカード](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker) · [モデル配布元](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) · [許諾文](./MEDIAPIPE-LICENSE.txt)
- **TrackIR / FreeTrack 互換読み口**。opentrack 2026.1.0 の配布物を使用しています。[出典](./trackir/README.md) · [許諾文](./trackir/LICENSE)
- **Electron** と **Koffi**。Electron / Chromium の許諾文はアプリのインストール先に、Koffi の許諾文はアプリ内の `node_modules/koffi/LICENSE.txt` に含まれます。[Electron](https://github.com/electron/electron) · [Koffi](https://github.com/Koromix/Koffi)
