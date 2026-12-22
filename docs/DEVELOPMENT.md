# 開発・配布の手順

使うだけの場合は、[Code → Download ZIP](https://github.com/ecleaire/Game-Portal-offline/archive/refs/tags/v0.27.114.zip)を展開し、`HTML/プレイ用/GAME-PORTAL-PLAY.html` を開きます。配布ZIPから開発コード・テスト・Git用設定を除外しています。開発するときは `git clone https://github.com/ecleaire/Game-Portal-offline.git` で取得してください。以下はソースを変更する人向けの手順です。

## 準備・検証

Node.js 22以上を使用します。Windows / macOSの自動検証ではNode.js 24を使用しています。

```sh
npm ci
npm run prepare:runtime
npm run prepare:test-games
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

`prepare:runtime` は初回のみ公式配布物を取得し、`offline-html/runtime-lock.json` のSHA-256と照合します。キャッシュは `.tools/offline-runtime`、変更先は `OFFLINE_RUNTIME_CACHE` で指定できます。Node.js 24で環境変数のプロキシを利用する場合は `NODE_USE_ENV_PROXY=1` を設定してください。通常の `build` は取得済みキャッシュを使い、ネット取得しません。

Godotの実書き出しテストにはPython 3を使用します。`prepare:test-games` は公式Godot 4.3テンプレートの必要部分を取得し、SHA-256を照合して `.tools/godot` にキャッシュします。テスト後のゲーム実行中に外部から取得する処理はありません。新規作成した最小シーンのソースは `tests/fixtures/godot43/` にあります。

WindowsのEXEゲーム用補助はWindows上でビルド・検証します。

```sh
npm run build:windows
npm run test:native
```

Windows補助のビルドには.NET FrameworkのC#コンパイラーが必要です。

Windowsアプリ（ベータ版）の開発は[デスクトップ版の開発手順](DESKTOP.md#開発する人へ)を参照してください。HTML版とは別に `node scripts/build-desktop.mjs --prepare` で生成します。画面やデスクトップ用ソースを変えた場合はEXEを再ビルドし、`node scripts/verify-desktop.mjs` と `npm run test:desktop` で確認します。

MacアプリとHTML用の起動補助はmacOS上で、XcodeのコマンドラインツールとCMakeを使ってビルドします。初回だけ、固定SHA256で照合した公式CEF SDKを取得します。アプリの利用時にダウンロードは行いません。

```sh
npm run build:macos
node tests/mac-desktop.mjs
npm run test:native-folder
```

Intel・Appleシリコン共通のバイナリーを生成します。最低対応OSはIntelがmacOS 10.14、AppleシリコンがmacOS 11です。ビルド先とアプリ情報はscripts/mac-system.mjsでそろえ、Mach-OとInfo.plistの両方を検査します。Windowsでフォルダー自動接続を検証するときも `npm run test:native-folder` を実行してください。

Intel Mac用 `.app` はIntel Mac上で `node scripts/build-mojave.mjs` を実行して生成します。`node scripts/verify-mojave.mjs` でIntel・macOS 10.14の最低条件、内蔵HTML・ライセンス・ソースのハッシュを照合します。macOS上のCIではアプリの署名検査、実Firefox ESR 115と公式Chrome for Testing 116でのゲーム起動・セーブ保持・再読み込み・接続復旧も検証します。テスト用ブラウザーの取得は `node scripts/prepare-mojave-test.mjs`、Firefox ESR検証は `node tests/mojave-esr-browser.mjs`、フォルダー接続検証は `node tests/native-folder-browser.mjs` です。Chrome for Testingは公式の署名なしテスト用ビルドを固定ハッシュで照合し、配布物には含めません。

## 公開するファイル

| 場所 | 内容 |
| --- | --- |
| `HTML/プレイ用`・`HTML/クリエイター用` | そのまま開くHTMLと起動補助 |
| `Windows/プレイ用`・`Windows/クリエイター用` | Windowsアプリとライセンス |
| `Mac/プレイ用`・`Mac/クリエイター用` | Macアプリのbundle全体（実行ファイル・HTML・ライセンス・署名） |
| 各用途の `_内部ファイル/`・Macアプリ内 | 必要なランタイム・ライセンス・署名 |
| `offline-html/` / `assets/` | HTML・画面・実行処理のソース |
| `scripts/` / `tests/` / `.github/` | ビルド・検証・CI |
| `docs/` | 利用・運用・開発の資料 |

ビルドは配布物を最上位と `offline-release/` に生成します。生成物を直接編集せず、ソースを変更して再ビルドしてください。環境・用途別フォルダーの配布物をGitへ含めます。最上位の作業用ファイルは追跡しません。`offline-release/` と `source-release/` はローカル出力です。

アプリの版を変える場合は `package.json`・`package-lock.json`・`offline-html/compatibility.js`・README・利用案内の表記をそろえ、HTML・Windows補助・Mac補助を同じ版で作り直してください。

```sh
node scripts/verify-distribution.mjs
npm run source:package
```

`verify-distribution` は最上位HTMLとビルド出力の一致、ライセンス、Windows・Mac補助の版とMacの対応アーキテクチャー・OS条件を確認します。ソースZIPは `source-release/GAME-PORTAL-SOURCE.zip` へ出力し、ファイルごとのハッシュを記録します。

公開後は実際のCode ZIPをダウンロードし、展開したHTMLフォルダー内の両方のHTMLの起動とバージョンを確認してください。GitHub Actionsは開発時の自動検証用です。利用者のダウンロード操作には使いません。

ゲーム本体・個人セーブ・認証情報・ローカル作業資料はGitや配布ZIPへ含めないでください。

[資料一覧へ戻る](README.md)

## プレイ専用版・クリエイター版の配布

HTMLビルドは `GAME-PORTAL.html`（クリエイター版）と `GAME-PORTAL-PLAY.html`（プレイ専用版）を生成します。Windowsビルドも用途ごとにEXEを生成し、Macビルドは各OS向けにプレイ専用・クリエイターの署名済みアプリを作成します。`node scripts/verify-distribution.mjs` で役割・内蔵HTML・バージョンを確認します。プレイ専用版はゲームの追加・変更をUIと保存処理の両方で制限し、セーブ共有に必要な保存だけを許可します。新しいUIを追加したときは、プレイ専用版に管理用の操作が表示されないか確認してください。

追加検証：`node tests/offline-html/editions-browser.mjs`、Windows上では `node tests/desktop-player.mjs`。どちらも3回のプレイ・保存・再起動を確認します。Windowsのテストでは、アプリへの直接の変更要求も拒否されることを確認します。Mac実機の操作・実NAS・別PCの実権限は自動テストでは代替できません。

配布ファイルは `Windows`・`Mac`・`HTML` の各用途フォルダーに追跡します。ビルドと既存の検証コマンドが使う最上位の生成ファイルは作業用で、Gitには含めません。`scripts/distribution.mjs` が展開・配置・一致検証を行います。配布フォルダーの目印は `_内部ファイル/GAME-PORTAL-DISTRIBUTION.json` です。旧配置の目印も読み取れます。`.gitattributes` の `export-ignore` により、Code ZIPには実行用・利用案内だけが残ります。`git archive --format=zip --output=.tools/distribution-check.zip HEAD` と `node scripts/verify-code-zip.mjs .tools/distribution-check.zip` で起動用ファイル・内部ファイルの配置とMac実行権限を確認してください。

## NASの実機検証

実作品と分けたテストフォルダーと2台のPCを使います。以下は運用前の検証項目で、実機での成功記録ではありません。

1. 共有先設定から未設定PCが自動接続でき、個別設定済みPCは切り替わらないこと。
2. 投稿・編集・本体更新が反映され、編集中・プレイ中の画面やIDを勝手に変更しないこと。
3. 同じ最新版のWindows・Macアプリで同じ作品の編集を開き、同時に保存します。一方が保存中または設定が更新済みと表示され、確定した設定と履歴が残ることを確認します。Windows同士・Mac同士・WindowsとMacの組み合わせで繰り返します。
4. 読み取り中の切断で中止・別保存先への接続ができること。
5. 保存確定時と読み戻し時に接続を切り、再接続後に「保存結果を確認」を押します。確定済みは再保存せず、未反映のときだけ再試行できることを確認します。結果を確認する前に別PCで編集した場合は、その設定を保持することも確認します。
6. セーブ同期と競合選択、ゲーム本体更新・旧版復元、保管フォルダー全体の移行を確認すること。
7. 共有設定の保存中に別PCから変更を拒否し、強制終了後に再保存できること。旧版ロックは全旧版終了の確認後だけ解除し、未知の内容は残すこと。

OS・アプリ版・NAS／SMB設定・期待結果・実結果を記録します。CIの模擬障害・別プロセス検証は、実NAS・別PCの権限や排他動作を保証するものではありません。私的な接続情報・作品・セーブをGitや配布物へ含めません。

## Windows の配布署名

Smart App Control を有効にした PC 向けには、[Microsoft の署名要件](https://learn.microsoft.com/windows/apps/develop/smart-app-control/code-signing-for-smart-app-control)を満たす公開信頼のコード署名証明書を用意します。自己署名や社内だけで信頼した証明書は使いません。Windows SDK の Signing Tools と PowerShell 7 を使用します。秘密鍵は認証局指定のトークン等で管理し、Git やチャットには入れません。

1. 配布用のコミットとそのビルド元をレビューします。Windows と HTML の変更は先にコミットします。
2. 署名用 PC の個人ストアで対象の発行者と拇印を確認します。端末ストアなら Sign にも Verify にも -Store LocalMachine を指定できます。
3. 以下の Sign で、HEAD の Windows と HTML を offline-release 内の別フォルダーに展開します。プレイ用、クリエイター用、起動補助の3種類に SHA-256 とタイムスタンプを付け、補助 EXE を両版に反映します。認証局が求める本人操作は発行者が行います。

~~~powershell
Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Select-Object Subject,Thumbprint,NotAfter
$publisher = Read-Host '発行者の拇印'
pwsh -File scripts/windows-sign.ps1 -Mode Sign -Thumbprint $publisher
~~~

4. 成功時にできる ZIP は Windows アプリ用です。全版配布には表示された work 内の EXE 4か所を同じ相対パスにコピーし、以下を実行します。署名後にビルドをやり直す場合は再署名します。ZIP 化後にも展開し、署名検査と Smart App Control が有効な別の Windows 11 PC で起動・保存・再起動を確認します。

~~~powershell
pwsh -File scripts/windows-sign.ps1 -Mode Verify -Thumbprint $publisher
~~~

引数なしの Check は現在の配布ツリーの署名とタイムスタンプを検査します。証明書のローカル検証だけでは Smart App Control での許可は保証できません。v0.27.114 の既存配布物は未署名です。

### Windows の起動失敗を調べる

ブロックされた PC で、警告の時刻と対象ファイルを確認します。まず EXE のプロパティで「デジタル署名」を確認し、イベント ビューアー → アプリケーションとサービス ログ → Microsoft → Windows → CodeIntegrity → Operational の同時刻の記録を確認します。監査記録だけではブロックを断定できません。保護設定は変更しません。

PowerShell 7 でスクリプト実行が許可されている場合、リポジトリのルートから次の読み取り専用診断も使えます。指定した EXE は実行しません。スクリプトが拒否された場合は上記の画面で確認してください。

~~~powershell
pwsh -NoProfile -File scripts/windows-diagnose.ps1 -Exe 'Windows/プレイ用/GAME-PORTAL-PLAY.exe'
~~~

Sign は作成した Windows ZIP を再展開し、検証済みの署名後 EXE との SHA-256 一致と署名を再度検査します。検証が終わるまで candidate.zip は配布しません。

## SignPath Foundation 無料枠の申請準備

現在は申請済みで審査待ちです。公開信頼証明書を自分で用意する手順とは別に、[無料枠の条件](https://signpath.org/terms)と[申請フォーム](https://signpath.org/apply)を確認してください。申請にはプロジェクト所有者の判断と審査が必要です。

- 対象は GAME-PORTAL.exe、GAME-PORTAL-PLAY.exe の2本。HTML用の起動補助、ゲーム本体、第三者のDLL単体は申請しません。
- 全権利者の同意を確認して自作部分のOSI承認ライセンスを決め、ルートの LICENSE と配布物のライセンス表示を整えます。WebView2 SDK、Pyodide、Pyxel、Mac同梱部品の各条件と由来も確認し、適格性に疑問があれば財団に照会します。
- GitHubとSignPathで全員の多要素認証を有効にし、開発者、レビュー担当、署名承認者を決めます。READMEとリリースページの Code signing policy に各担当者、プライバシー方針、財団指定のクレジットを記載します。未承認の段階で署名提供済みと表記しません。
- 保存先は利用者指定のローカルまたは共有フォルダーです。端末内の設定やセーブ、利用者が指定した共有先への同期、WebView2等の第三者コンポーネントの通信とプライバシーについても方針に含めてください。

申請用の英語説明案

> GAME PORTAL Offline is a desktop launcher for locally stored games. The creator edition manages the game collection and the player edition runs games. Both Windows executables are built from the same repository on GitHub-hosted Windows runners. We request signing for these two project executables only. They embed the Microsoft WebView2 SDK components and the offline HTML runtime. Please confirm eligibility of our bundled dependencies before onboarding.

### 採択後

1. [公式GitHub連携](https://docs.signpath.io/trusted-build-systems/github)のアプリをこのリポジトリだけに許可します。SignPath側の成果物設定で上記2ファイルのみを指定し、製品名 GAME PORTAL と desktop/desktop.json の version に一致する製品バージョンを強制します。手動承認を必須にします。
2. GitHub環境 signpath は main のみに制限し、提出専用の SIGNPATH_API_TOKEN を環境シークレットに登録します。環境変数に SIGNPATH_ORGANIZATION_ID、SIGNPATH_PROJECT、SIGNPATH_POLICY、SIGNPATH_ARTIFACT_CONFIGURATION、SIGNPATH_PUBLISHER（証明書のSubject全文）を登録します。コードやチャットに秘密情報を残しません。
3. レビュー済みの main から desktop.yml を手動実行します。request_signing をオン、use_prebuilt をオフにします。通常のpushは署名を依頼しません。SignPathでコミットと対象を確認し、承認します。
4. desktop-signed には検証済みの2本だけが入ります。正式配布時は該当するWindows版の各フォルダーにライセンス類と共に配置し、展開後の署名・動作を確認します。従来の未署名成果物との取り違えに注意してください。自動公開はありません。

## Godot 4.4〜4.8 の Web 互換性テスト

4.3 のテストは従来どおり `scripts/prepare-godot-test.py` と `node tests/offline-html/godot-browser.mjs --large` を使用します。次の追加テストでは、各版で同じ3Dシーンを新規に書き出します。

1. バージョンごとに新しいプロジェクトを用意し、`tests/fixtures/godot43/large3d/` の main.tscn と main.gd をコピーします。既存の index.pck はコピーしません。メインシーンを main.tscn、レンダラーを Compatibility、表示サイズを 320 × 240 にします。
2. 対応する公式テンプレートで Web の Thread Support・Extensions Support・PWA をオフに設定します。「プロジェクトのエクスポート」でプロジェクト外の空フォルダーに index.html を出力します。
3. 出力一式を ZIP 直下に入れ、例として 4.8-stable は `.tools/godot/matrix/4.8.zip` に置きます。バージョンはファイル名から指定するため、書き出しログのエディターとテンプレートの版を確認してください。テンプレートと ZIP はコミットしません。
4. リポジトリ直下で以下を実行します。

```powershell
foreach ($version in '4.4.1','4.5.1','4.6.2','4.7.2','4.8') {
  node tests/offline-html/godot-browser.mjs "--version=$version"
  if ($LASTEXITCODE) { throw "Godot $version failed" }
}
```

クリエイター用とプレイ用のHTMLをChromiumで開き、初回起動、再読み込み、一覧に戻って再プレイの各回で描画後のシーン通知、canvas、セーブの引き継ぎ、親画面からの隔離、外部通信の有無を検査します。セーブはテスト用の localStorage 値で確認します。ソフトウェア描画による機能確認であり、各PCのGPU性能や個々のゲーム固有の機能は別途検証が必要です。

### WindowsでのGodot 3D起動

WebView2で再生用のZIP（4 MiB以上）と展開済みのWASM・PCK（1 MiB以上）を読み取り専用で開きます。[WebView2のファイルハンドル](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2environment#createwebfilesystemfilehandle) は保管先とパスを検証した後、ランチャー本体だけに渡します。ゲームにはハンドルを渡しません。毎回新しいスナップショットを取得し、取得できない環境では既存の転送方法を使用します。ZIPの展開制限、保存処理、HTML単体版とMac版の読み取り方法は維持します。

Windowsでテスト用Godot.zipを用意して node tests/desktop-godot.mjs --direct を実行します。WebView2が読み取りを許可する作業フォルダーを使います。直接参照で全体転送が発生しないことと、拒否時の代替経路を確認します。速度比較では同じPCと保存先でゲーム選択からシーンの起動通知までを測ります。未使用素材の量や圧縮方式で効果は変わります。
