"use client";

import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { supabase } from "@/lib/supabase/client";
import {
  Card,
  DrawRow,
  EventRow,
  Participant,
  PatternRow,
  RoundRow,
} from "@/lib/bingo/types";

type Callout = { number: number; letter: string; text: string; is_special: boolean; enabled: boolean };

export default function AdminClient() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [events, setEvents] = useState<EventRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>("");
  const [newEventName, setNewEventName] = useState("");
  const [newEventCode, setNewEventCode] = useState("");

  const [rounds, setRounds] = useState<RoundRow[]>([]);
  const [patterns, setPatterns] = useState<PatternRow[]>([]);
  const [newRoundName, setNewRoundName] = useState("");
  const [newRoundPrize, setNewRoundPrize] = useState("");
  const [newRoundPatternId, setNewRoundPatternId] = useState("");
  const [newRoundCardsMode, setNewRoundCardsMode] = useState<"same" | "new">("new");
  const [startingNext, setStartingNext] = useState(false);
  const allPatternsRef = useRef<PatternRow[]>([]);

  const [draws, setDraws] = useState<DrawRow[]>([]);
  const [lastCallout, setLastCallout] = useState<Callout | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [pendingWinners, setPendingWinners] = useState<
    { winner_id: string; participant_name: string; card_number: number }[]
  >([]);
  const [confirming, setConfirming] = useState(false);

  const [participants, setParticipants] = useState<Participant[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [callouts, setCallouts] = useState<Callout[]>([]);
  const [showCallouts, setShowCallouts] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [simMessage, setSimMessage] = useState("");

  const selectedEvent = events.find((e) => e.id === selectedEventId) || null;
  const activeRound = rounds.find((r) => r.id === selectedEvent?.current_round_id) || null;

  // ---------- Auth ----------
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => checkAdmin(data.session?.user.id));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      checkAdmin(session?.user.id);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function checkAdmin(userId?: string) {
    if (!userId) {
      setIsAdmin(false);
      setCheckingAuth(false);
      return;
    }
    const { data } = await supabase.from("admin_users").select("id").eq("id", userId).maybeSingle();
    setIsAdmin(!!data);
    setCheckingAuth(false);
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setLoginError(error.message);
  }

  // ---------- Load events once admin ----------
  useEffect(() => {
    if (!isAdmin) return;
    loadEvents();
    loadCallouts();
  }, [isAdmin]);

  async function loadCallouts() {
    const { data } = await supabase.from("callouts").select("*").order("number");
    setCallouts((data as Callout[]) ?? []);
  }

  async function toggleCallout(number: number, enabled: boolean) {
    await supabase.from("callouts").update({ enabled: !enabled }).eq("number", number);
    loadCallouts();
  }

  async function loadEvents() {
    const { data } = await supabase.from("events").select("*").order("created_at", { ascending: false });
    setEvents((data as EventRow[]) ?? []);
    if (data && data.length > 0 && !selectedEventId) {
      const main = data.find((e: any) => e.event_code === "HERO26") ?? data[0];
      setSelectedEventId(main.id);
    }
  }

  async function createEvent() {
    if (!newEventName.trim() || !newEventCode.trim()) return;
    const { data, error } = await supabase
      .from("events")
      .insert({ name: newEventName.trim(), event_code: newEventCode.trim().toUpperCase() })
      .select()
      .single();
    if (error) {
      alert(error.message);
      return;
    }
    setNewEventName("");
    setNewEventCode("");
    await loadEvents();
    setSelectedEventId(data.id);
  }

  async function toggleRegistration() {
    if (!selectedEvent) return;
    await supabase
      .from("events")
      .update({ registration_open: !selectedEvent.registration_open })
      .eq("id", selectedEvent.id);
    loadEvents();
  }

  // ---------- Load rounds + patterns + participants for selected event ----------
  useEffect(() => {
    if (!selectedEventId) return;
    loadRounds();
    loadParticipants();
    loadPatterns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId]);

  async function loadRounds() {
    const { data } = await supabase
      .from("rounds")
      .select("*")
      .eq("event_id", selectedEventId)
      .order("round_number", { ascending: true });
    setRounds((data as RoundRow[]) ?? []);
  }

  async function loadPatterns() {
    const { data } = await supabase.from("bingo_patterns").select("*").order("name");
    // The pattern list was saved twice in the database, so show each name only once.
    const unique: PatternRow[] = [];
    for (const p of (data as PatternRow[]) ?? []) {
      if (!unique.some((u) => u.name === p.name)) unique.push(p);
    }
    allPatternsRef.current = (data as PatternRow[]) ?? [];
    setPatterns(unique);
    if (unique.length > 0 && !newRoundPatternId) setNewRoundPatternId(unique[0].id);
  }

  async function loadParticipants() {
    const { data: p } = await supabase
      .from("participants")
      .select("*")
      .eq("event_id", selectedEventId)
      .order("joined_at", { ascending: true });
    setParticipants((p as Participant[]) ?? []);

    if (p && p.length > 0) {
      const { data: c } = await supabase
        .from("cards")
        .select("*")
        .in(
          "round_id",
          rounds.map((r) => r.id)
        );
      setCards((c as Card[]) ?? []);
    }
  }

  // ---------- Load draws for active round + subscribe realtime ----------
  useEffect(() => {
    if (!activeRound) {
      setDraws([]);
      return;
    }
    (async () => {
      const { data } = await supabase
        .from("draws")
        .select("*")
        .eq("round_id", activeRound.id)
        .order("draw_order", { ascending: true });
      setDraws((data as DrawRow[]) ?? []);

      // Pick up any winners detected but not yet confirmed (e.g. after a page refresh)
      const { data: w } = await supabase.rpc("get_round_winners", { p_round_id: activeRound.id });
      const unconfirmed = (w ?? []).filter((x: any) => !x.confirmed);
      setPendingWinners(
        unconfirmed.map((x: any) => ({
          winner_id: x.winner_id,
          participant_name: x.participant_name,
          card_number: x.card_number,
        }))
      );
    })();

    const channel = supabase
      .channel(`admin-round-${activeRound.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "draws", filter: `round_id=eq.${activeRound.id}` },
        () => {
          supabase
            .from("draws")
            .select("*")
            .eq("round_id", activeRound.id)
            .order("draw_order", { ascending: true })
            .then(({ data }) => setDraws((data as DrawRow[]) ?? []));
        }
      )
      .subscribe();

    const participantChannel = supabase
      .channel(`admin-participants-${selectedEventId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "participants", filter: `event_id=eq.${selectedEventId}` },
        () => loadParticipants()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(participantChannel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRound?.id]);

  // ---------- Round actions ----------
  async function handleCreateRound() {
    if (!newRoundName.trim() || !newRoundPatternId) return;
    const { error } = await supabase.rpc("create_round", {
      p_event_id: selectedEventId,
      p_name: newRoundName.trim(),
      p_prize: newRoundPrize.trim() || null,
      p_pattern_id: newRoundPatternId,
      p_cards_mode: newRoundCardsMode,
    });
    if (error) return alert(error.message);
    setNewRoundName("");
    setNewRoundPrize("");
    loadRounds();
  }

  // Simple flow: host picks a pattern (and optional prize), presses Start.
  // Creates the round and starts it straight away.
  // If a round is being played, end it first (after the host confirms).
  // Returns false if the host cancels.
  async function endCurrentRoundIfNeeded(): Promise<boolean> {
    if (!activeRound || (activeRound.status !== "active" && activeRound.status !== "paused")) return true;
    if (!confirm(`End "${activeRound.name}" and start the new round?`)) return false;
    const { error } = await supabase.rpc("end_round", { p_round_id: activeRound.id });
    if (error) {
      alert(error.message);
      return false;
    }
    setPendingWinners([]);
    return true;
  }

  async function handleStartNextRound() {
    if (!newRoundPatternId || startingNext) return;
    const pattern = patterns.find((p) => p.id === newRoundPatternId);
    setStartingNext(true);
    if (!(await endCurrentRoundIfNeeded())) {
      setStartingNext(false);
      return;
    }
    const { error } = await supabase.rpc("create_round", {
      p_event_id: selectedEventId,
      p_name: pattern?.name ?? "Round",
      p_prize: newRoundPrize.trim() || null,
      p_pattern_id: newRoundPatternId,
      p_cards_mode: newRoundCardsMode,
    });
    if (error) {
      setStartingNext(false);
      return alert(error.message);
    }
    const { data: latest } = await supabase
      .from("rounds")
      .select("id")
      .eq("event_id", selectedEventId)
      .eq("status", "pending")
      .order("round_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest) {
      const { error: startError } = await supabase.rpc("start_round", { p_round_id: latest.id });
      if (startError) alert(startError.message);
    }
    setNewRoundPrize("");
    setStartingNext(false);
    loadEvents();
    loadRounds();
  }

  async function handleStartRound(roundId: string) {
    if (!(await endCurrentRoundIfNeeded())) return;
    const { error } = await supabase.rpc("start_round", { p_round_id: roundId });
    if (error) return alert(error.message);
    loadEvents();
    loadRounds();
  }

  async function handleDraw() {
    if (!activeRound || drawing) return;
    setDrawing(true);
    const { data, error } = await supabase.rpc("draw_number", { p_round_id: activeRound.id });
    setDrawing(false);
    if (error) return alert(error.message);
    setLastCallout(data.callout ?? null);
    if (data.winners && data.winners.length > 0) {
      setPendingWinners(data.winners);
      loadRounds(); // round auto-pauses when winners are found
    }
  }

  async function handleConfirmWinners() {
    if (!activeRound) return;
    setConfirming(true);
    const { error } = await supabase.rpc("confirm_winners", { p_round_id: activeRound.id });
    setConfirming(false);
    if (error) return alert(error.message);
    setPendingWinners([]);
  }

  async function handleUndo() {
    if (!activeRound) return;
    if (!confirm("Undo the most recent draw? This cannot be reversed.")) return;
    const { error } = await supabase.rpc("undo_last_draw", { p_round_id: activeRound.id });
    if (error) alert(error.message);
  }

  async function handlePauseResume() {
    if (!activeRound) return;
    const paused = activeRound.status === "active";
    const { error } = await supabase.rpc("set_round_pause", {
      p_round_id: activeRound.id,
      p_paused: paused,
    });
    if (error) alert(error.message);
    loadRounds();
  }

  async function handleEndRound() {
    if (!activeRound) return;
    if (!confirm(`End round "${activeRound.name}"? No more numbers can be drawn after this.`)) return;
    const { error } = await supabase.rpc("end_round", { p_round_id: activeRound.id });
    if (error) alert(error.message);
    loadRounds();
    loadEvents();
  }

  async function handleResetRound() {
    if (!activeRound) return;
    if (!confirm(`Reset round "${activeRound.name}"? This clears all drawn numbers and winners for this round.`))
      return;
    const { error } = await supabase.rpc("reset_round", { p_round_id: activeRound.id });
    if (error) alert(error.message);
    loadRounds();
  }

  async function handleRemoveParticipant(id: string, name: string) {
    if (!confirm(`Remove ${name} from the game? They won't be able to win any more rounds.`)) return;
    const { error } = await supabase.rpc("disqualify_participant", { p_participant_id: id });
    if (error) alert(error.message);
    loadParticipants();
  }

  async function handleSimulate(count: number) {
    if (!selectedEvent) return;
    if (!confirm(`Generate ${count} fake test participants for "${selectedEvent.name}"?`)) return;
    setSimulating(true);
    setSimMessage("");
    const { data, error } = await supabase.rpc("simulate_participants", {
      p_event_id: selectedEvent.id,
      p_count: count,
    });
    setSimulating(false);
    if (error) {
      setSimMessage(`Error: ${error.message}`);
      return;
    }
    setSimMessage(`✅ Generated ${data} fake participants.`);
    loadParticipants();
  }

  async function handleClearSimulated() {
    if (!selectedEvent) return;
    if (!confirm("Delete ALL simulated test participants for this event? Real participants are not affected."))
      return;
    setSimulating(true);
    setSimMessage("");
    const { data, error } = await supabase.rpc("delete_simulated_participants", {
      p_event_id: selectedEvent.id,
    });
    setSimulating(false);
    if (error) {
      setSimMessage(`Error: ${error.message}`);
      return;
    }
    setSimMessage(`🗑️ Removed ${data} simulated participants.`);
    loadParticipants();
  }

  // ---------- Render ----------

  if (checkingAuth) return <Centered text="Checking login..." />;

  if (!isAdmin) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center p-6 bg-midnight text-cream">
        <h1 className="text-2xl font-display text-gold mb-6">🦸 Host Login</h1>
        <form onSubmit={handleLogin} className="w-full max-w-xs flex flex-col gap-3">
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-lg px-4 py-3 text-pine bg-cream outline-none"
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-lg px-4 py-3 text-pine bg-cream outline-none"
          />
          <button className="rounded-lg py-3 bg-cranberry font-bold">Log In</button>
          {loginError && <p className="text-cranberry bg-cream rounded p-2 text-sm">{loginError}</p>}
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-midnight text-cream p-4 md:p-8 flex flex-col gap-6 max-w-4xl mx-auto">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-display text-gold">🦸 Host Console</h1>
        <button onClick={() => supabase.auth.signOut()} className="text-sm text-cream/60 underline">
          Log out
        </button>
      </header>

      {/* Game info (only one game is used: HERO26) */}
      {selectedEvent && (
        <section className="bg-pine/30 border border-gold/30 rounded-xl p-4 flex flex-wrap gap-3 items-center">
          <h2 className="font-bold text-gold">
            {selectedEvent.name} <span className="text-cream/60 font-normal">({selectedEvent.event_code})</span>
          </h2>
          <button
            onClick={toggleRegistration}
            className={`px-3 py-2 rounded font-bold text-sm ${
              selectedEvent.registration_open ? "bg-holly" : "bg-cream/20"
            }`}
          >
            Joining: {selectedEvent.registration_open ? "OPEN" : "CLOSED"}
          </button>
          <span className="text-sm text-cream/70">
            {participants.filter((p) => p.status === "active").length} joined
          </span>
        </section>
      )}

      {selectedEvent && (
        <>
          {/* QR / join info */}
          <section className="bg-pine/30 border border-gold/30 rounded-xl p-4 flex flex-wrap items-center gap-4">
            <div className="bg-cream p-3 rounded-lg">
              <QRCodeSVG
                value={
                  typeof window !== "undefined"
                    ? `${window.location.origin}/play/${selectedEvent.event_code}`
                    : ""
                }
                size={100}
                bgColor="#FBF4E6"
                fgColor="#0B3D2E"
              />
            </div>
            <div>
              <p className="text-cream/60 text-sm">Participants join at:</p>
              <p className="text-gold font-bold">
                {typeof window !== "undefined" ? window.location.host : ""}/play/{selectedEvent.event_code}
              </p>
              <p className="text-cream/60 text-sm mt-1">
                Or show the QR code on the TV screen (it displays automatically before a round starts).
              </p>
            </div>
          </section>

          {/* Rounds */}
          <section className="bg-pine/30 border border-gold/30 rounded-xl p-4">
            <h2 className="font-bold text-gold mb-3">Next Round</h2>
            {(() => {
              const roundInProgress = !!activeRound && (activeRound.status === "active" || activeRound.status === "paused");
              const chosen = patterns.find((p) => p.id === newRoundPatternId);
              return (
                <div className="flex flex-wrap gap-4 items-start">
                  {chosen && <PatternPreview grid={chosen.grid} />}
                  <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                    <label className="text-sm text-cream/70">
                      Pattern
                      <select
                        value={newRoundPatternId}
                        onChange={(e) => setNewRoundPatternId(e.target.value)}
                        className="mt-1 w-full bg-cream text-pine rounded px-3 py-2 text-base"
                      >
                        {patterns.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-sm text-cream/70">
                      Prize (optional)
                      <input
                        placeholder="e.g. ₱1,000"
                        value={newRoundPrize}
                        onChange={(e) => setNewRoundPrize(e.target.value)}
                        className="mt-1 w-full bg-cream text-pine rounded px-3 py-2 text-base"
                      />
                    </label>
                    <label className="text-sm text-cream/70">
                      Cards
                      <select
                        value={newRoundCardsMode}
                        onChange={(e) => setNewRoundCardsMode(e.target.value as "same" | "new")}
                        className="mt-1 w-full bg-cream text-pine rounded px-3 py-2 text-base"
                      >
                        <option value="new">Give everyone a new card</option>
                        <option value="same">Keep the same cards</option>
                      </select>
                    </label>
                    <button
                      onClick={handleStartNextRound}
                      disabled={startingNext || !newRoundPatternId}
                      className="mt-1 bg-gold text-pine rounded px-4 py-3 font-display text-xl disabled:opacity-40"
                    >
                      {startingNext ? "Starting..." : "▶ Start New Round"}
                    </button>
                    {roundInProgress && (
                      <p className="text-xs text-cream/60">
                        &quot;{activeRound!.name}&quot; is being played. Starting a new round will end it first.
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}

            {rounds.length > 0 && (
              <>
                <h3 className="font-bold text-gold/80 text-sm mt-5 mb-2">Rounds so far</h3>
                <ul className="flex flex-col gap-1.5">
                  {rounds.map((r) => (
                    <li
                      key={r.id}
                      className={`flex items-center justify-between rounded px-3 py-2 text-sm ${
                        r.id === activeRound?.id && (r.status === "active" || r.status === "paused")
                          ? "bg-cranberry/30 border border-cranberry"
                          : "bg-cream/5"
                      }`}
                    >
                      <span>
                        {allPatternsRef.current.find((p) => p.id === r.pattern_id)?.name ?? r.name}
                        {r.prize && ` — ${r.prize}`}{" "}
                        <span className="text-xs text-cream/50">[{r.status}]</span>
                      </span>
                      {r.status === "pending" && (
                        <button
                          onClick={() => handleStartRound(r.id)}
                          className="bg-holly rounded px-3 py-1 text-sm font-bold disabled:opacity-40"
                        >
                          Start
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {/* Draw controls */}
          {activeRound && (
            <section className="bg-pine/30 border border-gold/30 rounded-xl p-4 flex flex-col items-center gap-3">
              <h2 className="font-bold text-gold self-start">
                Drawing — {activeRound.name} [{activeRound.status}]
              </h2>

              {pendingWinners.length > 0 && (
                <div className="w-full bg-gold text-pine rounded-lg p-4 text-center">
                  <p className="font-display font-bold text-xl mb-2">
                    🎉 {pendingWinners.length} WINNER{pendingWinners.length > 1 ? "S" : ""} DETECTED
                  </p>
                  <ul className="mb-3">
                    {pendingWinners.map((w) => (
                      <li key={w.winner_id} className="font-bold">
                        {w.participant_name} — Card #{String(w.card_number).padStart(3, "0")}
                      </li>
                    ))}
                  </ul>
                  <button
                    onClick={handleConfirmWinners}
                    disabled={confirming}
                    className="bg-cranberry text-cream rounded px-4 py-2 font-bold disabled:opacity-50"
                  >
                    {confirming ? "Confirming..." : "Confirm & Celebrate 🎊"}
                  </button>
                </div>
              )}

              <button
                onClick={handleDraw}
                disabled={drawing || activeRound.status !== "active" || pendingWinners.length > 0}
                className="w-40 h-40 rounded-full bg-cranberry border-4 border-gold text-2xl font-display font-bold disabled:opacity-40"
              >
                {drawing ? "..." : "DRAW"}
              </button>

              {lastCallout && (
                <p className="text-gold font-bold text-lg text-center">
                  {lastCallout.letter}-{lastCallout.number}: {lastCallout.text}
                </p>
              )}

              <div className="flex flex-wrap gap-1.5 justify-center max-w-xl">
                {draws.map((d) => (
                  <span key={d.id} className="bg-cream/10 rounded px-2 py-1 text-sm">
                    {d.letter}{d.number}
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 justify-center pt-2 border-t border-gold/20 w-full">
                <button onClick={handleUndo} className="bg-cream/10 rounded px-3 py-1.5 text-sm">
                  Undo Last
                </button>
                <button onClick={handlePauseResume} className="bg-cream/10 rounded px-3 py-1.5 text-sm">
                  {activeRound.status === "active" ? "Pause" : "Resume"}
                </button>
                <button onClick={handleEndRound} className="bg-cream/10 rounded px-3 py-1.5 text-sm">
                  End Round
                </button>
                <button onClick={handleResetRound} className="bg-cream/10 rounded px-3 py-1.5 text-sm text-cranberry">
                  Reset Round
                </button>
              </div>
            </section>
          )}

          {/* Participants */}
          <section className="bg-pine/30 border border-gold/30 rounded-xl p-4">
            <h2 className="font-bold text-gold mb-2">
              Participants ({participants.filter((p) => p.status === "active").length})
            </h2>
            <div className="max-h-64 overflow-y-auto flex flex-col gap-1">
              {participants.map((p) => {
                const myCard = cards.find((c) => c.participant_id === p.id);
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between px-2 py-1.5 rounded text-sm ${
                      p.status === "disqualified" ? "opacity-40" : "bg-cream/5"
                    }`}
                  >
                    <span>
                      {p.name}{" "}
                      {myCard && <span className="text-gold">#{String(myCard.card_number).padStart(3, "0")}</span>}
                      {p.status === "disqualified" && " (removed)"}
                    </span>
                    {p.status === "active" && (
                      <button
                        onClick={() => handleRemoveParticipant(p.id, p.name)}
                        className="text-cranberry text-xs underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
              {participants.length === 0 && <p className="text-cream/50 text-sm">No participants yet.</p>}
            </div>
          </section>

          {/* Simulation Mode */}
          <section className="bg-pine/30 border border-cranberry/50 rounded-xl p-4">
            <h2 className="font-bold text-gold mb-1">🧪 Simulation Mode</h2>
            <p className="text-sm text-cream/60 mb-3">
              Generate fake test participants to stress-test the app before the party. Easy to delete afterward.
            </p>
            <div className="flex flex-wrap gap-2 mb-2">
              {[10, 50, 100, 200, 300].map((n) => (
                <button
                  key={n}
                  onClick={() => handleSimulate(n)}
                  disabled={simulating}
                  className="bg-cream/10 rounded px-3 py-1.5 text-sm font-bold disabled:opacity-50"
                >
                  +{n} players
                </button>
              ))}
              <button
                onClick={handleClearSimulated}
                disabled={simulating}
                className="bg-cranberry rounded px-3 py-1.5 text-sm font-bold disabled:opacity-50 ml-auto"
              >
                🗑️ Clear all simulated
              </button>
            </div>
            {simMessage && <p className="text-sm text-gold">{simMessage}</p>}
          </section>

          {/* Callout manager */}
          <section className="bg-pine/30 border border-gold/30 rounded-xl p-4">
            <button
              onClick={() => setShowCallouts((v) => !v)}
              className="font-bold text-gold w-full text-left flex items-center justify-between"
            >
              <span>Pinoy Callouts ({callouts.filter((c) => c.enabled).length}/{callouts.length} enabled)</span>
              <span>{showCallouts ? "▲" : "▼"}</span>
            </button>
            {showCallouts && (
              <div className="max-h-72 overflow-y-auto mt-3 flex flex-col gap-1">
                {callouts.map((c) => (
                  <label
                    key={c.number}
                    className={`flex items-center gap-2 px-2 py-1 rounded text-sm ${
                      c.enabled ? "bg-cream/5" : "opacity-40"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={() => toggleCallout(c.number, c.enabled)}
                    />
                    <span className="font-bold text-gold w-10">
                      {c.letter}{c.number}
                    </span>
                    <span className="flex-1">{c.text}</span>
                    {c.is_special && <span className="text-xs text-cranberry">SPECIAL</span>}
                  </label>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function PatternPreview({ grid }: { grid: boolean[][] }) {
  return (
    <div className="bg-pine/60 border border-gold/40 rounded-lg p-2">
      <div className="grid grid-cols-5 gap-0.5 mb-0.5">
        {["B", "I", "N", "G", "O"].map((l) => (
          <div key={l} className="w-7 text-center text-xs font-display text-gold">
            {l}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-5 gap-0.5">
        {grid.flatMap((row, r) =>
          row.map((on, c) => (
            <div
              key={`${r}-${c}`}
              className={`w-7 h-7 rounded-sm ${on ? "bg-cranberry" : "bg-cream/15"}`}
            />
          ))
        )}
      </div>
    </div>
  );
}

function Centered({ text }: { text: string }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-midnight text-cream">
      <p>{text}</p>
    </main>
  );
}
