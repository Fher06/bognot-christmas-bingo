"use client";

import { useEffect, useState, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase/client";
import {
  CalloutRow,
  DrawRow,
  EventRow,
  LETTER_RANGES,
  PatternRow,
  RoundRow,
} from "@/lib/bingo/types";

const LETTERS: ("B" | "I" | "N" | "G" | "O")[] = ["B", "I", "N", "G", "O"];

type WinnerAnnouncement = {
  winner_id: string;
  participant_name: string;
  card_number: number;
  confirmed: boolean;
  pattern_name: string;
};

export default function TVClient({ eventCode }: { eventCode: string }) {
  const [event, setEvent] = useState<EventRow | null>(null);
  const [round, setRound] = useState<RoundRow | null>(null);
  const [pattern, setPattern] = useState<PatternRow | null>(null);
  const [draws, setDraws] = useState<DrawRow[]>([]);
  const [callout, setCallout] = useState<CalloutRow | null>(null);
  const [ballPop, setBallPop] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  // Phones and browsers only allow speech after a tap that speaks directly.
  const [soundUnlocked, setSoundUnlocked] = useState(false);
  const audioOnRef = useRef(true);
  useEffect(() => {
    audioOnRef.current = audioOn;
    if (!audioOn && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, [audioOn]);
  const [joinUrl, setJoinUrl] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setJoinUrl(`${window.location.origin}/play/${eventCode.toUpperCase()}`);
    }
  }, [eventCode]);
  const [celebration, setCelebration] = useState<WinnerAnnouncement[] | null>(null);
  const shownWinnerIds = useState(() => new Set<string>())[0];
  const [roundLoading, setRoundLoading] = useState(true);

  function unlockSound() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance("Sound is on");
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
    setSoundUnlocked(true);
    setAudioOn(true);
  }

  function speak(text: string) {
    if (!audioOnRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.95;
    utter.pitch = 1.05;
    window.speechSynthesis.speak(utter);
  }

  // Load event, then keep it live
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("events")
        .select("*")
        .eq("event_code", eventCode.toUpperCase())
        .maybeSingle();
      if (data) setEvent(data as EventRow);
    })();

    const channel = supabase
      .channel(`tv-event-${eventCode}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "events" },
        (payload) => {
          const updated = payload.new as EventRow;
          if (updated.event_code === eventCode.toUpperCase()) setEvent(updated);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [eventCode]);

  // Load round + pattern + draws whenever current round changes
  useEffect(() => {
    if (!event) return; // event itself hasn't loaded yet — wait
    if (!event.current_round_id) {
      setRound(null);
      setDraws([]);
      setRoundLoading(false);
      return;
    }
    let cancelled = false;
    setRoundLoading(true);

    (async () => {
      const { data: r } = await supabase.from("rounds").select("*").eq("id", event.current_round_id).single();
      if (cancelled || !r) return;
      setRound(r as RoundRow);
      setRoundLoading(false);

      if (r.pattern_id) {
        const { data: p } = await supabase.from("bingo_patterns").select("*").eq("id", r.pattern_id).single();
        if (!cancelled) setPattern(p as PatternRow);
      }

      const { data: d } = await supabase
        .from("draws")
        .select("*")
        .eq("round_id", r.id)
        .order("draw_order", { ascending: true });
      if (!cancelled) setDraws((d as DrawRow[]) ?? []);
    })();

    const channel = supabase
      .channel(`tv-round-${event.current_round_id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "draws", filter: `round_id=eq.${event.current_round_id}` },
        async (payload) => {
          const newDraw = payload.new as DrawRow;
          setDraws((prev) => [...prev, newDraw]);
          setBallPop(true);
          setTimeout(() => setBallPop(false), 1200);

          const { data: c } = await supabase
            .from("callouts")
            .select("*")
            .eq("number", newDraw.number)
            .maybeSingle();
          const found = (c as CalloutRow) ?? null;
          setCallout(found);
          const letterWord: Record<string, string> = { B: "B", I: "I", N: "N", G: "G", O: "O" };
          const spoken = found
            ? `${letterWord[newDraw.letter]}, ${newDraw.number}... ${found.text}`
            : `${letterWord[newDraw.letter]}, ${newDraw.number}`;
          speak(spoken);
        }
      )
      .subscribe();

    const winnerChannel = supabase
      .channel(`tv-winners-${event.current_round_id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "winners", filter: `round_id=eq.${event.current_round_id}` },
        async (payload) => {
          const updated = payload.new as { confirmed: boolean; id: string };
          if (updated.confirmed && !shownWinnerIds.has(updated.id)) {
            const { data } = await supabase.rpc("get_round_winners", { p_round_id: event.current_round_id });
            const freshlyConfirmed = ((data as WinnerAnnouncement[]) ?? []).filter(
              (w) => w.confirmed && !shownWinnerIds.has(w.winner_id)
            );
            if (freshlyConfirmed.length > 0) {
              freshlyConfirmed.forEach((w) => shownWinnerIds.add(w.winner_id));
              setCelebration(freshlyConfirmed);
              const names = freshlyConfirmed.map((w) => w.participant_name).join(", ");
              speak(`Bingo! Congratulations ${names}!`);
              setTimeout(() => setCelebration(null), 9000);
            }
          }
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
      supabase.removeChannel(winnerChannel);
    };
  }, [event?.current_round_id]);

  const calledSet = new Set(draws.map((d) => d.number));
  const latest = draws[draws.length - 1];

  if (!event) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <p className="text-cream/50 text-2xl">Loading...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen text-cream p-6 flex flex-col gap-4 overflow-hidden">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl xl:text-5xl font-display text-gold">🦸 {event.name} 🦸</h1>
        <div className="flex items-center gap-4">
          {round && joinUrl && (
            <div className="flex items-center gap-3">
              <p className="text-right text-cream/80 text-sm xl:text-base leading-tight">
                Scan
                <br />
                to join
              </p>
              <div className="bg-cream p-1.5 rounded-lg shadow-xl">
                <QRCodeSVG value={joinUrl} size={84} bgColor="#FBF4E6" fgColor="#0B3D2E" />
              </div>
            </div>
          )}
          <button
            onClick={() => {
              if (!soundUnlocked) unlockSound();
              else setAudioOn((v) => !v);
            }}
            className="text-2xl bg-cream/10 rounded-full w-12 h-12 flex items-center justify-center flex-shrink-0"
            title={audioOn ? "Mute" : "Unmute"}
          >
            {audioOn ? "🔊" : "🔇"}
          </button>
        </div>
      </header>

      {roundLoading && (
        <div className="flex-1 flex items-center justify-center">
          <p className="text-2xl text-cream/40">Loading...</p>
        </div>
      )}

      {!roundLoading && !round && (
        <div className="flex-1 flex flex-col items-center justify-center gap-6">
          <p className="text-3xl text-cream/60">Scan to join the game!</p>
          {joinUrl && (
            <div className="bg-cream p-6 rounded-2xl shadow-2xl">
              <QRCodeSVG value={joinUrl} size={280} bgColor="#FBF4E6" fgColor="#0B3D2E" />
            </div>
          )}
          <div className="text-center">
            <p className="text-cream/60 text-lg">Or go to:</p>
            <p className="text-gold text-2xl font-bold">{joinUrl.replace(/^https?:\/\//, "")}</p>
            <p className="text-cream/60 text-lg mt-2">Game code:</p>
            <p className="text-gold text-4xl font-display font-bold tracking-widest">{eventCode.toUpperCase()}</p>
          </div>
        </div>
      )}

      {!roundLoading && round && (
        <div className="flex-1 grid grid-cols-1 xl:grid-cols-[auto_1fr] gap-8 items-center">
          {/* Left: big ball + callout + pattern */}
          <div className="flex flex-col items-center gap-3">
            {pattern && (
              <div className="flex flex-col items-center gap-2">
                <p className="text-gold text-2xl font-bold">{pattern.name}</p>
                <PatternMini grid={pattern.grid} />
              </div>
            )}

            <div
              className={`w-48 h-48 xl:w-60 xl:h-60 rounded-full bg-cranberry border-8 border-gold flex flex-col items-center justify-center shadow-2xl transition-transform duration-500 ${
                ballPop ? "scale-110" : "scale-100"
              }`}
            >
              {latest ? (
                <>
                  <span className="text-2xl xl:text-4xl font-bold text-cream/80">{latest.letter}</span>
                  <span className="text-6xl xl:text-7xl font-display font-bold leading-none">{latest.number}</span>
                </>
              ) : (
                <span className="text-xl text-cream/70">Ready...</span>
              )}
            </div>

            {latest && callout && (
              <p
                className={`text-center font-display font-bold text-gold ${
                  callout.is_special ? "text-4xl xl:text-6xl animate-bounce" : "text-2xl xl:text-3xl"
                }`}
              >
                {callout.text}
              </p>
            )}

            {round.prize && (
              <div className="bg-midnight/80 border-2 border-gold rounded-full px-6 py-1.5 text-center shadow-xl">
                <span className="text-cream/70 text-sm xl:text-base uppercase tracking-widest mr-2">Prize</span>
                <span className="text-gold text-2xl xl:text-3xl font-bold">
                  {/^[\d,.]+$/.test(round.prize.trim()) ? `₱${round.prize.trim()}` : round.prize}
                </span>
              </div>
            )}

            <p className="text-cream/60 text-base">{draws.length} numbers drawn</p>
          </div>

          {/* Right: full board — 5 rows (B I N G O) x 15 numbers */}
          <div className="flex flex-col gap-2 xl:gap-3 bg-midnight/75 backdrop-blur-sm rounded-2xl p-3 xl:p-5 border border-gold/30 shadow-2xl">
            {LETTERS.map((letter) => {
              const [min, max] = LETTER_RANGES[letter];
              const nums = Array.from({ length: max - min + 1 }, (_, i) => min + i);
              return (
                <div
                  key={letter}
                  className="grid grid-cols-[auto_repeat(15,minmax(0,1fr))] gap-1.5 xl:gap-2 items-center"
                >
                  <span className="w-10 xl:w-14 text-center text-3xl xl:text-5xl font-display font-bold text-gold">
                    {letter}
                  </span>
                  {nums.map((n) => {
                    const isLatest = latest?.number === n;
                    const isCalled = calledSet.has(n);
                    return (
                      <div
                        key={n}
                        className={`aspect-square rounded-md flex items-center justify-center text-base lg:text-xl xl:text-3xl font-bold transition-all ${
                          isLatest
                            ? "bg-cranberry text-cream ring-4 ring-gold scale-110 z-10"
                            : isCalled
                            ? "bg-gold text-pine shadow-[0_0_14px_rgba(255,209,0,0.55)]"
                            : "bg-cream/10 text-cream/85 border border-cream/10"
                        }`}
                      >
                        {n}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* One tap is needed before the browser lets the TV speak */}
      {!soundUnlocked && (
        <button
          onClick={unlockSound}
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-gold text-pine font-display text-2xl xl:text-3xl px-8 py-4 rounded-full shadow-2xl animate-pulse"
        >
          🔊 Tap to turn on sound
        </button>
      )}

      {/* Winner celebration overlay */}
      {celebration && celebration.length > 0 && (
        <div className="fixed inset-0 bg-cranberry/95 flex flex-col items-center justify-center gap-4 z-50 animate-[pulse_2s_ease-in-out_infinite]">
          <div className="flex gap-3 text-6xl">
            🎉💥🦸🛡️🦸💥🎉
          </div>
          <p className="text-7xl xl:text-9xl font-display font-bold text-gold drop-shadow-lg">BINGO!!!</p>
          <div className="flex flex-col items-center gap-2 mt-4">
            {celebration.map((w) => (
              <p key={w.winner_id} className="text-3xl xl:text-5xl font-bold text-cream text-center">
                {w.participant_name} — Card #{String(w.card_number).padStart(3, "0")}
              </p>
            ))}
          </div>
          <p className="text-xl xl:text-3xl text-cream/90 mt-2">{celebration[0].pattern_name} Winner!</p>
          <div className="flex gap-3 text-6xl">
            🎉💥🦸🛡️🦸💥🎉
          </div>
        </div>
      )}

      {/* Recent draws strip */}
      {draws.length > 0 && (
        <footer className="flex gap-2 overflow-x-auto pb-1">
          {draws
            .slice()
            .reverse()
            .slice(0, 15)
            .map((d) => (
              <div
                key={d.id}
                className="min-w-10 h-10 rounded-full bg-cream/10 border border-gold/30 flex items-center justify-center text-sm flex-shrink-0"
              >
                {d.letter}{d.number}
              </div>
            ))}
        </footer>
      )}
    </main>
  );
}

// Small picture of the winning pattern (shown above the drawn number)
function PatternMini({ grid }: { grid: boolean[][] }) {
  return (
    <div className="bg-midnight/80 border-2 border-gold/60 rounded-xl p-2 shadow-xl">
      <div className="grid grid-cols-5 gap-1 mb-1">
        {["B", "I", "N", "G", "O"].map((l) => (
          <div key={l} className="w-6 xl:w-7 text-center font-display text-base xl:text-lg text-gold leading-none">
            {l}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-5 gap-1">
        {grid.flatMap((row, r) =>
          row.map((on, c) => (
            <div
              key={`${r}-${c}`}
              className={`w-6 h-6 xl:w-7 xl:h-7 rounded ${
                on ? "bg-cranberry shadow-[0_0_8px_rgba(237,29,36,0.7)]" : "bg-cream/15"
              }`}
            />
          ))
        )}
      </div>
    </div>
  );
}
