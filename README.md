# web-common

AkiPlayLab の Web アプリ向け共通ライブラリです。`@akiplaylab/web-common` は ESM の JavaScript と TypeScript 型定義を提供します。

## 導入

Node.js 22 と npm を使用します。リリース済みタグを使う場合の例です。検証中は `#v0.1.0` を 40 桁のコミット SHA に置き換えられます。

```sh
npm install "git+https://github.com/akiplaylab/web-common.git#v0.1.0"
```

Git 依存としての取得時は npm がビルド用の TypeScript を導入し、`prepare` で `dist` を生成します。この導入方法では npm のライフサイクルスクリプトを有効にしてください。アプリ側の lockfile をコミットして解決先の SHA を固定します。実行時依存や CDN は不要です。

## AudioLifecycle

```ts
import { AudioLifecycle } from '@akiplaylab/web-common';

const audio = new AudioLifecycle({
  enabled: () => settings.soundEnabled,
  release: reason => {
    stopAppSounds();
    if (reason === 'replace') disconnectAppAudioGraph();
  },
});
const unbind = audio.bindPageEvents();

function onTileAction() {
  const generation = audio.begin('pending');
  audio.play(generation, 150, (context, elapsedMs) => {
    scheduleDiscard(context, elapsedMs);
  });
  audio.play(generation, 150, (context, elapsedMs) => {
    scheduleDraw(context, elapsedMs);
  });
}

function onRoundEnd() {
  audio.cancel('stop');
}

function onSoundSettingChanged(enabled: boolean) {
  if (enabled) audio.prepare();
  else audio.mute();
}

function onUnmount() {
  unbind();
  audio.mute();
}
```

- `begin(mode)` は新しい世代を開始して `prepare()` を呼びます。`prepare()` と `begin()` はブラウザーのユーザー操作ハンドラー内で同期的に呼び出してください。
- `play(generation, maxDelayMs, schedule)` は正常時に同期的にスケジュールします。復帰中の要求は受付順に処理し、世代違いと期限切れを破棄します。コールバックには待機時間をミリ秒で渡します。音程、音色、音量、キュー内の各音の開始間隔はアプリ側で決めます。
- `cancel('pending')` は世代を無効化します。`cancel('stop')` はさらに `release('stop')` を呼びます。`begin(mode)` も同じモードを受け取ります。`mute()` は復帰中の要求を破棄して再生中の音を停止し、次回の復帰でクロック確認を有効にします。消音状態の維持は `enabled` で制御します。
- `bindPageEvents()` は `visibilitychange`、`pagehide`、`pageshow` を登録し、解除関数を返します。非表示時は保留音と再生中の音を破棄します。復帰時は既存コンテキストを確認します。イベントを独自に管理する場合は `hide()` と `show()` を呼べます。
- `createContext` でコンテキスト生成を差し替えられます。既定は `AudioContext` と Safari の `webkitAudioContext` に対応します。`release('stop')` では音を止め、`release('replace')` では旧コンテキストに紐づくノードや参照も解放してください。停止や解放の処理は複数回呼べるように実装してください。
- 復帰時は `resume()` を最大 220 ms 待ち、必要に応じて 60 ms 間隔で最大 2 回クロックを確認します。ブラウザーの自動再生制限により次のユーザー操作が必要な場合があります。Node.js 上では import とモックによる検証が可能です。実際の再生にはブラウザーの Web Audio API が必要です。

## 開発とリリース

```sh
npm ci
npm test
npm run typecheck
npm run build
npm pack
```

配布するコミットで CI とパッケージの利用確認を済ませ、`package.json` と lockfile のバージョンを揃えます。リリース時にそのコミットへバージョンタグを付け、GitHub にタグを push します。npm レジストリへの公開は不要です。

## 出典とライセンス

Block10 の復帰処理とテストを起点に、ページイベントの登録と解除、複数キュー、世代と期限、停止モードを共通 API にまとめました。Block81 の停止動作を取り込み、Mahjong5 の打牌・ツモ・和了などの複数キューを同一世代から受け付けられるようにしています。

- Block10 の固定コミットの [実装](https://github.com/akiplaylab/block10/blob/aa2430081d9597aa2a180de1b8d15a066ae4a21a/src/audio.ts) と[テスト](https://github.com/akiplaylab/block10/blob/aa2430081d9597aa2a180de1b8d15a066ae4a21a/tests/audio.test.mjs)
- Block81 の固定コミットの [実装](https://github.com/akiplaylab/block81/blob/725ddbf3d774071ad29e70404dd3cb77ead37a0b/src/audio.ts) と[テスト](https://github.com/akiplaylab/block81/blob/725ddbf3d774071ad29e70404dd3cb77ead37a0b/tests/audio.test.mjs)
- Mahjong5 の固定コミットの [実装](https://github.com/akiplaylab/mahjong5/blob/f3e6aeb8fdfc588bd302768f587581fd482c5840/src/audio.ts)

移植元の Block10 と Block81 と同じ MIT ライセンスと著作権表示を [LICENSE](LICENSE) に収録しています。
