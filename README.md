# web-common

AkiPlayLab の Web アプリ向け共通ライブラリです。`@akiplaylab/web-common` は ESM の JavaScript と TypeScript 型定義を提供します。

## 導入

Node.js 22 と npm を使用します。リリース済みタグを使う場合の例です。検証中は `#v0.2.0` を 40 桁のコミット SHA に置き換えられます。

```sh
npm install "git+https://github.com/akiplaylab/web-common.git#v0.2.0"
```

Git 依存としての取得時は npm が開発依存を導入し、`prepare` で `dist` を生成します。この導入方法では npm のライフサイクルスクリプトを有効にしてください。アプリ側の lockfile をコミットして解決先の SHA を固定します。共通ライブラリのコードはアプリのビルドに含まれます。

公開サブパスは `@akiplaylab/web-common/audio` と `@akiplaylab/web-common/analytics` です。それぞれ独立した ESM と型定義を持ち、利用しない機能はアプリのバンドルに含まれません。ルート `@akiplaylab/web-common` からの既存の音声 import も引き続き使えます。Git 依存として解析を使うには、解析を含むリリースタグかコミット SHA を指定してください。

## AudioLifecycle

```ts
import { AudioLifecycle } from '@akiplaylab/web-common/audio';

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

## Analytics

```ts
import { createAnalytics } from '@akiplaylab/web-common/analytics';

const analytics = createAnalytics({
  measurementId: appConfig.ga4MeasurementId,
  enabled: isPublicDeployment && analyticsAllowed,
});

void analytics.initialize();
window.addEventListener('online', () => void analytics.initialize());

function onAnalyticsSettingChanged(allowed: boolean) {
  analytics.setEnabled(isPublicDeployment && allowed);
}

function onRoundStarted() {
  analytics.track('round_started');
}
```

- 測定 ID と解析の有効条件はアプリから渡します。公開 URL の判定、GitHub Actions Variables からの設定注入、同意の取得やプライバシー表示、イベント名はアプリ側で管理してください。未設定・不正な ID や `enabled: false` では通信を開始しません。
- `initialize()` の呼び出しで Google タグを非同期に取得し、測定 ID ごとに初回の `page_view` を一度送ります。同じページに別途 Google タグを設置したり、初回表示をアプリから再送したりしないでください。SPA で画面遷移を手動計測する場合は、GA4 の拡張計測でブラウザー履歴変更に基づくページビューを無効にします。
- `setEnabled(enabled): void` は、値が変わったときに計測を切り替えます。ON は初期化を開始または再開します。OFF は同期的に [Google タグの停止フラグ](https://developers.google.com/tag-platform/security/guides/privacy#turn_off_google_analytics) を設定し、アプリからのイベントとタグの自動計測を停止します。送信を開始済みの通信は継続します。
- 同じページの同じ測定 ID には原則として一つのインスタンスを使います。複数使う場合はアプリ内で一つのインスタンスに `setEnabled()` を集約してください。停止フラグは同じ ID の全インスタンスに適用されます。追加のインスタンスは `enabled: true` で作成し、必要な時点で `initialize()` を呼びます。
- `initialize()` は初期化または再開に成功すれば `true`、無効・オフライン・読み込み失敗時は `false` を返します。オフラインになると自動計測も止まり、オンライン復帰後に `initialize()` を呼ぶと再開します。初期化前・OFF 中・オフライン中の `track()` は破棄します。独自のキューや再送はありません。Google タグの取得が失敗した場合はページを再読み込みするまで再取得しません。
- 広告のパーソナライズと Google シグナルは既定で無効です。イベント名・パラメーターには氏名、メールアドレス、電話番号などの個人情報を含めず、Google タグが取得するページ URL、クエリ、タイトルにも個人情報が入らないようにしてください。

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
