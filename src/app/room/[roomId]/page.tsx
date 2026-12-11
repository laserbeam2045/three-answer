"use client";

import { use, useRef, useState } from "react";
import { useRoom, type UseRoomResult } from "@/hooks/useRoom";
import type { Action, RedactedState } from "@/lib/types";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import LobbyView from "@/components/LobbyView";
import QuestionView from "@/components/QuestionView";
import JudgingView from "@/components/JudgingView";
import ResultsView from "@/components/ResultsView";
import PauseOverlay from "@/components/PauseOverlay";
import RoomHeader from "@/components/RoomHeader";
import BomberQuestionView from "@/components/bomber/BomberQuestionView";
import BomberJudgingView from "@/components/bomber/BomberJudgingView";
import BomberResultsView from "@/components/bomber/BomberResultsView";
import MojiQuestionView from "@/components/moji/MojiQuestionView";
import MojiJudgingView from "@/components/moji/MojiJudgingView";
import MojiResultsView from "@/components/moji/MojiResultsView";
import WikiQuestionView from "@/components/wiki/WikiQuestionView";
import WikiJudgingView from "@/components/wiki/WikiJudgingView";
import WikiResultsView from "@/components/wiki/WikiResultsView";
import DrawRaceView from "@/components/draw/DrawRaceView";
import DrawResultsView from "@/components/draw/DrawResultsView";
import ShiriTurnView from "@/components/shiri/ShiriTurnView";
import ShiriResultsView from "@/components/shiri/ShiriResultsView";

export default function RoomPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = use(params);
  const live = useRoom(roomId);
  const { fatalError, actionError, connectionError } = live;

  // 結果画面は、ほかの人がロビーに戻しても、自分で「ロビーに戻る」を押すまで見ていられるようにする。
  // ルームがロビーに戻ったら、最後に見ていた結果を手元に残して表示し続ける（次のゲームが始まったらそちらを出す）
  // ロビーに戻ったことは、描き直しの前に（同じ描画の中で）反映する。後から切り替えると、一瞬ロビーが出て、
  // 画面の切り替えとして一番上までスクロールされたり、結果画面が作り直されたりする
  const [kept, setKept] = useState<RedactedState | null>(null);
  const [lastResults, setLastResults] = useState<RedactedState | null>(null);
  const [seenState, setSeenState] = useState<RedactedState | null>(null);
  const leavingRef = useRef(false);
  if (live.state !== seenState) {
    setSeenState(live.state);
    const s = live.state;
    if (s?.phase === "results") {
      setLastResults(s);
      leavingRef.current = false;
    } else if (s?.phase === "lobby") {
      if (lastResults && !leavingRef.current) setKept(lastResults);
      setLastResults(null);
    } else if (s) {
      setLastResults(null);
      setKept(null);
    }
  }

  const send = async (action: Action) => {
    // 結果を手元に残して見ているときの「ロビーに戻る」は、表示を切り替えるだけ（ルームはもうロビー）
    if (action.type === "backToLobby" && kept) {
      setKept(null);
      return true;
    }
    if (action.type === "backToLobby") leavingRef.current = true;
    const ok = await live.send(action);
    if (!ok && action.type === "backToLobby") leavingRef.current = false;
    return ok;
  };
  const room: UseRoomResult = { ...live, send, state: kept ?? live.state };
  const state = room.state;
  // 問題の表示時や問題終了時（判定・結果画面への切り替え）は、ページ最上部へ戻す
  useScrollTopOnChange(state ? `${state.phase}:${state.qIndex}` : null);

  if (fatalError) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-4 p-6">
        <p className="text-xl font-bold">{fatalError}</p>
        <a href="/" className="text-gold underline">
          トップへ戻る
        </a>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center gap-3 p-6 text-center">
        {connectionError ? (
          <p className="text-lg font-bold">{connectionError}</p>
        ) : (
          <p className="text-muted animate-pulse text-lg">ルームに接続中…</p>
        )}
      </main>
    );
  }

  return (
    <main className="min-h-dvh flex flex-col">
      <RoomHeader room={room} />
      {kept && (
        <div className="sticky top-14 z-40 mx-auto mt-2 w-[min(94vw,40rem)] rounded-lg border border-gold-3 bg-panel/95 px-3 py-2 flex items-center gap-3 shadow-lg">
          <p className="flex-1 text-xs sm:text-sm text-ink">ほかの人はロビーに戻りました。結果を見終わったら戻ってください。</p>
          <button type="button" onClick={() => setKept(null)} className="btn-gold shrink-0 px-3 py-1.5 text-sm">
            ロビーへ
          </button>
        </div>
      )}
      <div className="flex-1 flex flex-col">
        {state.phase === "lobby" && <LobbyView room={room} />}
        {state.mode === "bomber" ? (
          <>
            {state.phase === "question" && <BomberQuestionView room={room} />}
            {state.phase === "judging" && <BomberJudgingView room={room} />}
            {state.phase === "results" && <BomberResultsView room={room} />}
          </>
        ) : state.mode === "shiri" ? (
          <>
            {state.phase === "question" && <ShiriTurnView room={room} />}
            {state.phase === "results" && <ShiriResultsView room={room} />}
          </>
        ) : state.mode === "draw" ? (
          <>
            {state.phase === "question" && <DrawRaceView room={room} />}
            {state.phase === "results" && <DrawResultsView room={room} />}
          </>
        ) : state.mode === "wiki" ? (
          <>
            {state.phase === "question" && <WikiQuestionView room={room} />}
            {state.phase === "judging" && <WikiJudgingView room={room} />}
            {state.phase === "results" && <WikiResultsView room={room} />}
          </>
        ) : state.mode === "moji" ? (
          <>
            {state.phase === "question" && <MojiQuestionView room={room} />}
            {state.phase === "judging" && <MojiJudgingView room={room} />}
            {state.phase === "results" && <MojiResultsView room={room} />}
          </>
        ) : (
          <>
            {state.phase === "question" && <QuestionView room={room} />}
            {state.phase === "judging" && <JudgingView room={room} />}
            {state.phase === "results" && <ResultsView room={room} />}
          </>
        )}
      </div>
      {state.mode === "three" && state.phase === "question" && state.pausedRoles.length > 0 && (
        <PauseOverlay room={room} />
      )}
      {connectionError && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 w-[min(92vw,32rem)] bg-player-a/90 text-white text-sm px-4 py-2 rounded-lg shadow-lg z-50 text-center">
          {connectionError}
        </div>
      )}
      {actionError && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-player-a/90 text-white px-4 py-2 rounded-lg shadow-lg z-50">
          {actionError}
        </div>
      )}
    </main>
  );
}
