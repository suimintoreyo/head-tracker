# ヘッドトラッカー

Windows x64 の PC カメラ、または Android スマホのカメラで頭の向きと位置を読み取り、TrackIR 対応ゲームの視点を動かします。カメラ映像は、映した機器の中で処理されます。スマホを使うときも、PC に送るのは頭の向きと位置の数値だけです。インストール後はインターネットにつながなくても使えます。

## ダウンロードと開き方

Windows（64 ビット）で `-win-x64.exe` をダウンロードして開きます。インストールが終わったら、スタートメニューから「Head Tracker」を開きます。[GitHub のリリース](https://github.com/suimintoreyo/head-tracker/releases/latest)

インストーラーは Authenticode 未署名のため、開くときに Windows の警告が出ることがあります。GitHub Actions のビルド証明と SHA-256 は下の手順で確認できます。Android の USB ウェブカメラと Windows 実機でのゲーム連携は未確認です。

### ファイルが本物か確かめる

ダウンロードしたフォルダーで GitHub CLI のコマンドを実行すると、インストーラーと `SHA256SUMS.txt` がこのリポジトリの GitHub Actions で作られたことを確認できます。別の版ではファイル名を置き換えてください。[GitHub CLI](https://cli.github.com/)・[GitHub の案内](https://docs.github.com/ja/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)

```powershell
gh attestation verify .\head-tracker-0.2.0-win-x64.exe --repo suimintoreyo/head-tracker
gh attestation verify .\SHA256SUMS.txt --repo suimintoreyo/head-tracker
```

PowerShell の `Get-FileHash` で表示された値を、同じリリースの `SHA256SUMS.txt` と照らし合わせます。値が違ったらリリースページから取り直してください。[GitHub のリリース](https://github.com/suimintoreyo/head-tracker/releases/latest)

```powershell
Get-FileHash .\head-tracker-0.2.0-win-x64.exe -Algorithm SHA256
```

## 使い方

1. TrackIR の信号を出すほかのソフト（純正の TrackIR ソフトや opentrack など）を停止します。
2. アプリでカメラと更新頻度（30 / 60 Hz）を選んで「開始」を押します。
3. ふだんの姿勢で正面を向き「正面合わせ」を押します。ゲームの設定で TrackIR を有効にします。
4. 動きの大きさや向きが合わない場合は、角度・倍率・反転を調整します。「停止」でカメラとゲーム出力を止めます。

### スマホを Wi-Fi でつなぐ（Android）

スマホにアプリを入れる必要はありません。スマホの Chrome で開くページが顔を読み取り、同じ Wi-Fi の PC に数値を送ります。

1. スマホと PC を同じ Wi-Fi（または同じルーター）につなぎます。
2. アプリの「顔を読むカメラ」で「スマホ（Wi-Fi）」を選び、「開始」を押します。QR が出ます。
3. スマホのカメラで QR を読み、Chrome で開きます。「この接続ではプライバシーが保護されません」が出たら「詳細設定」→「アクセスする」を選びます。PC の中だけで作った証明書を使っているためで、2 回目からは出にくくなります。
4. スマホを顔の正面、30〜60 cm くらいに立てて置き、スマホで「開始」を押します。PC に「〜とつながっています」と出たら、ふだんの姿勢で「正面合わせ」を押します。
5. 追跡中はスマホの画面を消さず、そのページを開いたままにします。止めるときは PC かスマホの「停止」を押します。

初めて使うとき、Windows のファイアウォールの確認が出たら「プライベート ネットワーク」で許可してください。つながらないときは、PC の画面に出るほかのアドレスも試してください。会社や学校、ホテルなどの Wi-Fi では、機器どうしの通信が止められていて使えないことがあります。

- QR には合言葉が入っていて、合言葉のない接続は断ります。つなげるスマホは 1 台です。
- 使う通信ポートは 8772 番です（使用中なら次の空き番号）。PC の「停止」を押すと閉じます。
- スマホのカメラの画角によっては、前後の動きの大きさが PC カメラと少し違います。「動きの調整」の倍率で合わせてください。
- iPhone では、まだ確かめていません。

### Android を USB カメラとして使う

1. 「ウェブカメラ」に対応する Android を、データ通信対応の USB ケーブルで PC につなぎます。
2. スマホの USB 通知を開き、「USB の接続用途」で「ウェブカメラ」を選びます。[Google Pixel の公式手順](https://support.google.com/pixelcamera/answer/14274129?hl=ja)
3. ヘッドトラッカーで「カメラを探す」を押し、「PC カメラ」の一覧でスマホを選んでから「開始」を押します。トラッキング中は、先に「停止」を押します。

「PC のカメラ」で選べるのは、Windows がカメラとして認識する機器です。iPhone は Windows に USB ケーブルを挿すだけでは「PC カメラ」に出ません。

## 起動とビルド

Node.js 22.12 以降で `npm ci` を実行します。`npm start` で起動し、`npm test` でスマホとつなぐ部分を確かめ、`npm run dist:win` で `dist/` に Windows x64 のインストーラーを作成します。開発用の起動では macOS / Linux でもカメラと設定を確認できます。顔モデルは初回の起動準備またはビルド時に固定版を取得して SHA-256 を照合し、インストーラーに同梱します。

`core/` の追跡処理、設定仕様、角度メーターと Windows の接続処理は、別のリポジトリと共通のファイルを取り込んだものです。取り込み済みのファイルがここに含まれているので、そのままビルドできます（直すときは元の側で直してから `npm run sync-core` で取り込みます）。

リリースするときは `package.json` の版と同じ `v` 付きのタグを使います。GitHub Actions が Windows x64 用のインストーラーを作り、SHA-256 の一覧と、それぞれのビルド証明を付けて公開します。

[同梱する部品の出典と許諾文](./vendor/README.md)
