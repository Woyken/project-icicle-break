import { For, Show, createMemo, createSignal, onSettled } from "solid-js";
import {
  commitPartyMemberName,
  defaultMemberName,
  gamepadControls,
  isControlTaken,
  joinWithControl,
  MAX_PARTY,
  party,
  removeLocalPenguin,
  renamePartyMember,
  setScreen,
  type PartyMember,
} from "../state/appState";
import {
  controlLabel,
  GAMEPAD_SEAT_COUNT,
  padControl,
  resolveKey,
  type ControlId,
} from "../input/mapping";
import { playUiSfx } from "../state/audioBridge";
import { NAME_MAX_LENGTH, playerTag } from "../state/format";
import { colorHex } from "../state/hudModel";
import { touchMode } from "../state/inputMode";
import {
  canHostStart,
  groupRoster,
  netStatusLine,
  partyCapacity,
  type RosterPenguinLike,
} from "../state/netHelpers";
import {
  leaveRoomToLanding,
  netLobby,
  schedulePartySync,
  setOnlineReady,
  syncLocalParty,
  type NetLobbyState,
} from "../state/netState";
import { session } from "../state/session";
import AuroraBackdrop from "./AuroraBackdrop";
import { ControlGlyph } from "./ControlVisual";
import RoomSharePanel from "./RoomSharePanel";
import Sprite from "./Sprite";

interface JoinUi {
  canAdd: boolean;
  /** False on touch-first devices until a physical key has been pressed. */
  showKeyboard: boolean;
  onJoin: (control: ControlId) => void;
}

// ---------------------------------------------------------------------------
// Joined penguin cards (rail) — control lives in a small unboxed corner icon
// ---------------------------------------------------------------------------

interface PartyCardProps {
  member: PartyMember;
  index: number;
  /** Ready-vote checkmark for this penguin (online lobby). */
  ready?: boolean;
  /** Whether the remove button is offered (online keeps at least one local penguin). */
  canRemove?: boolean;
  /** Net-mode hooks (local lobby omits them and keeps the original behaviour). */
  onRename?: (index: number, value: string) => void;
  onCommit?: (index: number) => void;
  onRemove?: (index: number) => void;
}

function PartyCard(props: PartyCardProps) {
  const inputId = () => `party-name-${props.index}`;
  const displayName = () => props.member.name.trim() || defaultMemberName(props.index);
  const handleRename = (value: string) => {
    renamePartyMember(props.index, value);
    props.onRename?.(props.index, value);
  };
  const handleCommit = () => {
    commitPartyMemberName(props.index);
    props.onCommit?.(props.index);
  };
  const handleRemove = () => {
    if (props.onRemove) {
      props.onRemove(props.index);
      return;
    }
    if (removeLocalPenguin(props.index)) playUiSfx("ui_move");
  };
  return (
    <li
      class="party-card party-rail-card"
      data-testid="player-card"
      data-control={props.member.control}
      style={{ "--accent": colorHex(props.member.colorIndex) }}
    >
      <div class="party-card-top">
        <span class="party-tag">{playerTag(props.index)}</span>
        <span class="party-card-actions">
          <Show when={props.ready}>
            <span class="party-ready" data-testid="ready-badge" title="Ready">
              ✓
            </span>
          </Show>
          <Show when={props.canRemove !== false}>
            <button
              type="button"
              class="party-card-remove"
              data-testid={`remove-penguin-${props.index}`}
              aria-label={`Remove ${displayName()} from the party`}
              title="Remove penguin (frees its control)"
              onClick={handleRemove}
            >
              <span aria-hidden="true">✕</span>
            </button>
          </Show>
        </span>
      </div>
      <div class="party-avatar" aria-hidden="true">
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
      </div>
      <label class="sr-only" for={inputId()}>
        Penguin {props.index + 1}
      </label>
      <input
        id={inputId()}
        class="party-name"
        data-testid={`party-name-${props.index}`}
        type="text"
        maxlength={NAME_MAX_LENGTH}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        placeholder={defaultMemberName(props.index)}
        value={props.member.name}
        onInput={(event) => handleRename(event.currentTarget.value)}
        onBlur={handleCommit}
      />
      <span
        class="control-corner"
        data-testid={`party-control-${props.index}`}
        data-control={props.member.control}
        title={controlLabel(props.member.control)}
        aria-label={`Control: ${controlLabel(props.member.control)}`}
      >
        <ControlGlyph control={props.member.control} mode="corner" />
      </span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Single expanding Join slot: icon-only choices for each available control
// ---------------------------------------------------------------------------

type JoinChoice = "wasd" | "arrows" | "gamepad" | "touch";

function JoinKey(props: {
  control: ControlId;
  testId: string;
  label: string;
  onJoin: (control: ControlId) => void;
  use?: boolean;
  arrow?: boolean;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      class={[
        "ctl-key",
        "join-key",
        props.use && "ctl-key-use",
        props.arrow && "ctl-key-arrow",
        props.wide && "ctl-key-wide",
      ]}
      data-testid={props.testId}
      title={`Join with ${controlLabel(props.control)}`}
      aria-label={`Join with ${controlLabel(props.control)} (${props.label})`}
      onClick={() => props.onJoin(props.control)}
    >
      {props.label}
    </button>
  );
}

function JoinOption(props: { choice: JoinChoice; onJoin: (control: ControlId) => void }) {
  return (
    <Show
      when={props.choice === "wasd"}
      fallback={
        <Show
          when={props.choice === "arrows"}
          fallback={
            <Show
              when={props.choice === "gamepad"}
              fallback={
                // Only the touch control itself is a tap target; slot gaps do nothing.
                <button
                  type="button"
                  class="join-option join-option-btn"
                  data-testid="join-control-touch"
                  data-control="touch"
                  title="Join with touch controls"
                  aria-label="Join with touch controls"
                  onClick={() => props.onJoin("touch")}
                >
                  <ControlGlyph control="touch" />
                </button>
              }
            >
              {/* Decorative hint: pressing any button on a physical gamepad joins. */}
              <div
                class="join-option join-option-hint"
                data-testid="join-control-pad"
                data-control="pad0"
                role="img"
                aria-label="Press any button on a Gamepad to join"
                title="Press any button on Gamepad to join"
              >
                <ControlGlyph control="pad0" />
              </div>
            </Show>
          }
        >
          <div
            class="join-option join-option-keys"
            data-testid="join-control-arrows"
            role="group"
            aria-label="Join with Arrow keys"
          >
            <span class="ctl-glyph ctl-glyph-keys ctl-glyph-arrows">
              <span class="ctl-cluster">
                <span class="ctl-row">
                  <kbd class="ctl-key ctl-key-ghost">·</kbd>
                  <JoinKey
                    control="arrows"
                    testId="join-key-arrows-up"
                    label="↑"
                    arrow
                    onJoin={props.onJoin}
                  />
                  <JoinKey
                    control="arrows"
                    testId="join-key-arrows-enter"
                    label="↵"
                    use
                    wide
                    onJoin={props.onJoin}
                  />
                </span>
                <span class="ctl-row">
                  <JoinKey
                    control="arrows"
                    testId="join-key-arrows-left"
                    label="←"
                    arrow
                    onJoin={props.onJoin}
                  />
                  <JoinKey
                    control="arrows"
                    testId="join-key-arrows-down"
                    label="↓"
                    arrow
                    onJoin={props.onJoin}
                  />
                  <JoinKey
                    control="arrows"
                    testId="join-key-arrows-right"
                    label="→"
                    arrow
                    onJoin={props.onJoin}
                  />
                </span>
              </span>
            </span>
          </div>
        </Show>
      }
    >
      <div
        class="join-option join-option-keys"
        data-testid="join-control-wasd"
        role="group"
        aria-label="Join with WASD keys"
      >
        <span class="ctl-glyph ctl-glyph-keys ctl-glyph-wasd">
          <span class="ctl-cluster">
            <span class="ctl-row">
              <kbd class="ctl-key ctl-key-ghost">·</kbd>
              <JoinKey control="wasd" testId="join-key-wasd-W" label="W" onJoin={props.onJoin} />
              <JoinKey
                control="wasd"
                testId="join-key-wasd-E"
                label="E"
                use
                onJoin={props.onJoin}
              />
            </span>
            <span class="ctl-row">
              <JoinKey control="wasd" testId="join-key-wasd-A" label="A" onJoin={props.onJoin} />
              <JoinKey control="wasd" testId="join-key-wasd-S" label="S" onJoin={props.onJoin} />
              <JoinKey control="wasd" testId="join-key-wasd-D" label="D" onJoin={props.onJoin} />
            </span>
          </span>
        </span>
      </div>
    </Show>
  );
}

function JoinSlot(props: { ui: JoinUi; fullMessage?: string }) {
  const nextPad = () => gamepadControls().find((control) => !isControlTaken(control)) ?? null;
  const options = createMemo<JoinChoice[]>(() => {
    const list: JoinChoice[] = [];
    // Touch-first devices don't advertise keyboard seats unless a physical key shows up.
    if (props.ui.showKeyboard) {
      if (!isControlTaken("wasd")) list.push("wasd");
      if (!isControlTaken("arrows")) list.push("arrows");
    }
    if (nextPad()) list.push("gamepad");
    if (touchMode() && !isControlTaken("touch")) list.push("touch");
    return list;
  });
  const full = () => !props.ui.canAdd;
  return (
    <Show
      when={!full()}
      fallback={
        <li class="join-seat full" data-testid="join-full" role="status">
          <b>Party full</b>
          <span>{props.fullMessage ?? "6 penguins — remove one to open a seat."}</span>
        </li>
      }
    >
      <li class="join-seat" data-testid="join-slot">
        <div class="join-seat-title">＋ Join in</div>
        <Show when={options().length > 0}>
          <div class="join-seat-options">
            <For each={options()}>
              {(choice) => <JoinOption choice={choice} onJoin={props.ui.onJoin} />}
            </For>
          </div>
        </Show>
      </li>
    </Show>
  );
}

function LaunchSteps() {
  return (
    <ul class="run-steps">
      <li>
        <span class="run-step-num" aria-hidden="true">
          1
        </span>
        <span>
          Follow the slanting snow and your scarf — walk into the wind to find each igloo, warming
          up at campfires and shelters on the way.
        </span>
      </li>
      <li>
        <span class="run-step-num" aria-hidden="true">
          2
        </span>
        <span>Inside: open the chest, pick 1 of 3 offers, hold the exit mat to move on.</span>
      </li>
      <li>
        <span class="run-step-num" aria-hidden="true">
          3
        </span>
        <span>After igloo 3, topple Big Frost to finish the run.</span>
      </li>
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Local lobby body (single-device flow)
// ---------------------------------------------------------------------------

function LocalLobbyBody(props: { joinUi: JoinUi; startLocalRun: () => void }) {
  return (
    <div class="lobby-grid">
      <section class="pixel-panel party-panel" aria-labelledby="party-title">
        <header class="panel-head">
          <h2 id="party-title" class="panel-title">
            Party
          </h2>
          <span class="chip">
            {party.length} / {MAX_PARTY} penguins
          </span>
        </header>
        <ul class={["party-rail", { single: party.length === 0 }]} data-testid="party-rail">
          <For each={party}>{(member, index) => <PartyCard member={member} index={index()} />}</For>
          <JoinSlot ui={props.joinUi} />
        </ul>
      </section>

      <div class="lobby-side">
        <section class="pixel-panel launch-panel" aria-labelledby="launch-title">
          <p class="launch-kicker">
            Next expedition ·{" "}
            {party.length === 0
              ? "waiting for penguins"
              : party.length === 1
                ? "solo penguin"
                : `${party.length} penguins`}
          </p>
          <h2 id="launch-title" class="launch-title">
            3 snowfields · 3 igloos · 1 Big Frost
          </h2>
          <LaunchSteps />
          <button
            type="button"
            class="btn btn-primary btn-start"
            data-testid="start-run"
            disabled={party.length === 0}
            onClick={props.startLocalRun}
          >
            <span class="btn-glyph" aria-hidden="true">
              ▶
            </span>
            Start run
          </button>
          <p class="launch-note">
            <Show when={party.length > 0} fallback="Pick a control in Join in to start a run.">
              <kbd>Esc</kbd> or <kbd>P</kbd> pauses mid-run · runs take about 8–12 minutes
            </Show>
          </p>
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Online lobby body (hostless peers — one flat group of separate players)
// ---------------------------------------------------------------------------

interface FlatPlayerRow {
  key: string;
  penguin: RosterPenguinLike;
  ready: boolean;
  localIndex: number | null;
  globalIndex: number;
}

function RemotePlayerCard(props: { penguin: RosterPenguinLike; index: number; ready: boolean }) {
  return (
    <li
      class="party-card party-rail-card remote player-card"
      data-testid="player-card"
      data-remote="true"
      title="Remote player"
      style={{ "--accent": colorHex(props.penguin.colorIndex) }}
    >
      <div class="party-card-top">
        <span class="party-tag">{`P${props.index + 1}`}</span>
        <Show when={props.ready}>
          <span class="party-ready" data-testid="ready-badge" title="Ready">
            ✓
          </span>
        </Show>
      </div>
      <div class="party-avatar" aria-hidden="true">
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
      </div>
      <span class="party-name-static" data-testid="remote-penguin-name">
        {props.penguin.name || `Penguin ${props.index + 1}`}
      </span>
    </li>
  );
}

function NetLobbyBody(props: {
  lobby: NetLobbyState;
  joinUi: JoinUi;
  onRemoveLocal: (index: number) => void;
  startNetRun: () => void;
}) {
  const groups = createMemo(() => groupRoster(props.lobby.devices, props.lobby.selfPeerId));
  const capacity = createMemo(() => partyCapacity(party.length, groups().remotePenguins));
  const hasOwnDevice = () => props.lobby.devices.some((d) => d.peerId === props.lobby.selfPeerId);
  const selfReady = () => props.lobby.selfReady;
  const statusText = createMemo(() =>
    netStatusLine({
      role: "peer",
      status: props.lobby.status,
      deviceCount: props.lobby.devices.length,
      penguinCount: capacity().total,
      error: props.lobby.error,
    }),
  );
  const gameInProgress = () => props.lobby.gameInProgress;
  const countdownSeconds = () => {
    const ms = props.lobby.countdownRemainingMs;
    return ms === null ? null : Math.max(0, Math.ceil(ms / 1000));
  };
  const startEnabled = () =>
    !gameInProgress() && canHostStart("peer", capacity().total, props.lobby.status);
  const totalLabel = () =>
    `${capacity().total === 1 ? "solo penguin" : `${capacity().total} penguins`}`;

  const flatPlayers = createMemo<FlatPlayerRow[]>(() => {
    const rows: FlatPlayerRow[] = [];
    let localIndex = 0;
    let globalIndex = 0;
    for (const device of props.lobby.devices) {
      const isLocal = device.peerId === props.lobby.selfPeerId;
      for (const penguin of device.penguins) {
        rows.push({
          key: `${device.peerId}:${penguin.penguinId ?? globalIndex}`,
          penguin,
          ready: isLocal ? selfReady() : penguin.ready === true,
          localIndex: isLocal ? localIndex : null,
          globalIndex,
        });
        if (isLocal) localIndex += 1;
        globalIndex += 1;
      }
    }
    return rows;
  });

  return (
    <div class="net-lobby-grid">
      <section class="pixel-panel party-panel" aria-labelledby="party-title">
        <header class="panel-head">
          <h2 id="party-title" class="panel-title">
            Players
          </h2>
          <span class="chip">
            {capacity().total} / {MAX_PARTY} penguins
          </span>
        </header>
        <ul
          class={[
            "party-rail",
            "net-party-list",
            { single: !hasOwnDevice() && party.length === 0 },
          ]}
          data-testid="party-rail"
        >
          <For each={flatPlayers()}>
            {(row) => (
              <Show
                when={row.localIndex !== null}
                fallback={
                  <RemotePlayerCard
                    penguin={row.penguin}
                    index={row.globalIndex}
                    ready={row.ready}
                  />
                }
              >
                <PartyCard
                  member={
                    party[row.localIndex!] ?? {
                      name: row.penguin.name,
                      colorIndex: row.penguin.colorIndex,
                      control: "wasd",
                    }
                  }
                  index={row.localIndex!}
                  ready={row.ready}
                  canRemove={party.length > 1}
                  onRename={() => schedulePartySync()}
                  onCommit={() => syncLocalParty()}
                  onRemove={props.onRemoveLocal}
                />
              </Show>
            )}
          </For>
          <Show when={!hasOwnDevice()}>
            <For each={party}>
              {(member, index) => (
                <PartyCard
                  member={member}
                  index={index()}
                  ready={selfReady()}
                  canRemove={party.length > 1}
                  onRename={() => schedulePartySync()}
                  onCommit={() => syncLocalParty()}
                  onRemove={props.onRemoveLocal}
                />
              )}
            </For>
          </Show>
          <JoinSlot
            ui={props.joinUi}
            fullMessage="Six penguins is the room limit — remove one to open a seat."
          />
        </ul>
      </section>

      <div class="lobby-side">
        <RoomSharePanel lobby={props.lobby} statusText={statusText()} />

        <section class="pixel-panel launch-panel" aria-labelledby="launch-title">
          <p class="launch-kicker">Next expedition · {totalLabel()}</p>
          <h2 id="launch-title" class="launch-title">
            3 snowfields · 3 igloos · 1 Big Frost
          </h2>
          <Show
            when={gameInProgress()}
            fallback={
              <>
                <button
                  type="button"
                  class={["btn", "btn-primary", "btn-start", { "is-ready": selfReady() }]}
                  data-testid="start-run"
                  data-ready={selfReady() ? "true" : "false"}
                  aria-pressed={selfReady() ? "true" : "false"}
                  disabled={!startEnabled()}
                  onClick={props.startNetRun}
                >
                  <span class="btn-glyph" aria-hidden="true">
                    {selfReady() ? "✓" : "▶"}
                  </span>
                  {selfReady() ? "Ready" : "Start run"}
                </button>
                <p class="ready-status" data-testid="ready-status" role="status">
                  {props.lobby.readyCount} / {props.lobby.totalPenguins} ready · need{" "}
                  {props.lobby.requiredReady} to start
                </p>
                <Show when={countdownSeconds() !== null}>
                  <p class="start-countdown" data-testid="start-countdown" role="status">
                    Starting in {countdownSeconds()}…
                  </p>
                </Show>
                <p class="launch-note">
                  Press <strong>Start run</strong> to mark all your penguins ready · at least half
                  the players (✓ checkmarks) must be ready · <kbd>Esc</kbd> / <kbd>P</kbd> pauses
                  for you
                </p>
              </>
            }
          >
            <p class="waiting-hint game-in-progress" data-testid="game-in-progress" role="status">
              Game in progress — waiting for it to end…
            </p>
            <p class="launch-note">
              You joined while a run is underway. You are still in the lobby and will join the next
              run as soon as it ends.
            </p>
          </Show>
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lobby screen
// ---------------------------------------------------------------------------

export default function Lobby() {
  // Touch-first devices hide the keyboard seats until a physical key is pressed.
  const [keyboardDetected, setKeyboardDetected] = createSignal(false);
  const showKeyboard = () => !touchMode() || keyboardDetected();

  const capacity = createMemo(() => {
    const lobby = netLobby();
    if (!lobby) return partyCapacity(party.length, 0);
    const groups = groupRoster(lobby.devices, lobby.selfPeerId);
    return partyCapacity(party.length, groups.remotePenguins);
  });

  const joinSeat = (control: ControlId) => {
    if (!capacity().canAddLocal || isControlTaken(control)) {
      playUiSfx("ui_move");
      return;
    }
    if (joinWithControl(control)) {
      playUiSfx("ui_confirm");
      if (netLobby()) syncLocalParty();
    } else {
      playUiSfx("ui_move");
    }
  };

  const removeSeat = (index: number) => {
    if (netLobby() && party.length <= 1) {
      playUiSfx("ui_move");
      return;
    }
    if (removeLocalPenguin(index)) {
      playUiSfx("ui_move");
      if (netLobby()) syncLocalParty();
    }
  };

  const backToTitle = () => {
    playUiSfx("ui_move");
    if (netLobby()) {
      leaveRoomToLanding();
      return;
    }
    setScreen("landing");
  };

  const startLocalRun = () => {
    if (party.length === 0) return;
    const players: PartyMember[] = [];
    for (let i = 0; i < party.length; i++) {
      players.push({ ...party[i]!, name: commitPartyMemberName(i), colorIndex: i });
    }
    playUiSfx("ui_confirm");
    session.startRun(players);
    setScreen("game");
  };

  const startNetRun = () => {
    const lobby = netLobby();
    if (
      !lobby ||
      lobby.status === "connecting" ||
      lobby.status === "error" ||
      lobby.gameInProgress
    ) {
      return;
    }
    for (let i = 0; i < party.length; i++) commitPartyMemberName(i);
    syncLocalParty();
    const nextReady = !lobby.selfReady;
    setOnlineReady(nextReady);
    playUiSfx(nextReady ? "ui_confirm" : "ui_move");
  };

  // Gamepad join: pressing any button on a free controller claims its pad seat.
  onSettled(() => {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
      return;
    }
    const wasDown = new Map<number, boolean>();
    const readPads = (): (Gamepad | null)[] => {
      try {
        return navigator.getGamepads() ?? [];
      } catch {
        return [];
      }
    };
    const timer = window.setInterval(() => {
      const pads = readPads();
      for (const pad of pads) {
        if (!pad || pad.connected === false) continue;
        const buttons = pad.buttons ?? [];
        let pressed = false;
        for (let i = 0; i < buttons.length; i++) {
          const button = buttons[i];
          if (button && (button.pressed || (button.value ?? 0) > 0.5)) {
            pressed = true;
            break;
          }
        }
        const before = wasDown.get(pad.index) ?? false;
        wasDown.set(pad.index, pressed);
        if (!pressed || before) continue;
        if (pad.index < 0 || pad.index >= GAMEPAD_SEAT_COUNT) continue;
        const control = padControl(pad.index);
        if (!isControlTaken(control) && capacity().canAddLocal) joinSeat(control);
      }
    }, 120);
    return () => window.clearInterval(timer);
  });

  // Keyboard join: pressing W/A/S/D/E claims WASD; arrows / Enter claim Arrows.
  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      // Any real hardware key proves a physical keyboard exists (on-screen phone
      // keyboards report "Unidentified" / no code and don't count).
      if (event.code && event.code !== "Unidentified") setKeyboardDetected(true);
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
        const isActivation =
          event.code === "Space" || event.code === "Enter" || event.code === "NumpadEnter";
        // Let a focused button/link keep its native Space/Enter activation.
        if (isActivation && target.closest("button, a, [role=button]")) return;
      }
      const binding = resolveKey(event.code, "solo");
      if (!binding) return;
      const control: ControlId = binding.scheme;
      if (isControlTaken(control) || !capacity().canAddLocal) return;
      event.preventDefault();
      joinSeat(control);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const joinUi = (): JoinUi => ({
    canAdd: capacity().canAddLocal,
    showKeyboard: showKeyboard(),
    onJoin: joinSeat,
  });

  return (
    <main class="screen lobby" data-screen="lobby">
      <AuroraBackdrop />
      <div class="lobby-inner">
        <header class="lobby-head">
          <div class="lobby-title-wrap">
            <p class="eyebrow">
              <span class="eyebrow-dot" aria-hidden="true" />
              Base Camp
            </p>
            <h1 class="screen-title">Your expedition party</h1>
          </div>
          <button
            type="button"
            class="btn btn-ghost btn-back"
            data-testid="back-to-landing"
            onClick={backToTitle}
          >
            <span aria-hidden="true">←</span> {netLobby() ? "Leave room" : "Title"}
          </button>
        </header>

        <Show
          when={netLobby()}
          fallback={<LocalLobbyBody joinUi={joinUi()} startLocalRun={startLocalRun} />}
        >
          {(lobby) => (
            <NetLobbyBody
              lobby={lobby()}
              joinUi={joinUi()}
              onRemoveLocal={removeSeat}
              startNetRun={startNetRun}
            />
          )}
        </Show>
      </div>
    </main>
  );
}
