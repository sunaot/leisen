# CLAUDE.md — 社内ナレッジ検索基盤

このリポジトリは、社内ナレッジをLLMが権限透過で検索できるようにするOSS基盤(MCP Gateway + コネクタ群 + Orchestrator + 汎用検索層)のモノレポである。複数社がそれぞれシングルテナントで導入する。作業前に必ず `docs/product-design.md` の「2. プロダクト原則」、`docs/product-design-v2.md`(OSS化・複数社導入の差分)、`docs/product-design-v3.md`(2026-07-05レビュー反映差分: 認可方式・監査・プライバシー・Slack)を読むこと。

## 不変条件(違反するコードは書かない)

1. **認可は常にデータソースに委譲する。** 独自の権限モデル・ACLの複製や同期を実装しない。ソースAPIの呼び出しは必ず利用者本人の資格情報で行う。資格情報の取得方式はソースごとに異なる(ADR-010)。認可判定が本人に対して行われることが本質であり、サービスアカウント系資格情報(例: ドメインワイド委任)の使用はADRで明示的に承認された方式に限る。
2. **全ツール呼び出しを監査ログに記録する。** Gatewayを経由しないソースアクセス経路を作らない。監査ログの書き込み失敗時の挙動はADR-011に従う。
3. **未認可候補をSearch Backend Adapterの外に出さない(ADR-012)。** 内容だけでなく件数も対象。Connector / Gateway / Orchestrator / LLM / 監査ログ / デバッグログ / メトリクスのいずれにも出さない。唯一の例外はADR-011が定める分離テレメトリ。
4. **キャッシュキーには必ずuserIdを含める。** 検索結果・fetch結果・認可照会結果をユーザー間で共有しない。
5. **コネクタのツールIF(`search`/`fetch`/`list`/`describe`)を変更する場合は必ずADRを書く。** 内部実装の差し替え(ネイティブ検索→検索層)でIFを壊さないことがPhase 2の前提。
6. **秘密情報(トークン、APIキー)をログ・コード・テストフィクスチャに含めない。** `AuthContext` / `Credential` を `JSON.stringify` 等で直接シリアライズしない。ログ・エラー・デバッグ出力には必ず `redactAuthContext()` を使う。
7. **Slack(RTS/公式MCP)経由で取得したデータを永続化しない(ADR-014)。** 本文・スニペットに限らず、permalink・channel名/ID・user名/ID・file名・timestamp(thread_ts含む)等のSlack由来メタデータも対象。監査ログ・評価ログ・キャッシュ・カタログ/マップ生成の入力・最終回答の永続履歴のいずれにも含めない。documentId等がSlackメタデータ由来の場合は不可逆化する。
8. **個社差分をコアに入れない(ADR-005)。** 差分は deployment.yaml と3つのプラグイン境界(Connector / IdP Adapter / Search Backend)でのみ吸収する。マルチテナント機構は実装しない(1デプロイ=1社)。
9. **2社以上で再現した要件のみコア化する。** 1社要件は contrib/ またはその導入のフォークで対応する。

## リポジトリ構成

- `packages/connector-sdk` — コネクタ共通IF・型定義(v0.7、ADR-016 追補2・ADR-024 の `api_key`・ADR-017 追補 1 の検索の仕様の専用フィールド `searchSpec` とその検査 `checkSearchSpec`。ADR-026 の検索プロファイルと検索の通知は ADR-026 追補 2 で廃止)。全コネクタはここに依存する
- `packages/audit` — 監査ログの共通モジュール(2層モデルのスキーマ、docId 不可逆化、生クエリ表、保持期間、sink、JSONL ストア。ADR-019 決定10 で Gateway から切り出し)。依存は zod と Node 標準のみで、`proxy/`・`idp/`・`config/`・MCP SDK・connector-sdk を import しない(`npm run lint:imports` で検査)
- `packages/gateway` — MCP Gateway(認証、IdP Adapter、監査ログの書き手、ルーティング)
- `packages/connector-*` — 各データソースのMCPサーバー(今後追加)
- `docs/adr/` — アーキテクチャ決定記録。設計変更時は必ず追記。ADR-009は欠番(削除済み番号の再利用を避ける)
- `docs/backlog/` — タスク定義。各タスクに受け入れ条件がある
- `.claude/` — サブエージェント定義とhooks(ガードレール)
- `scripts/guard/` — hooks から呼ばれる検査スクリプト

## 開発ルール

- TypeScript strict。`any` の使用は理由コメント必須
- テスト: vitest。新規モジュールはユニットテスト必須。認可分岐(トークン欠落、権限外)のテストを最優先で書く
- 単一パッケージのテスト実行: `npm test -w @leisen/gateway` / `npm test -w @leisen/connector-sdk`
- コミット前に `npm run build && npm test` が通ること
- 外部SaaSのAPIクライアントは必ず薄いラッパー越しに使い、レート制限・タイムアウトをGateway設定から注入可能にする
- 1タスク=1ブランチ=1PR。PRにはbacklogのタスクID(T-xxx)を含め、`.github/PULL_REQUEST_TEMPLATE.md` のチェックリストを埋める

## タスクの進め方

1. `docs/backlog/` の該当タスクを読み、受け入れ条件を確認する
2. 設計判断が必要ならまずADRドラフトを書き、人間のレビューを求めて停止する
3. 実装 → テスト → 受け入れ条件のセルフチェック結果をPR説明に記載する

## 現在のフェーズ

**実装前ゲート(T-000a/b/c)は完了(2026-07-12、ADR-010/013 Accepted)。Gateway土台(T-001 / T-002 / T-010 / T-003)と昇格判定レポート(T-014)はmainにマージ済み。** 現在はコネクタ・Orchestrator・リファレンスデプロイに進む段階。順序と制約:

**main の状態(2026-10-12 更新):** PR #14(2026-10-08 マージ)で、T-003 の HTTP 配線、起動コード(`leisen-gateway serve/validate`、README「手元で動かす(5分)」)、T-019 GitHub コネクタ(モックテスト済み・実疎通は GitHub App 承認待ち)、T-007 Orchestrator(`packages/orchestrator`、`leisen-ask` CLI)、T-012 リファレンスデプロイ(`deploy/`、`docs/install.md`、CI の `reference-deploy` でイメージのビルド・compose 起動・スモークを確認)、T-021(ADR-018 に基づく Orchestrator の MCP サーバー化 `leisen-ask serve` と LibreChat overlay)が main に入った。モック IdP + 開発用コネクタで Gateway と leisen-ask が手元で動く。**2026-10-08: 実モデルで出典付きの回答を初めて確認した**(LM Studio + Qwen3.6 27B 系、合成コーパスの 4 問、探索プロンプト v3 で 4 / 4 合格。`docs/eval/2026-10-08-explore-v3.md`、PR #43 / #44)。手元の回帰チェックは dev-eval(`packages/orchestrator/README.md`)。Claude API での実走は未確認(資格情報待ち)。Orchestrator の LLM バックエンドは設定で選ぶプラグイン境界(Anthropic / OpenAI 互換)。ADR-017・ADR-018 は Proposed で人間レビュー待ち。LibreChat overlay のブラウザでの通し確認(ログイン → ask → feedback)は人手。T-003 レビューの minor-6(リクエスト期限)・minor-7(拒否応答の connection: close)は `http.ts` 未変更のまま残り、公開前はリバースプロキシで緩和する(docs/install.md §6)。**2026-10-09(issue #17、オーナー決定)**: `audit.sink: stdout` は `NODE_ENV=production` で拒否、IdP への平文 http はループバック以外で `idp.adapter.confirmPlainHttp: true` 必須、`examples/deployment.yaml` は `jsonl`、出力の規則「stdout = 結果、stderr = ログ、監査 = ファイル」を docs/install.md §7.1 に明文化(ADR-011 追記)。**2026-10-09(issue #16、オーナー決定)**: Keycloak アダプタは `active` に加えて `iss` / `typ`(`Bearer` のみ)/ `azp`(`idp.adapter.allowedClients`、必須)/ `aud`(`requireAudience`)を検証し、`allowedClients: ["*"]` は開発専用の明示の逃げ道(WARNING、本番では `dev_only_in_production`)、理由はサーバーログにクレーム名だけ、切り分けは `leisen-gateway auth-check`(ADR-010 追補、docs/idp-adapter-guide.md「受け手・種別・発行者の検証」、`examples/deployment.keycloak.yaml`)。**2026-10-12(PR #52 マージ)**: T-023(ADR-019 段階 1)が main に入った。監査ストアに書くのは Gateway だけになり、Orchestrator は run の開始・終了・フィードバックを Gateway の run API(`/runs`。MCP のパスと同じディレクトリ)に申告する。runId は Gateway が発行する HMAC 署名付きの値で、tools/call に申告された runId は署名・本人・actor・期限と Orchestrator の資格情報(`LEISEN_ORCHESTRATOR_CREDENTIAL`)で検証する。監査モジュールは `packages/audit`(`@leisen/audit`)、run モジュールは `packages/gateway/src/run/`(import 境界は `npm run lint:imports`)。リファレンス構成は gateway に `LEISEN_RUN_ID_KEY` / `LEISEN_ORCHESTRATOR_CREDENTIAL` / `LEISEN_AUDIT_HMAC_KEY`、orchestrator に `LEISEN_ORCHESTRATOR_CREDENTIAL`(`kp-answer-runs` と `--answer-run-jsonl` は廃止。手元の `.env` は `.env.example` から作り直す)。昇格判定レポートは pending + finish + feedback を統合し、放棄・孤立と原文の「保持期間切れ / 未記録」を区別する(`--run-ttl-sec` / `--raw-query-retention-days`)。残した点は ADR-019「実装の記録」(`/runs` の本文読み込みの期限なし = minor-6 と同じ、本番以外の非ループバック公開での開発用資格情報は WARNING のみ、Slack 有効時も search のクエリ原文が生クエリ表に書かれる既存の挙動)。

- 着手可能(人手の前提なし): T-024(探索プロンプト v4。T-022 の計測で v3 は 20 問 × 2 回で 37 / 40、不合格は複数文書の質問のみ。改訂の評価には v4 より前に固定した新しい質問を使う。実走は LLM)、T-025(自分の GitHub で試す開発用設定。本人の fine-grained PAT と `mock_env` の開発経路で、GitHub App の承認は不要)、T-007 / T-021 の改善。Claude API での実走のみ API キーが必要
- 着手可能(実疎通は人手の前提待ち): T-019(GitHub App承認)、T-005(GCP OAuthクライアント承認)、T-004(IdPサンドボックス+KMS)。API薄ラッパーをモックした実装とテストは先行してよい
- esa コネクタ(T-026、ADR-023 Accepted 2026-11-14): 公式リモート MCP サーバー(`https://mcp.esa.io`、β)を本人の OAuth トークンで呼ぶ `packages/connector-esa`。資格情報は Token Vault / ESC のどちらでも選べる(Gateway の OAuth プリセット `esa`、RFC 8707 の `resource`)。**2026-11-14: 実チームで Token Vault による接続(本人照合は MCP の `esa_get_team_members`。mcp スコープのトークンでは REST の `/v1/user` が 403)と Gateway 経由の検索を確認した。同日、ESC(Gateway の認可サーバーの同意画面で接続、発行トークンで検索)も確認した。** 手元で試す手順は README「自分の esa で試す」。2026-11-15 に LibreChat からの ESC での利用(出典付きの回答)も確認した(手元の一時的な構成。探索の時間上限は `orchestrator.runTimeoutSec` で延ばした)。ESC の Gateway のトークンの更新(refresh_token)は 2026-11-15 に確認。esa 側のトークンの更新と ADR-023「残る確認事項」3〜8 は未確認
- Redmine コネクタ(ADR-024 Accepted 2026-11-24、外部 PR #74 の取り込み): `packages/connector-redmine`、本人の個人 API キー(connector-sdk v0.5 の `Credential` `api_key`)で `/search.json` 等を呼ぶ読み取り専用。公式コネクタとして初期セットに含める(2026-11-16 オーナー決定)。全結果を `shared`(非公開プロジェクト・Issue・ノートは Redmine の ACL)とする(2026-11-24 オーナー決定)。**2026-11-25(ADR-024 追補、オーナー決定)**: 本番の経路は Redmine 6.1 以降の OAuth2 + `token_vault` / `esc`(Gateway のプリセット `redmine`、端点は `endpoints.apiBaseUrl` から導く)。本人照合はログイン名(`identityCheck: username`。`/users/current.json` の `login` と IdP の `preferred_username`、`Identity.username`)。Docker の Redmine 6.1.6 で Token Vault の接続・検索・照合不一致の拒否・解除時の失効を確認した。開発用は `mock_env`(`credentialKind: api_key`)。実運用の Redmine と ESC の通しは未確認
- **MCP実装は仕様2026-07-28版(ステートレス)を設計前提とする(ADR-001追補3、2026-09-27 Accepted)。** Gateway の HTTP トランスポート配線は完了(SDK v1)。`@modelcontextprotocol/sdk` は 1.32.1 に更新済み(2026-10-13、high の advisory 対応。v1 系は 1.32.1 でも2026-07-28版に非対応のため、新仕様固有の必須項目は保留。ADR-001追補3「SDK更新の検証結果」)。`_meta` の独自キーは暫定prefix `io.github.sunaot.leisen/` を使う(最終確定はT-013)
- Slackコネクタ(T-006)は RTS/公式MCP を第一候補とする(ADR-014)。導入形態は類型(a)(導入企業が自社でSlackアプリを登録・運用する)で確定した(2026-10-13、オーナー決定)。ベンダーが Slack アプリやテンプレートを顧客に渡す形・有償導入支援との関係は issue #59 に論点として残す。実疎通は導入先の Slack アプリ承認と RTS 利用可否の確認待ち。モックでの先行実装はよいが、着手前に「Slack 有効時の生クエリ表の扱い」(下の未決事項)を決める
- delegated_identity 認可スパイク(T-017)は Q2 に前倒し。ただし文書検索モジュール本体の実装は Q3 着手(ADR-006/008)であり、まだ書かない
- 構造化クエリモダリティ(text-to-query)は v1.0 スコープ外(ADR-008)。マップ生成(Phase 3)も同様。Source Catalog(T-018)は Phase 1.5 として例外的にスコープ内
- OSS 公開(T-013)の人手の前提(2026-10-13 オーナー判断): ライセンスは ADR-004 で Apache-2.0 に確定(LICENSE / NOTICE 配置済み)、**公開はすぐに行う**、配布名は **ADR-020 で `leisen` に統一**(`@leisen/*`、CLI は `leisen-gateway` / `leisen-ask` / `leisen-promotion-report`、環境変数は `LEISEN_*`。一括改名は実施済み。既存の ADR・設計書・日付付きの記録の本文には旧名 `kp` が残る)、商標と脆弱性報告窓口は保留
- **2026-11-14(ADR-022 Accepted、オーナー決定)**: 本人資格情報の方式をソースごとに `token_exchange`(IdP トークン方式)/ `token_vault` / `esc` から選ぶ。Gateway を MCP の認可サーバーにする(esc に必要)。Token Store は Auth Adapter の内側(組み込みの enum。KeyProvider = local / aws_kms / gcp_kms、CredentialStore = sqlite)。失効はソース側の経路が一次で Gateway は追加の防御。T-004 の範囲としてモックで検証できる部分を実装した(`packages/gateway/src/credentials/`・`auth-server/`、Orchestrator の RFC 8693 交換、監査の `credential_event`、運用者向けは docs/personal-auth.md)。実 SaaS・実 IdP・実 KMS との疎通は人手の前提待ち。Node は 26 以上(`ADR-025-node-baseline-26.md`。当初は 22.13 以上)
- **エージェント検索の改善(2026-11-25、オーナー方針。2026-11-29 に PR #95 で main にマージ)**: 探索 LLM はモデルによらず検索に十分な性能を持つものとして扱い、クエリは探索 LLM が書く。ハーネスの役割は 4 つ(各ソースの検索の仕様を伝える、利用者が入力したキーワードを `ask` と最初の検索に残すよう指示する、0 件・重複のときに制御メッセージで状況を返す、止める基準と続ける基準を示す)。コードで最初の検索を実行する処理、結果の統合(rank fusion)、古い結果の圧縮、小型モデル向けの補助は範囲外。根拠は `reports/エージェント検索ハーネス設計調査.md`。実装済み: T-027(比較実験 `dev-search-eval`、検索方式を切り替えられる開発用コネクタ、合成コーパス、質問 23 問、`claude -p` を使う評価専用の LLM クライアント)、T-028(esa / GitHub / Redmine の検索の仕様の自由文(T-032 で `summary` から `searchSpec` に移した)、一致箇所のスニペット、空白の正規化)、T-024 の拡張(探索プロンプト v4 と新しい制御メッセージ。**2026-11-26 のオーナー決定で既定を v4 にし、制御メッセージも既定で有効**。根拠は v3 と v4 を各 3 回比べた `docs/eval/2026-11-26-search-eval-claude-cli-haiku-esa-x3.md`。v3 は `leisen-ask` の `--explore-prompt explore.v3` で開発時だけ選べる)、T-030(ADR-026 Accepted 2026-11-25。connector-sdk v0.6 の検索プロファイル `searchProfile` と `notices`、`connectors[].searchProfile` の上書き。**検索プロファイルと通知は 2026-11-26 に廃止**(T-032))、T-031(ADR-027 Accepted 2026-11-25。`ask` の省略可能な引数 `userMessage` / `context` / `keepTerms` / `sources` / `period` / `depth` と返り値の `searchesTried`。run API に申告する質問は JSON になり、Slack 有効時は search のクエリ原文を生クエリ表に書かない)、T-032(ADR-026 追補 2・ADR-017 追補 1 Accepted 2026-11-26。connector-sdk v0.7: 検索プロファイルと検索の通知を仕組みごと削除し、`connectors[].searchProfile` は起動時に拒否。検索の仕様は各コネクタの静的な宣言 `searchSpec` を Gateway が起動時に 1 回だけ読んで検査し(getter・文字列でない値・長さ 1,500 超・制御文字などの拒否する文字・「オーケストレーター」などの予約の語句は起動を拒否。値はエラーに出さない)、`describe` の射影で付け、Orchestrator が最初の user ターンのソース一覧(データの枠)の外に、コネクタの実装者が書いた文であることを示す見出し付きのブロックとして置く。`summary` は内容の説明だけ。v4 の文言は版の名前を変えずに直した。`dev-search-eval` の `--spec-delivery` は削除。設計レビューの記録は ADR-017 追補 1 の末尾、評価は `docs/eval/2026-11-26-search-eval-search-spec-haiku.md`。Gateway と Orchestrator は同じ版にそろえて更新する(docs/install.md §9))。計測: `docs/eval/2026-11-25-search-eval-conditions-1-2.md`(LLM なしの条件 1・2)、`docs/eval/2026-11-25-search-eval-claude-cli-haiku-esa.md`(haiku、esa 型の模擬、各 1 回。T-030 / T-031 の統合前のコードでの計測で、構造化出力によるツール呼び出しの模擬のため Anthropic API での結果とはみなせない)。残り: T-029(実機での検索の仕様の確認。Redmine の `all_words=0` は本体のソースコードでは AND と読めるが実機未確認)、v4 の残る確認(T-024。Anthropic API での実走、別のモデル、LibreChat を通した確認)、ADR-019 / ADR-011 の本文への ADR-027 の反映
- 人間の未決事項: ADR-017 追補 1 のセキュリティレビューの確認事項 1(検索の仕様の行の値の `[` `]` をエスケープしない判断)と残る点 1(deployment.yaml の `connectors[].id` の形式を制限するか。形式外のソースは検索の仕様が探索 LLM に届かない)、ADR-026 / ADR-027 の確認事項(各 ADR の末尾。本文の既定の案で受理済み。ADR-026 追補 1 の `join_relaxed` は通知の廃止で決着)、Gateway の search の query に最大長を設けるか、Slack 系かどうかの判定をコネクタの種類の名前以外でも行うか(永続化不可を明示するフラグ)、クエリの digest をキー付き(HMAC)にするか、ADR-022 の残る確認事項(動的登録の数の制限、Client ID Metadata Documents の対応時期、接続後の自動再実行の置き場所)、ADR-017(Orchestrator の LLM クライアント・既定モデル。Proposed。AnswerRun の書き手は ADR-019 で決着)、ADR-019 の確認事項 1〜4(run API の Orchestrator 資格情報、Slack 有効時の引用の記録、不変条件2 の文言に run の事象を含めるか、fail-open の適用範囲。いずれも安全側の既定で Accepted 済み・実装済み)、ADR-019 実装時の判断の再確認(裸キー `runId` に署名付きの形の値が来たら名前空間付きと同じ検証にかける。「裸キーは常に未申告扱い」にする案との選択)、Slack 有効時に tools/call の search のクエリ原文を生クエリ表に書く既存の挙動の扱い(T-006 の前に決める)、ADR-019 段階 2(run 単位の索引と引用の検証)の ADR 起案時期(決定11 の申し送りが入力)、T-003 レビューの H1(未申告呼び出しを human_in_the_loop とする既定の受容再確認)、MCP SDK v2系(`@modelcontextprotocol/server` 等、仕様2026-07-28版対応)への移行時期(ADR-001追補3「SDK更新の検証結果」追記とスパイク `docs/spikes/mcp-sdk-v2-migration-spike.md`。HTTP配線はv1で完了済み、SDK依存部は隔離済み)
