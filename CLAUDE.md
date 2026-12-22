# head-tracker（ヘッドトラッカー）

PC のカメラで頭の向きと位置を読み取り、TrackIR 対応ゲームの視点を動かす Windows 向け Electron アプリ。

## 主な場所
- `app/`：Electron 本体　`ui/`：画面　`core/`：追跡処理（線画アバターから同期したファイル）
- `scripts/`：同期・準備用スクリプト　`vendor/`：同梱部品（出典は `vendor/README.md`）
- 使い方は `README.md`

## 実行とビルド（Node.js 22.12 以降）
```sh
npm ci
npm start             # 開発用の起動（macOS でもカメラと設定は確認できる）
npm test              # スマホとつなぐサーバー（app/phone-server.mjs）のテスト
npm run dist:win      # dist/ に Windows x64 のインストーラー
npm run sync-core     # core/ を線画アバター（~/dev/simply_face_tracking）から取り込み直す
```
`core/` は直接直さず、元の simply_face_tracking 側で直してから同期する。リリースは `package.json` の版と同じ `v` 付きタグで GitHub Actions が作る。

- あとで「なんでこうしたんだっけ」となりそうな設計の決定をしたら ADR（`docs/adr/`）に書く。その辺りの設計を変える前には関係する ADR を読む。小さな変更には要らない
