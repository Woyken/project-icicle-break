import { For, Show, createMemo, createSignal, onSettled } from "solid-js";
import {
  commitPartyMemberName,
  controlOwner,
  defaultMemberName,
  gamepadControls,
  isControlTaken,
  joinWithControl,
  MAX_PARTY,
  party,
  preferredLocalControl,
  removeLocalPenguin,
  renamePartyMember,
  setScreen,
  type PartyMember,
} from "../state/appState";
import {
  controlLabel,
  GAMEPAD_SEAT_COUNT,
  KEYBOARD_CONTROLS,
  padControl,
  parsePadControl,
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
import { ControlBadge, ControlGlyph } from "./ControlVisual";
import RoomSharePanel from "./RoomSharePanel";
import Sprite from "./Sprite";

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
      class="party-card"
      data-testid="player-card"
      data-control={props.member.control}
      style={{ "--accent": colorHex(props.member.colorIndex) }}
    >
      <div class="party-portrait" aria-hidden="true">
        <span class="party-portrait-glow" />
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
        <span class="party-tag">{playerTag(props.index)}</span>
        <Show when={props.ready}>
          <span class="party-ready" data-testid="ready-badge" title="Ready">
            ✓
          </span>
        </Show>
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
        <ControlBadge
          control={props.member.control}
          class="party-controls"
          testId={`party-control-${props.index}`}
        />
      </div>
      <Show when={props.canRemove !== false}>
        <button
          type="button"
          class="btn btn-icon btn-remove"
          data-testid={`remove-penguin-${props.index}`}
          aria-label={`Remove ${displayName()} from the party`}
          title="Remove penguin (frees its control)"
          onClick={handleRemove}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </Show>
    </li>
  );
}

interface JoinUi {
  canAdd: boolean;
  connectedPads: ReadonlySet<number>;
  onJoin: (control: ControlId) => void;
}

function ControlRow(props: {
  testId: string;
  who: string;
  glyph: ControlId;
  copy: string;
  target: () => ControlId | null;
  unavailableNote?: string;
  ui: JoinUi;
}) {
  const control = () => props.target();
  const owner = () => {
    const current = control();
    return current ? controlOwner(current) : null;
  };
  const disabled = () => !props.ui.canAdd || !control() || owner() !== null;
  const status = () => {
    const held = owner();
    if (held) return `P${held.index + 1} · ${held.name}`;
    if (!props.ui.canAdd) return "Party full";
    if (!control()) return props.unavailableNote ?? "Taken";
    return "＋ Join";
  };
  const label = () => {
    const current = control();
    return current ? controlLabel(current) : props.who;
  };
  return (
    <li data-testid={props.testId}>
      <button
        type="button"
        class={["control-btn", { taken: owner() !== null }]}
        data-control={control() ?? props.glyph}
        disabled={disabled()}
        aria-label={
          owner()
            ? `${label()} — taken by P${owner()!.index + 1} ${owner()!.name}`
            : `Join with ${label()}`
        }
        onClick={() => {
          const current = control();
          if (current) props.ui.onJoin(current);
        }}
      >
        <span class="control-who">{props.who}</span>
        <span class="controls-glyph">
          <ControlGlyph control={props.glyph} />
        </span>
        <span class="controls-copy">{props.copy}</span>
        <span class="controls-status">{status()}</span>
      </button>
    </li>
  );
}

function ControlsPanel(props: { ui: JoinUi }) {
  const nextFreePad = () => gamepadControls().find((control) => !isControlTaken(control)) ?? null;
  return (
    <section class="pixel-panel controls-panel" aria-labelledby="controls-title">
      <header class="controls-head">
        <h2 id="controls-title" class="panel-title">
          Controls
        </h2>
        <span class="controls-tag">click any control to join in</span>
      </header>
      <ul class="controls-list">
        <ControlRow
          testId="control-row-wasd"
          who="WASD"
          glyph="wasd"
          copy="Move · E / Space interact"
          target={() => "wasd"}
          ui={props.ui}
        />
        <ControlRow
          testId="control-row-arrows"
          who="Arrows"
          glyph="arrows"
          copy="Move · Enter interacts"
          target={() => "arrows"}
          ui={props.ui}
        />
        <ControlRow
          testId="control-row-pad"
          who="Pad"
          glyph="pad0"
          copy="Gamepads 1–4 · stick / D-pad · A interacts"
          target={nextFreePad}
          unavailableNote="All pads taken"
          ui={props.ui}
        />
        <ControlRow
          testId="control-row-touch"
          who="Touch"
          glyph="touch"
          copy="Left stick + USE (landscape)"
          target={() => (touchMode() ? "touch" : null)}
          unavailableNote="Touch devices"
          ui={props.ui}
        />
      </ul>
      <p class="controls-note">
        Any control can be P1 — join order only decides your tag. Click a row or press its keys
        (W/A/S/D/E or arrows) to join. Solo penguins also accept both keyboard clusters and touch.
      </p>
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
// Click-to-join control seats
// ---------------------------------------------------------------------------

function JoinPanel(props: { ui: JoinUi; note: string }) {
  const slots = createMemo<ControlId[]>(() => {
    const base: ControlId[] = [...KEYBOARD_CONTROLS, ...gamepadControls()];
    // Touch-first devices lead with the touch seat so it is visible without scrolling.
    return touchMode() ? ["touch", ...base] : base;
  });
  const preferred = createMemo(() => preferredLocalControl());
  const statusFor = (control: ControlId): string => {
    const owner = controlOwner(control);
    if (owner) return `P${owner.index + 1} · ${owner.name}`;
    const pad = parsePadControl(control);
    if (pad !== null && !props.ui.connectedPads.has(pad)) return "Press A or click";
    return "＋ Join";
  };
  return (
    <div class="join-panel" data-testid="join-panel">
      <div class="join-head">
        <h3 class="join-title">Join in</h3>
        <p class="join-sub">Pick a free control — the penguin joins instantly.</p>
      </div>
      <ul class="join-grid">
        <For each={slots()}>
          {(control) => {
            const owner = () => controlOwner(control);
            const pad = () => parsePadControl(control);
            const taken = () => owner() !== null;
            const connected = () => pad() === null || props.ui.connectedPads.has(pad()!);
            return (
              <li>
                <button
                  type="button"
                  class={[
                    "join-slot",
                    {
                      taken: taken(),
                      "is-default": !taken() && control === preferred(),
                      offline: !taken() && !connected(),
                    },
                  ]}
                  data-testid={`join-control-${control}`}
                  data-control={control}
                  disabled={taken() || !props.ui.canAdd}
                  aria-label={
                    owner()
                      ? `${controlLabel(control)} — taken by P${owner()!.index + 1} ${owner()!.name}`
                      : `Join with ${controlLabel(control)}`
                  }
                  onClick={() => props.ui.onJoin(control)}
                >
                  <span class="join-glyph">
                    <ControlGlyph control={control} />
                  </span>
                  <span class="join-copy">
                    <span class="join-name">{controlLabel(control)}</span>
                    <span class="join-status">{statusFor(control)}</span>
                  </span>
                  <Show when={pad() !== null}>
                    <span
                      class={["join-pad-dot", { on: props.ui.connectedPads.has(pad()!) }]}
                      aria-hidden="true"
                      title={props.ui.connectedPads.has(pad()!) ? "Connected" : "Not detected yet"}
                    />
                  </Show>
                </button>
              </li>
            );
          }}
        </For>
      </ul>
      <p class="party-add-note" id="add-penguin-note">
        {props.note}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Local lobby body (single-device flow)
// ---------------------------------------------------------------------------

function LocalLobbyBody(props: {
  joinUi: JoinUi;
  addNote: () => string;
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
        <Show
          when={party.length > 0}
          fallback={
            <div class="party-empty" data-testid="party-empty">
              <span class="party-empty-icon" aria-hidden="true">
                🐧
              </span>
              <span class="party-empty-copy">
                <strong>No penguins yet</strong>
                <span>
                  Pick any control below to join in — WASD, Arrows, a gamepad or touch can be P1.
                </span>
              </span>
            </div>
          }
        >
          <ul class="party-list">
            <For each={party}>
              {(member, index) => <PartyCard member={member} index={index()} />}
            </For>
          </ul>
        </Show>
        <JoinPanel ui={props.joinUi} note={props.addNote()} />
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
            <Show when={party.length > 0} fallback="Join with any control to start a run.">
              <kbd>Esc</kbd> or <kbd>P</kbd> pauses mid-run · runs take about 8–12 minutes
            </Show>
          </p>
        </section>

        <ControlsPanel ui={props.joinUi} />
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
      class="party-card remote player-card"
      data-testid="player-card"
      data-remote="true"
      style={{ "--accent": colorHex(props.penguin.colorIndex) }}
    >
      <div class="party-portrait" aria-hidden="true">
        <span class="party-portrait-glow" />
        <Sprite path="sprites/penguin/penguin_idle_0.png" fallback="🐧" class="party-penguin" />
        <span class="party-tag">{`P${props.index + 1}`}</span>
        <Show when={props.ready}>
          <span class="party-ready" data-testid="ready-badge" title="Ready">
            ✓
          </span>
        </Show>
      </div>
      <div class="party-info">
        <span class="field-label party-label">Player {props.index + 1}</span>
        <span class="party-name-static" data-testid="remote-penguin-name">
          {props.penguin.name || `Penguin ${props.index + 1}`}
        </span>
        <p class="party-controls">Remote player</p>
      </div>
    </li>
  );
}

function NetLobbyBody(props: {
  lobby: NetLobbyState;
  joinUi: JoinUi;
  addNote: () => string;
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
        <ul class="party-list net-party-list">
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
        </ul>
        <JoinPanel ui={props.joinUi} note={props.addNote()} />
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

        <ControlsPanel ui={props.joinUi} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lobby screen
// ---------------------------------------------------------------------------

export default function Lobby() {
  const [connectedPads, setConnectedPads] = createSignal<ReadonlySet<number>>(new Set<number>());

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

  const addNote = () => {
    if (!capacity().canAddLocal) {
      return netLobby()
        ? "Party full — six penguins is the room limit!"
        : "Party full — six is the limit!";
    }
    if (party.length === 0) {
      return "Click any control to join — WASD, Arrows, a gamepad or touch can be P1.";
    }
    return "Click a free control to add the next penguin · press A on a free gamepad to join too.";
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

  // Gamepad join: pressing South (A) on a free controller claims its pad seat.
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
    const syncConnected = () => {
      const pads = readPads();
      const next = new Set<number>();
      for (const pad of pads) {
        if (!pad || pad.connected === false) continue;
        if (pad.index >= 0 && pad.index < GAMEPAD_SEAT_COUNT) next.add(pad.index);
      }
      const prev = connectedPads();
      if (next.size !== prev.size || [...next].some((index) => !prev.has(index))) {
        setConnectedPads(next);
      }
    };
    syncConnected();
    const timer = window.setInterval(() => {
      syncConnected();
      const pads = readPads();
      for (const pad of pads) {
        if (!pad || pad.connected === false) continue;
        const pressed = Boolean(pad.buttons?.[0]?.pressed || (pad.buttons?.[0]?.value ?? 0) > 0.5);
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
    connectedPads: connectedPads(),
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
          fallback={
            <LocalLobbyBody joinUi={joinUi()} addNote={addNote} startLocalRun={startLocalRun} />
          }
        >
          {(lobby) => (
            <NetLobbyBody
              lobby={lobby()}
              joinUi={joinUi()}
              addNote={addNote}
              onRemoveLocal={removeSeat}
              startNetRun={startNetRun}
            />
          )}
        </Show>
      </div>
    </main>
  );
}
