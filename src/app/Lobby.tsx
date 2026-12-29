import { For, Show, createMemo, onSettled } from "solid-js";
import {
  addLocalPenguin,
  commitPartyMemberName,
  defaultMemberName,
  MAX_PARTY,
  party,
  removeLocalPenguin,
  renamePartyMember,
  setScreen,
  type PartyMember,
} from "../state/appState";
import { playUiSfx } from "../state/audioBridge";
import { controlHintFor, NAME_MAX_LENGTH, playerTag } from "../state/format";
import { colorHex } from "../state/hudModel";
import { touchMode } from "../state/inputMode";
import {
  canHostStart,
  groupRoster,
  netStatusLine,
  partyCapacity,
  type RosterDeviceLike,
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
import RoomSharePanel from "./RoomSharePanel";
import Sprite from "./Sprite";

interface PartyCardProps {
  member: PartyMember;
  index: number;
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
    removeLocalPenguin(props.index);
    playUiSfx("ui_move");
  };
  return (
    <li class="party-card" style={{ "--accent": colorHex(props.member.colorIndex) }}>
      <div class="party-portrait" aria-hidden="true">
        <span class="party-portrait-glow" />
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
        <span class="party-tag">{playerTag(props.index)}</span>
      </div>
      <div class="party-info">
        <label class="field-label party-label" for={inputId()}>
          Penguin {props.index + 1}
        </label>
        <input
          id={inputId()}
          class="field-input party-name"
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
        <p class="party-controls">{controlHintFor(props.index, touchMode())}</p>
      </div>
      <Show when={props.index > 0}>
        <button
          type="button"
          class="btn btn-icon btn-remove"
          data-testid={`remove-penguin-${props.index}`}
          aria-label={`Remove ${displayName()} from the party`}
          title="Remove penguin"
          onClick={handleRemove}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </Show>
    </li>
  );
}

function ControlsPanel(props: { partyLength: number }) {
  return (
    <section class="pixel-panel controls-panel" aria-labelledby="controls-title">
      <h2 id="controls-title" class="panel-title">
        Controls
      </h2>
      <ul class="controls-list">
        <li>
          <span class="control-who">P1</span>
          <span>
            <kbd>W</kbd>
            <kbd>A</kbd>
            <kbd>S</kbd>
            <kbd>D</kbd> move · <kbd>E</kbd> / <kbd>Space</kbd> interact
          </span>
        </li>
        <Show when={props.partyLength === 1}>
          <li data-testid="control-row-solo">
            <span class="control-who">Solo</span>
            <span>
              Arrow keys also move P1 · <kbd>Enter</kbd> interacts
            </span>
          </li>
        </Show>
        <li>
          <span class="control-who">P2</span>
          <span>
            Arrow keys move · <kbd>Enter</kbd> interacts
          </span>
        </li>
        <li>
          <span class="control-who">P3+</span>
          <span>
            Gamepad stick / D-pad moves · <kbd>A</kbd> interacts
          </span>
        </li>
        <li>
          <span class="control-who">Touch</span>
          <span>Left stick + USE button (play in landscape)</span>
        </li>
      </ul>
    </section>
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
// Local lobby body (single-device flow — DOM kept identical for existing E2E)
// ---------------------------------------------------------------------------

function LocalLobbyBody(props: {
  addPenguin: () => void;
  addNote: () => string;
  canAdd: boolean;
  startLocalRun: () => void;
}) {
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
        <ul class="party-list">
          <For each={party}>{(member, index) => <PartyCard member={member} index={index()} />}</For>
        </ul>
        <div class="party-add-row">
          <button
            type="button"
            class="btn btn-add"
            data-testid="add-local-penguin"
            aria-describedby="add-penguin-note"
            disabled={!props.canAdd}
            onClick={props.addPenguin}
          >
            <span class="btn-plus" aria-hidden="true">
              ＋
            </span>
            Add penguin
          </button>
          <p class="party-add-note" id="add-penguin-note">
            {props.addNote()}
          </p>
        </div>
      </section>

      <div class="lobby-side">
        <section class="pixel-panel launch-panel" aria-labelledby="launch-title">
          <p class="launch-kicker">
            Next expedition · {party.length === 1 ? "solo penguin" : `${party.length} penguins`}
          </p>
          <h2 id="launch-title" class="launch-title">
            3 snowfields · 3 igloos · 1 Big Frost
          </h2>
          <LaunchSteps />
          <button
            type="button"
            class="btn btn-primary btn-start"
            data-testid="start-run"
            onClick={props.startLocalRun}
          >
            <span class="btn-glyph" aria-hidden="true">
              ▶
            </span>
            Start run
          </button>
          <p class="launch-note">
            <kbd>Esc</kbd> or <kbd>P</kbd> pauses mid-run · runs take about 8–12 minutes
          </p>
        </section>

        <ControlsPanel partyLength={party.length} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Online lobby body (host / guest)
// ---------------------------------------------------------------------------

function RemoteDeviceGroup(props: { device: RosterDeviceLike }) {
  return (
    <li class="device-group remote" data-testid="device-remote">
      <div class="device-head">
        <span class={["device-badge", props.device.isHost ? "host" : "guest"]}>
          {props.device.isHost ? "Leader" : "Peer"}
        </span>
        <span class="device-label">{props.device.label}</span>
        <Show when={props.device.ready === true}>
          <span class="device-ready" data-testid="ready-badge">
            ✓ Ready
          </span>
        </Show>
        <span class="device-meta">
          <i class={["device-dot", { online: props.device.connected }]} aria-hidden="true" />
          {props.device.connected ? "online" : "offline"} · {props.device.penguins.length}{" "}
          {props.device.penguins.length === 1 ? "penguin" : "penguins"}
        </span>
      </div>
      <ul class="device-penguins">
        <For each={props.device.penguins}>
          {(penguin, index) => (
            <li class="party-card remote" style={{ "--accent": colorHex(penguin.colorIndex) }}>
              <div class="party-portrait" aria-hidden="true">
                <span class="party-portrait-glow" />
                <Sprite
                  path="sprites/penguin/penguin_idle_0.png"
                  fallback="🐧"
                  class="party-penguin"
                />
                <span class="party-tag">{props.device.isHost ? "LEAD" : "PEER"}</span>
              </div>
              <div class="party-info">
                <span class="field-label party-label">Remote penguin</span>
                <span class="party-name-static" data-testid="remote-penguin-name">
                  {penguin.name || `Penguin ${index() + 1}`}
                </span>
                <p class="party-controls">
                  {penguin.penguinId !== null && penguin.penguinId !== undefined
                    ? `Seat ${penguin.penguinId} · played on ${props.device.label}`
                    : `Played on ${props.device.label}`}
                </p>
              </div>
            </li>
          )}
        </For>
      </ul>
    </li>
  );
}

function OwnDeviceGroup(props: { isHost: boolean; isReady: boolean; displayName: string }) {
  return (
    <li class="device-group own" data-testid="device-own">
      <div class="device-head">
        <span class={["device-badge", props.isHost ? "host" : "guest", "own"]}>
          {props.isHost ? "Leader · You" : "Peer · You"}
        </span>
        <span class="device-label">{props.displayName}'s device</span>
        <Show when={props.isReady}>
          <span class="device-ready" data-testid="ready-badge">
            ✓ Ready
          </span>
        </Show>
        <span class="device-meta">
          <i class="device-dot online" aria-hidden="true" />
          {party.length} local {party.length === 1 ? "penguin" : "penguins"}
        </span>
      </div>
      <ul class="device-penguins">
        <For each={party}>
          {(member, index) => (
            <PartyCard
              member={member}
              index={index()}
              onRename={() => schedulePartySync()}
              onCommit={() => syncLocalParty()}
              onRemove={(i) => {
                if (removeLocalPenguin(i)) {
                  playUiSfx("ui_move");
                  syncLocalParty();
                }
              }}
            />
          )}
        </For>
      </ul>
    </li>
  );
}

function NetLobbyBody(props: {
  lobby: NetLobbyState;
  addPenguin: () => void;
  addNote: () => string;
  canAdd: boolean;
  startNetRun: () => void;
}) {
  const groups = createMemo(() => groupRoster(props.lobby.devices, props.lobby.selfPeerId));
  const capacity = createMemo(() => partyCapacity(party.length, groups().remotePenguins));
  const hasOwnDevice = () => props.lobby.devices.some((d) => d.peerId === props.lobby.selfPeerId);
  const ownLabel = () => party[0]?.name.trim() || defaultMemberName(0);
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
  const selfReady = () => props.lobby.selfReady;
  const countdownSeconds = () => {
    const ms = props.lobby.countdownRemainingMs;
    return ms === null ? null : Math.max(0, Math.ceil(ms / 1000));
  };
  const startEnabled = () =>
    !gameInProgress() && canHostStart("peer", capacity().total, props.lobby.status);
  const totalLabel = () =>
    `${capacity().total === 1 ? "solo penguin" : `${capacity().total} penguins`}`;

  return (
    <div class="net-lobby-grid">
      <section class="pixel-panel party-panel" aria-labelledby="party-title">
        <header class="panel-head">
          <h2 id="party-title" class="panel-title">
            Party
          </h2>
          <span class="chip">
            {capacity().total} / {MAX_PARTY} penguins
          </span>
        </header>
        <ul class="party-list net-party-list">
          <For each={props.lobby.devices}>
            {(device) => (
              <Show
                when={device.peerId === props.lobby.selfPeerId}
                fallback={<RemoteDeviceGroup device={device} />}
              >
                <OwnDeviceGroup
                  isHost={device.isHost}
                  isReady={selfReady()}
                  displayName={ownLabel()}
                />
              </Show>
            )}
          </For>
          <Show when={!hasOwnDevice()}>
            <OwnDeviceGroup isHost={false} isReady={selfReady()} displayName={ownLabel()} />
          </Show>
        </ul>
        <div class="party-add-row">
          <button
            type="button"
            class="btn btn-add"
            data-testid="add-local-penguin"
            aria-describedby="add-penguin-note"
            disabled={!props.canAdd}
            onClick={props.addPenguin}
          >
            <span class="btn-plus" aria-hidden="true">
              ＋
            </span>
            Add penguin
          </button>
          <p class="party-add-note" id="add-penguin-note">
            {props.addNote()}
          </p>
        </div>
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
                  {props.lobby.readyCount} / {props.lobby.devices.length} ready · need{" "}
                  {props.lobby.requiredReady} to start
                </p>
                <Show when={countdownSeconds() !== null}>
                  <p class="start-countdown" data-testid="start-countdown" role="status">
                    Starting in {countdownSeconds()}…
                  </p>
                </Show>
                <p class="launch-note">
                  Press <strong>Start run</strong> to ready up · at least half the devices must be
                  ready · <kbd>Esc</kbd> / <kbd>P</kbd> pauses for you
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

        <ControlsPanel partyLength={party.length} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lobby screen
// ---------------------------------------------------------------------------

export default function Lobby() {
  const capacity = createMemo(() => {
    const lobby = netLobby();
    if (!lobby) return partyCapacity(party.length, 0);
    const groups = groupRoster(lobby.devices, lobby.selfPeerId);
    return partyCapacity(party.length, groups.remotePenguins);
  });

  const addPenguin = () => {
    if (!capacity().canAddLocal) {
      playUiSfx("ui_move");
      return;
    }
    if (addLocalPenguin()) {
      playUiSfx("ui_confirm");
      if (netLobby()) syncLocalParty();
    } else {
      playUiSfx("ui_move");
    }
  };

  const addNote = () => {
    if (!capacity().canAddLocal) {
      return netLobby()
        ? "Party full — six penguins is the room limit!"
        : "Party full — six is the limit!";
    }
    if (party.length === 1) {
      return "Adds P2 on this keyboard: Arrow keys move · Enter interacts. P3+ use gamepads.";
    }
    return "Next penguin joins on gamepad 3, 4… or press A on a free controller in the lobby.";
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
    const players: PartyMember[] = [];
    for (let i = 0; i < party.length; i++) {
      players.push({ name: commitPartyMemberName(i), colorIndex: i });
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

  // Optional: pressing South (A) on an unassigned gamepad adds a local penguin.
  onSettled(() => {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
      return;
    }
    const wasDown = new Map<number, boolean>();
    const timer = window.setInterval(() => {
      let pads: (Gamepad | null)[] = [];
      try {
        pads = navigator.getGamepads() ?? [];
      } catch {
        return;
      }
      for (const pad of pads) {
        if (!pad || pad.connected === false) continue;
        const pressed = Boolean(pad.buttons?.[0]?.pressed || (pad.buttons?.[0]?.value ?? 0) > 0.5);
        const before = wasDown.get(pad.index) ?? false;
        wasDown.set(pad.index, pressed);
        if (pressed && !before && pad.index >= party.length && capacity().canAddLocal) {
          if (addLocalPenguin()) {
            playUiSfx("ui_confirm");
            if (netLobby()) syncLocalParty();
          }
        }
      }
    }, 120);
    return () => window.clearInterval(timer);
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
          fallback={
            <LocalLobbyBody
              addPenguin={addPenguin}
              addNote={addNote}
              canAdd={capacity().canAddLocal}
              startLocalRun={startLocalRun}
            />
          }
        >
          {(lobby) => (
            <NetLobbyBody
              lobby={lobby()}
              addPenguin={addPenguin}
              addNote={addNote}
              canAdd={capacity().canAddLocal}
              startNetRun={startNetRun}
            />
          )}
        </Show>
      </div>
    </main>
  );
}
