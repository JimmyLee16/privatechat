"use client";
import { GameScreen } from "@/components/games/GameScreen";
import { use } from "react";

// /games/{sessionId} — màn ván 2P (invite link trong GameCard dẫn tới đây).
export default function GamePage({
  params,
}: PageProps<"/games/[sessionId]">) {
  const { sessionId } = use(params);
  return <GameScreen sessionId={sessionId} />;
}
