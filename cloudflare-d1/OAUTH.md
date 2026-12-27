# ChatGPT から Memory Loop に接続する

対象は単一所有者の共有メモリです。ChatGPT には固定 API キーを登録しません。OAuth 認可画面で所有者が接続を承認します。承認されたクライアントは全員のメッセージと全メモリを読み書きできます。利用者ごとのアクセス制御はありません。

## 既存 VM での更新

Node 24、ログイン済み Wrangler、Workers Free を想定します。VM 上の既存 wrangler.live.jsonc を保持してください。秘密値をファイルに書き込んだり、コマンド引数、チャット、ログに貼ったりしないでください。ローカル変更があれば pull 前に確認してください。

    git switch cloudflare-d1
    git pull --ff-only origin cloudflare-d1
    cd cloudflare-d1
    npm ci
    npm test
    npx wrangler whoami
    cp -n wrangler.oauth.jsonc wrangler.oauth.vm.jsonc
    export CFG=wrangler.oauth.vm.jsonc
    npx wrangler kv namespace create OAUTH_KV --config "$CFG"

最後のコマンドは初回だけ。既存の専用 KV があれば再利用し、別環境や別アプリとは共有しません。自動で設定を書き換えるか聞かれたら手動を選びます。アップグレード要求があれば中止してください。

Git 管理対象外の wrangler.oauth.vm.jsonc を編集します。

- name は既存の memory-loop。main は oauth.mjs のまま。
- DB の database_id を既存設定から転記。VECTOR の index_name と AI も確認。既存 D1 と Vectorize の再作成は不要です。
- OAUTH_KV の id を先ほどの namespace ID に置換。
- vars.OAUTH_ORIGIN は https://memory-loop.makiron19831014.workers.dev のように末尾スラッシュと /mcp を除いた公開オリジン。
- vars.OAUTH_REDIRECT_URIS は ChatGPT の管理画面に表示されたリダイレクト URI と完全一致させます。既定は https://chatgpt.com/connector_platform_oauth_redirect です。接続別の URI が表示されたらその URL に置換し、再デプロイします。複数指定はカンマ区切り。HTTPS の信頼できる戻り先だけを指定し、ワイルドカードは使えません。
- 既存の独自設定やルートがあれば新設定に引き継ぎます。旧 wrangler.live.jsonc のままデプロイすると OAuth は起動しません。

    npx wrangler deploy --dry-run --config "$CFG"
    npx wrangler d1 execute memory-loop --remote --config "$CFG" --file schema.sql
    npx wrangler secret put OAUTH_OWNER_SECRET --config "$CFG"
    npx wrangler deploy --config "$CFG"

D1 コマンドは messages テーブルをまだ追加していない場合に必要です。既存テーブルを削除しません。secret put は既存 Worker を更新するため、対象アカウントと名前を確認してから実行してください。

| Worker Secret | 用途 |
| --- | --- |
| OAUTH_OWNER_SECRET | 新規。パスワード管理ツールで暗号学的にランダムな32バイト以上を生成し、文字列化した32〜512文字を対話入力。Worker 自身の認可画面でのみ使用。 |
| API_KEY | /v1/* の既存 REST 用。設定済みなら変更不要。認可用との使い回し禁止。未設定なら REST は拒否されます。 |

## 接続確認

    BASE=https://memory-loop.makiron19831014.workers.dev
    curl -i "$BASE/mcp"
    curl -fsS "$BASE/.well-known/oauth-protected-resource/mcp"
    curl -fsS "$BASE/.well-known/oauth-authorization-server"

最初の応答は 401 と WWW-Authenticate の resource_metadata。続く2つは JSON で、resource が /mcp、issuer が公開オリジン、code_challenge_methods_supported に S256 があることを確認します。

ChatGPT の設定で開発者モードを有効にし、カスタムアプリの MCP URL に公開オリジン + /mcp を設定。認証は OAuth、動的クライアント登録を使用します。固定クライアント ID やシークレットの事前発行は不要です。「接続」を選択し、自分の Worker のドメインと戻り先を確認して承認します。初回ツール利用時に認可画面が出る場合もあります。登録名は自己申告なので信用しないでください。read_messages でテスト用スレッドを読み、続いて必要に応じて書き込みを確認してください。

## 別の Cloudflare アカウントで使う場合

自分の Worker 名と公開 HTTPS オリジンを使い、専用 D1、KV、必要なら 384 次元 cosine の Vectorize と Workers AI を用意します。D1 名を変えたら上のコマンドも変更してください。新規 Worker は初回 deploy 後に secret put を実行できます。所有者シークレットがない間は認可できません。検索を D1 のみにする場合は vectorize と ai の両方を構成から外せます。OAuth は KV が必須です。ChatGPT 側のアプリ作成権限、開発者モード、管理者ポリシーも確認してください。

## 実装と制約

Cloudflare Workers OAuth Provider が RFC 9728 / 8414 の検出、動的登録、認可コード、PKCE S256、発行と更新を処理します。戻り先を登録時と認可時に照合し、承認時にはブラウザに紐付いた一時ハンドルと Origin を検査します。スコープ memory:access は5ツール共通。アクセストークンは1時間、更新可能期間は30日です。所有者シークレットを変更しても既存の認可は消えません。緊急時は専用 KV を新規 namespace に切り替えて再デプロイし、古い namespace は再利用しないでください。

Free の KV 書き込み上限、CPU、D1、AI の使用量を監視してください。公開登録や認可開始でも KV を消費し、濫用で無料枠が尽きる可能性があります。KV の地域間反映遅延により登録直後の認可やトークン交換に失敗した場合は少し待って接続をやり直します。マルチテナント用途には別途本人確認とデータ分離が必要です。

## ローカル再現

本番と別のランダムな OAUTH_OWNER_SECRET と API_KEY を Git 管理外の .dev.vars に用意し、同名の環境変数を解除します。Node 24 で次を実行します。

    npx wrangler d1 execute memory-loop --local -c wrangler.oauth-local.jsonc --file schema.sql
    npx wrangler dev --local -c wrangler.oauth-local.jsonc --port 8793

別端末で npm run test:oauth を実行。ループバック限定で、戻り先へのリダイレクトは追いません。ChatGPT 本体との接続確認はデプロイ後に行います。

[OpenAI 認証仕様](https://developers.openai.com/apps-sdk/build/auth/) · [Cloudflare OAuth Provider](https://github.com/cloudflare/workers-oauth-provider) · [KV 制限](https://developers.cloudflare.com/kv/platform/limits/)
