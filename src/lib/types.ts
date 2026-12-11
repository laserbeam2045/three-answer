export type Role = "A" | "B" | "C";
export const ROLES: Role[] = ["A", "B", "C"];

// ---------- 問題セット ----------

export interface SetQuestion {
  q: string;
  answerDisplay: string;
  answerReading: string;
  required: { role: Role; card: string }[];
  explanation: string;
  source: string;
  /**
   * 設計メタデータ（クライアントには送らない）。
   * この問題で「正解に不要なのに出すか悩む」札を記録する。
   * 罠は必ず required 以外のプレイヤーが持ち、答えと同カテゴリの兄弟概念で、
   * かつ問題文の限定句で明確に切れるものであること。
   */
  traps?: { role: Role; card: string; why: string }[];
}

export interface QuestionSet {
  id: string;
  title: string;
  description: string;
  hands: Record<Role, string[]>;
  questions: SetQuestion[];
}

// ---------- ファイブボンバーの問題セット ----------

/** 答えが5つ以上ある問題の、1つの正解 */
export interface BomberAnswer {
  /** 表示用の表記 */
  display: string;
  /** パネル問題で、パネルに見せておく出題（難読漢字など）。答えるのは display（読み）の方 */
  prompt?: string;
  /** 表記以外に正解とする書き方（読み・別表記・略称など）。かなは自動でひらがな/カタカナ両対応 */
  accept?: string[];
  /** 写真パネル。パネルに prompt（A・B…）の代わりに写真を見せる */
  image?: BomberImage;
  /** パネルが開いたときに答えのそばに出す読み（部首を付けてできる漢字の「ほそい」など） */
  reading?: string;
}

/**
 * 写真パネルの画像（Wikimedia Commons から取ってきて public/bomber-img/ に置いたもの）。
 * ファイル名は答えが分からない文字列にする。
 */
export interface BomberImage {
  /** 例: "/bomber-img/1a2b3c4d5e6f.jpg" */
  src: string;
  /** 撮影者・作者 */
  author: string;
  /** 例: "CC BY-SA 4.0" */
  license: string;
  licenseUrl?: string;
  /** Commons の画像のページ。ファイル名に答えが入っていることが多いので、答え合わせのあとにだけ見せる */
  sourceUrl: string;
}

/** 出題中に見せる画像の情報（元のページへのリンクは伏せる） */
export type BomberImageView = Omit<BomberImage, "sourceUrl"> & { sourceUrl?: string };

export interface BomberQuestion {
  q: string;
  answers: BomberAnswer[];
  /** 各正解の後ろに付けても正解とする語（例: ["県", "けん"]） */
  suffixes?: string[];
  /** 各正解の前に付けても正解とする語（例: ["徳川", "とくがわ"]） */
  prefixes?: string[];
  /**
   * パネル問題。答えごとの prompt（難読漢字など）をパネルに並べて見せ、正解したパネルから埋まっていく。
   * 答える数はパネルの枚数（answers の数）になる。
   */
  panels?: boolean;
  /**
   * 登録した表記どおりの答えだけを正解にする（AI による表記ゆれの判定を使わない）。
   * 「月の英語名を英語のつづりで」のように、カタカナなどを正解にしたくない問題に使う。
   */
  strict?: boolean;
  /**
   * 答えが漢字1文字の問題（部首を付けてできる漢字、□に入る漢字など）で、その漢字の読み
   * （音読み・訓読み、送り仮名つき）でも正解にする。読みは `bomber/kanjiReadings.ts` の表から取る。
   */
  readings?: boolean;
  /**
   * この問題で答える数（5〜25、正解の数以下）。参加者の順番どおりに1人ずつ答えていく。
   * 省略時は、答えが15個以上なら10、それ以外は5。簡単な問題は全部答えさせる（例: 惑星なら8）。
   */
  slots?: number;
}

export interface BomberSet {
  id: string;
  title: string;
  description: string;
  questions: BomberQuestion[];
}

// ---------- ルーム状態 ----------

export type GameMode = "three" | "bomber" | "moji" | "wiki" | "draw" | "shiri";

// ---------- 絵しりとり（順番に絵を描いてしりとりをつなぎ、最後に答え合わせする協力ゲーム） ----------

export interface ShiriTurn {
  /** 描いた人のトークン */
  drawer: string;
  /** 描いた人の名前（抜けた人も結果に出せるよう、描いた時点の名前を残す） */
  name: string;
  /** 描いたもの（本人が入力した言葉）。時間切れ・パスなら null */
  word: string | null;
  /** 絵を見た AI の答え（結果画面のおまけ。聞けなかったときは null） */
  guess: string | null;
  at: number;
}

export interface ShiriGameState {
  /** このルームで何回目のゲームか（絵の保存場所を分けるのに使う） */
  game: number;
  /** 描く順番（参加者のトークン。抜けた人は外す） */
  order: string[];
  /** order のうち、今描いている人の位置 */
  pos: number;
  /** 終わった手番（時間切れ・パスも含む） */
  turns: ShiriTurn[];
  /** 全部で何手か（開始時の人数 × 1人あたりの回数） */
  totalTurns: number;
}

// ---------- お絵描きレース（全員に同じお題を順に出し、AI に当ててもらえた絵の数を競う） ----------

/** お絵描きレースのお題（src/lib/draw/prompts.ts） */
export interface DrawPrompt {
  id: number;
  /** 画面に出すお題 */
  display: string;
  /** AI の答えとして正解にする別の書き方（表記ゆれは、これと手元の照合で拾えなければ Jev で判定する） */
  accept?: string[];
}

export interface DrawProgress {
  /** 今描いているお題の、DrawRaceState.order での位置 */
  index: number;
  /** AI に当ててもらえた数 */
  cleared: number;
  /** パスした数 */
  passes: number;
  /** 最後に当ててもらえた時刻（同じ数なら早く達した人が上） */
  lastClearAt: number | null;
}

export interface DrawRaceState {
  /** このルームで何回目のレースか（描いた絵の保存場所を分けるのに使う） */
  game: number;
  /** 出すお題の ID の並び（全員共通。各自この順に進む） */
  order: number[];
  /** 参加者ごとの進み具合（途中で抜けた人の記録も残す） */
  progress: Record<string, DrawProgress>;
}

// ---------- 黒ひげWiki一発（Wikipedia の記事を、リンクを1つずつ公開して当てる） ----------

/** 出題する記事（Wikipedia の冒頭部分。data/wiki/articles.json） */
export interface WikiArticle {
  /** Wikipedia のページ ID */
  id: number;
  title: string;
  /** 冒頭部分の文章（段落は改行でつなぐ） */
  text: string;
  /** 公開できるリンクの位置 [開始, 終了)（text の文字位置）。記事名そのものを含むリンクは除いてある */
  links: [number, number][];
  /** 記事名の読み（分かるときだけ） */
  reading: string | null;
  /** 正解にする別名（Wikipedia のリダイレクト） */
  aliases: string[];
  /** 閲覧数の上位に入った月の数（データ作成時の目安。ゲームでは使わない） */
  months?: number;
  /** 人物の記事か（出題する記事の種類をそろえるのに使う） */
  person?: boolean;
}

/**
 * 記事ごとの、これまでの出題の記録（全ルーム共通。記事の難しさの見込みに使う）。
 * n = 出題した回数, sum = 当てられるまでに公開された数の合計（当てられなかった回は、公開された数 + WIKI_MISSED_EXTRA）
 */
export type WikiStats = Record<number, { n: number; sum: number }>;

export interface WikiReveal {
  /** 公開したリンクの番号（WikiArticle.links の位置） */
  link: number;
  by: string;
  /** 時間切れで自動で公開された */
  auto?: boolean;
}

export interface WikiGuess {
  text: string;
  correct: boolean;
  /** パス（時間切れを含む） */
  pass?: boolean;
  /** 答えたときに公開されていたリンクの数 */
  at: number;
  /** 手元の照合では一致せず、AI（Jev）の表記ゆれ判定で正解になった */
  ai?: boolean;
}

/**
 * 黒ひげWiki一発の答えを、サーバーが事前に AI で判定した結果（クライアントからは受け取らない）。
 * qIndex と text が一致するときだけ使う。ここに来るのは正解と判定されたものだけ
 */
export interface WikiGuessHint {
  qIndex: number;
  text: string;
}

export interface WikiRoundState {
  /** 刺される側（記事を当てる人） */
  guesser: string;
  /** 刺す側（リンクを公開する人）。この順に1つずつ公開する */
  revealers: string[];
  /** 次に公開する人の、revealers での位置 */
  turn: number;
  /** reveal = 刺す側が公開する番, guess = 刺される側が答える番 */
  step: "reveal" | "guess";
  revealed: WikiReveal[];
  guesses: WikiGuess[];
  /** この記事が当てられるまでに公開される数の見込みと、全記事の平均（得点の補正に使う。無ければ補正なし） */
  expected?: number;
  baseline?: number;
}

export interface WikiResult {
  /** 何番目の出題か（qIndex） */
  qIndex: number;
  articleId: number;
  title: string;
  guesser: string;
  /** 公開されたリンクの数 */
  revealedCount: number;
  /** correct = 当てた, missed = 当てられなかった, cancelled = 刺される側が抜けたので中止（得点なし） */
  status: "correct" | "missed" | "cancelled";
  /** 当てられたときに、最後にリンクを公開した人（ドボン） */
  dobon: string | null;
  /** この回の得点 */
  points: Record<string, number>;
  /** 刺す側それぞれが公開したリンクの数 */
  reveals: Record<string, number>;
  /** 刺される側のはずれの数（パスは数えない） */
  misses?: number;
  /** 記事の難しさ（得点の補正に使ったもの） */
  expected?: number;
  baseline?: number;
  /** 刺す側の、リンク1つあたりの得点 */
  value?: number;
}

// ---------- ひと文字リーグ（1人1文字ずつ答える） ----------

/** ひと文字リーグの問題（クイズのデータベースから、正答率60〜70%で読みがかなのものを取り出したもの） */
export interface MojiQuestion {
  id: number;
  q: string;
  /** 正解の表記（漢字など） */
  answer: string;
  /** 答える読み（かな）。1人1文字ずつ、この文字数ぶんの人数で答える */
  reading: string;
  /** 元のデータでの正答率（%） */
  rate: number;
}

export interface MojiInput {
  char: string | null;
  locked: boolean;
}

export interface MojiRoundState {
  /** この問題に答える人（参加順）。i 番目の人が i 文字目を答える。途中参加の人は次の問題から */
  participants: string[];
  inputs: Record<string, MojiInput>;
}

export interface MojiResult {
  qIndex: number;
  question: MojiQuestion;
  participants: string[];
  /** participants と同じ並びの、それぞれが書いた文字 */
  inputs: (string | null)[];
  correct: boolean[];
  /** cleared = 全員正解, failed = 誰かが不正解, cancelled = 答える人が抜けたので中止（得点に数えない） */
  status: "cleared" | "failed" | "cancelled";
}

/** ファイブボンバーで1枠ぶん正解した記録 */
export interface BomberSlot {
  token: string;
  answerIndex: number;
  text: string;
  /** ローカルの照合では一致せず、AI（Jev）の表記ゆれ判定で正解になった */
  ai?: boolean;
}

/**
 * サーバーが事前に AI で判定した結果（クライアントからは受け取らない）。
 * qIndex と text が一致するときだけ使う。
 */
export interface BomberAnswerHint {
  qIndex: number;
  text: string;
  answerIndex: number;
}

export interface BomberMiss {
  token: string;
  text: string;
  /** wrong = 不正解, dup = すでに出た答え */
  reason: "wrong" | "dup";
  /** 同じ誤答が続いても演出を出し直せるよう、誤答ごとに増える番号 */
  seq: number;
}

export interface BomberRoundState {
  /** この問題で埋める枠の数（5〜25） */
  target: number;
  /** 爆弾を持っている（回答中の）プレイヤー */
  turnToken: string;
  slots: BomberSlot[];
  lastMiss: BomberMiss | null;
  /** この問題での誤答の回数（BomberMiss.seq の採番用） */
  missCount: number;
  /** この問題で出た誤答（不正解・既出）すべて。全員に見せる */
  misses: BomberMiss[];
  /** この問題だけお休み（パス）している参加者。順番を飛ばし、次の問題では自動で戻る */
  resting: string[];
}

export interface BomberRoundResult {
  qIndex: number;
  /** 埋める枠の数（古い記録には無く、その場合は 5） */
  target?: number;
  cleared: boolean;
  slots: BomberSlot[];
  /** 爆発したときに爆弾を持っていた人 */
  heldBy?: string;
  /** この問題で出た誤答（記録の追加前の結果には無い） */
  misses?: BomberMiss[];
}

export type Phase = "lobby" | "question" | "judging" | "results";

export interface ClientInfo {
  name: string;
}

export interface TimerState {
  totalMs: number;
  revealMs: number;
  elapsedBeforeResumeMs: number;
  resumedAt: number;
  paused: boolean;
}

export interface AnswerState {
  cardIndex: number | null;
  locked: boolean;
}

export interface QuestionResult {
  qIndex: number;
  correct: boolean;
  played: { role: Role; cardIndex: number; card: string }[];
}

export interface GameRecord {
  /** 省略時は three（ファイブボンバー追加前の記録） */
  mode?: GameMode;
  setId: string;
  score: number;
  total: number;
  finishedAt: number;
  /** 黒ひげWiki一発の最終順位（得点の高い順） */
  ranking?: { name: string; score: number; rank?: number }[];
}

export interface RoomSettings {
  answerSeconds: number;
  bomberSecondsPerAnswer: number;
  mojiSeconds?: number;
  mojiRateMin?: number;
  mojiRateMax?: number;
  /** 黒ひげWiki一発で、1人が刺される側になる回数（1〜3） */
  wikiRounds?: number;
  /** お絵描きレースの制限時間（秒） */
  drawSeconds?: number;
  /** 絵しりとりの1手の制限時間（秒） */
  shiriSeconds?: number;
  /** 絵しりとりで、1人が描く回数 */
  shiriLaps?: number;
}

export interface RoomState {
  v: number;
  /**
   * 最近受け付けた操作の ID（新しいものを後ろに、最大40件）。通信が詰まったときにクライアントが同じ操作を送り直しても、
   * 二重に反映しないために使う
   */
  recentActionIds?: string[];
  roomId: string;
  createdAt: number;
  hostToken: string;
  clients: Record<string, ClientInfo>;
  seats: Partial<Record<Role, string>>;
  phase: Phase;
  setId: string | null;
  playedSetIds: string[];
  gameRecords: GameRecord[];
  qIndex: number;
  timer: TimerState | null;
  pausedRoles: Role[];
  answers: Record<Role, AnswerState>;
  results: QuestionResult[];
  /** bomberSecondsPerAnswer: ファイブボンバーの答え1つあたりの秒数（制限時間 = これ × 答える数） */
  settings: RoomSettings;
  mode: GameMode;
  /** ファイブボンバーの参加者（参加順。回答はこの順に回る） */
  bomberPlayers: string[];
  bomberRound: BomberRoundState | null;
  bomberResults: BomberRoundResult[];
  /** ひと文字リーグの参加者（参加順。この順に1文字目・2文字目…を答える） */
  mojiPlayers?: string[];
  /** 出題中・判定中の問題 */
  mojiCurrent?: MojiQuestion | null;
  mojiRound?: MojiRoundState | null;
  mojiResults?: MojiResult[];
  /** このゲームで出した問題の ID（同じ問題を出さない） */
  mojiUsedIds?: number[];
  /** このルームでこれまでに出した問題の ID（出した順。ゲームをまたいで、まだ出していない問題を優先する） */
  mojiAskedIds?: number[];
  /** 黒ひげWiki一発の参加者（参加順。刺される側はこの順に回る） */
  wikiPlayers?: string[];
  /** このゲームで、それぞれが刺される側を終えた回数（中止の回は数えない） */
  wikiTurns?: Record<string, number>;
  /** 出題中・答え合わせ中の記事 */
  wikiArticle?: WikiArticle | null;
  wikiRound?: WikiRoundState | null;
  wikiResults?: WikiResult[];
  /** このゲームの合計点 */
  wikiScores?: Record<string, number>;
  /** このゲームで出した記事の ID */
  wikiUsedIds?: number[];
  /** このルームでこれまでに出した記事の ID（出した順。まだ出していない記事を優先する） */
  wikiAskedIds?: number[];
  /** wikiResults のうち、記事の難しさの記録（WikiStats）に書き込み済みの数 */
  wikiStatsDone?: number;
  /** お絵描きレースの参加者（参加順） */
  drawPlayers?: string[];
  /** 進行中・結果表示中のレース */
  drawRace?: DrawRaceState | null;
  /** このルームでこれまでに始めたレースの数 */
  drawGames?: number;
  /** このルームのこれまでのレースで出たお題の ID（古い順）。まだ出ていないお題から出す */
  drawSeenIds?: number[];
  /** 絵しりとりの参加者（参加順） */
  shiriPlayers?: string[];
  /** 進行中・結果表示中の絵しりとり */
  shiriGame?: ShiriGameState | null;
  /** このルームでこれまでに始めた絵しりとりの数 */
  shiriGames?: number;
}

// ---------- アクション ----------

export type Action =
  | { type: "setName"; name: string }
  | { type: "sit"; role: Role }
  | { type: "standUp" }
  | { type: "selectSet"; setId: string }
  | { type: "setAnswerSeconds"; seconds: number }
  | { type: "start" }
  | { type: "select"; cardIndex: number | null }
  | { type: "lock" }
  | { type: "unlock" }
  | { type: "next" }
  | { type: "backToLobby" }
  | { type: "setMode"; mode: GameMode }
  /** seconds: 答え1つあたりの秒数 */
  | { type: "setBomberSeconds"; seconds: number }
  | { type: "bomberJoin" }
  | { type: "bomberLeave" }
  /** この問題だけお休みする（rest: true）／お休みをやめる（rest: false） */
  | { type: "bomberRest"; rest: boolean }
  /** id: 外す参加者の公開 ID（トークンではない） */
  | { type: "bomberKick"; id: string }
  | { type: "bomberAnswer"; text: string }
  | { type: "setMojiSeconds"; seconds: number }
  | { type: "setMojiRate"; min: number; max: number }
  | { type: "mojiJoin" }
  | { type: "mojiLeave" }
  | { type: "mojiKick"; id: string }
  /** 自分の担当の1文字を入れる（決定前なら何度でも変えられる） */
  | { type: "mojiInput"; char: string }
  /** 決定する（locked: true）／決定を取り消す（false） */
  | { type: "mojiLock"; locked: boolean }
  | { type: "setWikiRounds"; rounds: number }
  | { type: "wikiJoin" }
  | { type: "wikiLeave" }
  | { type: "wikiKick"; id: string }
  /** 刺す側: リンクを1つ公開する（link: WikiArticle.links の位置） */
  | { type: "wikiReveal"; link: number }
  /** 刺される側: 記事名を答える */
  | { type: "wikiGuess"; text: string }
  /** 刺される側: 答えずに次の公開を待つ */
  | { type: "wikiPass" }
  | { type: "setDrawSeconds"; seconds: number }
  | { type: "drawJoin" }
  | { type: "drawLeave" }
  | { type: "drawKick"; id: string }
  /** 今のお題をパスする（index: 今描いているお題の位置。二重に押しても2つ飛ばないように） */
  | { type: "drawPass"; index: number }
  | { type: "setShiriSeconds"; seconds: number }
  | { type: "setShiriLaps"; laps: number }
  | { type: "shiriJoin" }
  | { type: "shiriLeave" }
  | { type: "shiriKick"; id: string }
  /** 描く番の人: 描かずに次の人へ回す（turn: 今の手番。二重に押しても2つ飛ばないように） */
  | { type: "shiriPass"; turn: number };

// ---------- クライアントに返す状態（redact済み） ----------

export interface RedactedQuestion {
  q: string;
  qLength: number;
}

export interface RevealedQuestion extends RedactedQuestion {
  answerDisplay: string;
  answerReading: string;
  required: { role: Role; card: string }[];
  explanation: string;
}

export interface SeatView {
  role: Role;
  /** 座っている人の公開 ID（空席なら null）。トークンはほかの人に見せない */
  id: string | null;
  name: string | null;
  active: boolean;
  locked: boolean;
}

export interface RedactedState {
  v: number;
  roomId: string;
  phase: Phase;
  you: {
    token: string;
    name: string;
    role: Role | null; // null = 観戦者
    isHost: boolean;
  };
  hostName: string | null;
  seats: SeatView[];
  spectators: { name: string; active: boolean }[];
  setId: string | null;
  setMeta: { id: string; title: string; description: string; played: boolean }[];
  playedSetIds: string[];
  gameRecords: GameRecord[];
  qIndex: number;
  timer: TimerState | null;
  pausedRoles: Role[];
  question: RedactedQuestion | null; // questionフェーズ中
  judged: {
    result: QuestionResult;
    question: RevealedQuestion;
  } | null; // judgingフェーズ中（および results で全問分は history に）
  myHand: string[] | null; // 着席者のみ
  mySelection: AnswerState | null;
  allHands: Record<Role, string[]> | null; // resultsフェーズ or 観戦reveal時
  history: { result: QuestionResult; question: RevealedQuestion }[] | null; // resultsフェーズ
  score: number | null; // resultsフェーズ
  settings: RoomSettings;
  mode: GameMode;
  /** 現在のモードのセットの問題数 */
  questionCount: number;
  bomber: BomberView;
  moji: MojiView;
  wiki: WikiView;
  draw: DrawView;
  shiri: ShiriView;
}

// ---------- 絵しりとりのクライアント向け状態 ----------

export interface ShiriView {
  players: { id: string; name: string; active: boolean; isYou: boolean }[];
  isPlayer: boolean;
  minPlayers: number;
  maxPlayers: number;
  /** 1手の制限時間（秒） */
  seconds: number;
  /** 1人が描く回数 */
  laps: number;
  /** 絵を読み出すときのゲーム番号（questionフェーズ・resultsフェーズ） */
  game: number | null;
  /** 最初の言葉（「しりとり」） */
  startWord: string;
  /** questionフェーズ中: 今の手番（0 始まり）と全部の手数 */
  turn: number;
  totalTurns: number;
  /** questionフェーズ中: 今描いている人 */
  drawer: { id: string; name: string; isYou: boolean } | null;
  /** questionフェーズ中: これから描く人（今描いている人の次から、最大5人） */
  upcoming: { id: string; name: string; isYou: boolean }[];
  /** これまでの手番の、絵がある手番の数（増えたら前の絵を読み直す） */
  pictures: number;
  /** questionフェーズ中: 終わった手番（言葉は結果まで隠す） */
  history: { turn: number; name: string; skipped: boolean }[];
  /** resultsフェーズ中のみ: しりとりのつながり */
  chain: ShiriChainItem[] | null;
  /** resultsフェーズ中のみ: つながった数と、つなぎ目の数 */
  score: { linked: number; links: number } | null;
}

export interface ShiriChainItem {
  turn: number;
  /** 描いた人の公開 ID */
  id: string;
  name: string;
  isYou: boolean;
  /** 描いたもの（時間切れ・パスなら null） */
  word: string | null;
  guess: string | null;
  /** この言葉が前の言葉（最初は「しりとり」）から正しくつながったか（時間切れ・パスは null） */
  linked: boolean | null;
  /** つなぎ目の文字（前の言葉の最後の文字と、この言葉の最初の文字） */
  from: string | null;
  to: string | null;
}

/** 絵しりとりの絵（turn: 手番） */
export interface ShiriPicture {
  turn: number;
  /** data:image/png;base64,... */
  image: string;
}

// ---------- お絵描きレースのクライアント向け状態 ----------

export interface DrawView {
  /** 参加者と、当ててもらえた数（レース中も数だけは全員に見せる。絵は結果画面まで見せない） */
  players: { id: string; name: string; active: boolean; isYou: boolean; cleared: number }[];
  isPlayer: boolean;
  minPlayers: number;
  maxPlayers: number;
  /** 制限時間（秒） */
  seconds: number;
  /** questionフェーズ中、参加者本人だけ。今描くお題 */
  mine: {
    index: number;
    prompt: string;
    cleared: number;
    passes: number;
    /** お題をすべて描き終えた */
    finished: boolean;
  } | null;
  /** resultsフェーズ中のみ。当ててもらえた数の多い順 */
  ranking: { id: string; name: string; isYou: boolean; cleared: number; passes: number; rank: number }[] | null;
  /** 描いた絵を読み出すときのレース番号（questionフェーズ・resultsフェーズ） */
  game: number | null;
}

/** 結果画面で見せる、当ててもらえた絵 */
export interface DrawnPicture {
  /** 描いた人の公開 ID */
  id: string;
  /** お題の位置 */
  index: number;
  prompt: string;
  /** 当てた AI の答え */
  guess: string;
  /** Jev の表記ゆれ判定で正解になった */
  ai?: boolean;
  /** data:image/png;base64,... */
  image: string;
}

// ---------- 黒ひげWiki一発のクライアント向け状態 ----------

/**
 * 記事の文章の1かたまり。
 * p = 句読点・かっこ・空白（いつも見える）, m = リンクでない文字（ずっと黒塗り）, l = リンク（公開できる）。
 * 黒塗りの部分は、刺す側（と答え合わせ）にだけ t（文字）を送る。刺される側と観戦者には長さ n だけ
 */
export type WikiToken =
  | { k: "p"; t: string }
  | { k: "m"; n: number; t?: string }
  | {
      k: "l";
      /** リンクの番号（wikiReveal で送る） */
      i: number;
      n: number;
      t?: string;
      /** 公開済みなら、公開した人の名前 */
      by?: string;
      /** 公開した順（1から） */
      order?: number;
    };

export interface WikiPlayerView {
  id: string;
  name: string;
  active: boolean;
  isYou: boolean;
  /** このゲームの合計点 */
  score: number;
}

export interface WikiPointsView {
  name: string;
  isYou: boolean;
  role: "guesser" | "revealer";
  /** 公開したリンクの数（刺す側） */
  reveals: number;
  points: number;
  dobon: boolean;
}

export interface WikiJudgedView {
  qIndex: number;
  title: string;
  url: string;
  status: WikiResult["status"];
  guesserName: string;
  guesserIsYou: boolean;
  dobonName: string | null;
  dobonIsYou: boolean;
  revealedCount: number;
  /** 全文（公開されたリンクは by つき） */
  tokens: WikiToken[];
  guesses: WikiGuess[];
  points: WikiPointsView[];
  /** はずれの数と、それで引いた点 */
  misses: number;
  missPenalty: number;
  /** この記事が当てられるまでに公開される数の見込みと、全記事の平均（小数1桁） */
  expected: number;
  baseline: number;
  /** 刺す側の、リンク1つあたりの得点 */
  revealValue: number;
}

export interface WikiView {
  players: WikiPlayerView[];
  isPlayer: boolean;
  minPlayers: number;
  maxPlayers: number;
  /** 1人が刺される側になる回数 */
  rounds: number;
  /** このゲームの出題数の見込み（これまでの出題 ＋ 残りの刺される側の番。途中参加・離脱で変わる） */
  totalTurns: number;
  /** 残りの刺される側の番の数（判定中なら、次がなければ0） */
  remainingTurns: number;
  maxReveals: number;
  /** questionフェーズ中のみ */
  round: {
    guesserId: string;
    guesserName: string;
    isGuesser: boolean;
    /** 刺す側として全文が見えている */
    seeAll: boolean;
    step: "reveal" | "guess";
    /** 今の番の人（公開する人／答える人） */
    actorName: string;
    isYourTurn: boolean;
    /** 刺す側の順番（今の番の人から） */
    revealers: { name: string; isYou: boolean; reveals: number; current: boolean }[];
    revealedCount: number;
    /** 公開できる残りのリンクの数 */
    remaining: number;
    tokens: WikiToken[];
    /** 刺される側のこれまでの解答（はずれ・パス） */
    guesses: WikiGuess[];
    /** 最後に公開されたリンクの番号 */
    lastLink: number | null;
    /** 記事の難しさ（得点の補正に使う） */
    expected: number;
    baseline: number;
    /** 刺す側の、リンク1つあたりの得点 */
    revealValue: number;
  } | null;
  /** judgingフェーズ中のみ */
  judged: WikiJudgedView | null;
  /** resultsフェーズ中のみ。得点の高い順 */
  ranking: { name: string; isYou: boolean; score: number; rank: number }[] | null;
  /** resultsフェーズ中のみ */
  history: { qIndex: number; title: string; url: string; status: WikiResult["status"]; guesserName: string; guesserIsYou: boolean; dobonName: string | null; revealedCount: number; myPoints: number | null }[] | null;
}

// ---------- ひと文字リーグのクライアント向け状態 ----------

export interface MojiPlayerView {
  /** 公開 ID（トークンではない） */
  id: string;
  name: string;
  active: boolean;
  isYou: boolean;
  /** この問題で答える人なら何文字目か（0 から）。途中参加で次の問題からの人は null */
  position: number | null;
  /** 決定済みか（文字そのものは判定まで見せない） */
  locked: boolean;
  /** 何か入力しているか */
  typed: boolean;
}

export interface MojiRevealed {
  qIndex: number;
  q: string;
  answer: string;
  reading: string;
  rate: number;
  status: MojiResult["status"];
  /** 1文字ずつの結果（参加者の並び順） */
  chars: { name: string; isYou: boolean; input: string | null; expected: string; correct: boolean }[];
}

export interface MojiView {
  players: MojiPlayerView[];
  isPlayer: boolean;
  minPlayers: number;
  maxPlayers: number;
  /** 1ゲームの問題数 */
  gameLength: number;
  /** 中止を除いて、これまでに終わった問題の数 */
  doneCount: number;
  /** questionフェーズ中のみ */
  round: {
    length: number;
    myPosition: number | null;
    myChar: string | null;
    myLocked: boolean;
    /** 答える人が席を離れていて一時停止中 */
    waiting: boolean;
  } | null;
  /** judgingフェーズ中のみ */
  judged: MojiRevealed | null;
  /** resultsフェーズ中のみ */
  history: MojiRevealed[] | null;
  score: number;
  total: number;
}

// ---------- ファイブボンバーのクライアント向け状態 ----------

export interface BomberPlayerView {
  /** 公開 ID（トークンではない） */
  id: string;
  name: string;
  active: boolean;
  isYou: boolean;
  /** この問題だけお休みしている */
  resting: boolean;
}

export interface BomberSlotView {
  name: string;
  isYou: boolean;
  /** 正解の表記（入力した文字ではなく正式な表記） */
  display: string;
  /** AI の表記ゆれ判定で正解になったときの、実際の入力 */
  aiInput: string | null;
}

export interface BomberMissView {
  name: string;
  isYou: boolean;
  text: string;
  reason: "wrong" | "dup";
  seq: number;
}

export interface BomberPanelView {
  /** パネルに見せておく出題（難読漢字など） */
  prompt: string;
  /** 正解済みなら答え（読み）、まだなら null（結果画面では答えられなかったパネルも読みが入る） */
  display: string | null;
  /** 正解した人の名前 */
  by: string | null;
  isYou: boolean;
  /** 写真パネルなら、その画像 */
  image?: BomberImageView;
  /** 開いたパネルで答えのそばに出す読み */
  reading?: string;
}

export interface BomberRevealedAnswer {
  /** パネル問題の出題（難読漢字など） */
  prompt?: string;
  /** 写真パネルの画像 */
  image?: BomberImage;
  /** パネルで答えのそばに出す読み */
  reading?: string;
  display: string;
  /** この問題で誰かが答えていれば、その人の名前 */
  by: string | null;
}

export interface BomberView {
  setMeta: { id: string; title: string; description: string; played: boolean }[];
  players: BomberPlayerView[];
  isPlayer: boolean;
  /** questionフェーズ中のみ */
  round: {
    /** 埋める枠の数（5〜25） */
    target: number;
    slots: BomberSlotView[];
    /** 残りの枠を誰が答えるか（今の回答者から順に） */
    upcoming: string[];
    /** 今の回答者の公開 ID */
    turnId: string;
    turnName: string;
    isYourTurn: boolean;
    lastMiss: { name: string; text: string; reason: "wrong" | "dup"; seq: number } | null;
    /** この問題で出た誤答すべて（古い順） */
    misses: BomberMissView[];
    /** パネル問題なら、パネルの一覧（出題と、埋まっていれば答え） */
    panels: BomberPanelView[] | null;
    /** 回答者の離席で止まっている */
    waiting: boolean;
  } | null;
  /** judgingフェーズ中のみ */
  judged: {
    q: string;
    target: number;
    cleared: boolean;
    /** 爆発したときに爆弾を持っていた人の名前 */
    heldBy: string | null;
    /** 爆発したときに爆弾を持っていたのが自分か */
    heldByYou: boolean;
    slots: BomberSlotView[];
    /** 正解の一覧（答えが多い問題は、誰かが答えたものと主なものだけ） */
    answers: BomberRevealedAnswer[];
    /** 正解の総数（answers より多いことがある） */
    totalAnswers: number;
    misses: BomberMissView[];
    points: number;
  } | null;
  /** resultsフェーズのみ */
  history:
    | {
        q: string;
        target: number;
        cleared: boolean;
        heldBy: string | null;
        heldByYou: boolean;
        slots: BomberSlotView[];
        answers: BomberRevealedAnswer[];
        totalAnswers: number;
        misses: BomberMissView[];
        points: number;
      }[]
    | null;
  /** これまでの合計点（results では最終得点） */
  totalPoints: number;
  maxPoints: number;
}

// ---------- プレゼンス ----------

export interface PresenceMap {
  [token: string]: { lastSeen: number; visible: boolean };
}

export const ACTIVE_WINDOW_MS = 6000;

export function isActive(p: { lastSeen: number; visible: boolean } | undefined, now: number): boolean {
  return !!p && p.visible && now - p.lastSeen <= ACTIVE_WINDOW_MS;
}
