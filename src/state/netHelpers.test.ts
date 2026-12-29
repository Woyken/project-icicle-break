import { describe, expect, it, vi } from "vite-plus/test";
import {
  canHostStart,
  connectionBannerText,
  createFailedModal,
  generateQrDataUrl,
  groupRoster,
  hasJoinCodeInSearch,
  hostLeftModal,
  initialJoinCodeFromSearch,
  joinCodeError,
  MAX_ROOM_PENGUINS,
  modalOkEffect,
  netStatusLine,
  normalizeJoinCode,
  partyCapacity,
  QR_RENDER_OPTIONS,
  rejectModal,
  roomShareLink,
  waitingHintForGuest,
  type RosterDeviceLike,
} from "./netHelpers";

describe("join codes", () => {
  it("normalises valid codes by trimming and lowercasing", () => {
    expect(normalizeJoinCode("  AB12-CD34  ")).toBe("ab12-cd34");
    expect(normalizeJoinCode("waddle42")).toBe("waddle42");
    expect(normalizeJoinCode("a-b-c")).toBe("a-b-c");
    expect(normalizeJoinCode("a".repeat(32))).toBe("a".repeat(32));
  });

  it("rejects empty, too short, too long or unsafe codes", () => {
    expect(normalizeJoinCode("")).toBeNull();
    expect(normalizeJoinCode("   ")).toBeNull();
    expect(normalizeJoinCode("abc")).toBeNull(); // 3 chars < 4
    expect(normalizeJoinCode("a".repeat(33))).toBeNull();
    expect(normalizeJoinCode("room code")).toBeNull(); // space
    expect(normalizeJoinCode("room_code")).toBeNull(); // underscore
    expect(normalizeJoinCode("room/code")).toBeNull();
  });

  it("gives distinct, non-empty hints for empty vs malformed codes", () => {
    expect(joinCodeError("abcd")).toBeNull();
    expect(joinCodeError("  ABCD-1234 ")).toBeNull();
    const empty = joinCodeError("   ");
    const bad = joinCodeError("no way!");
    expect(empty).toContain("Enter a room code");
    expect(bad).toContain("4–32");
    expect(empty).not.toBe(bad);
  });

  it("reads the ?room= prefill and highlight flag from the search string", () => {
    expect(initialJoinCodeFromSearch("?room=AB12-CD34")).toBe("AB12-CD34");
    expect(initialJoinCodeFromSearch("?foo=1&room=%20ab12%20")).toBe("ab12");
    expect(initialJoinCodeFromSearch("?foo=1")).toBe("");
    expect(initialJoinCodeFromSearch("")).toBe("");
    expect(initialJoinCodeFromSearch("?room=" + "x".repeat(50))).toHaveLength(32);
    expect(hasJoinCodeInSearch("?room=ab12")).toBe(true);
    expect(hasJoinCodeInSearch("?room=")).toBe(true);
    expect(hasJoinCodeInSearch("?foo=1")).toBe(false);
    expect(hasJoinCodeInSearch("")).toBe(false);
  });
});

describe("share link + QR", () => {
  it("builds origin + pathname + ?room= so PR-preview subpaths keep working", () => {
    expect(
      roomShareLink("ab12-cd34", {
        origin: "https://woyken.github.io",
        pathname: "/project-icicle-break/",
      }),
    ).toBe("https://woyken.github.io/project-icicle-break/?room=ab12-cd34");
    expect(
      roomShareLink("ab12-cd34", {
        origin: "https://woyken.github.io",
        pathname: "/project-icicle-break/pr-preview/pr-12/",
      }),
    ).toBe("https://woyken.github.io/project-icicle-break/pr-preview/pr-12/?room=ab12-cd34");
    expect(roomShareLink("ab12", { origin: "http://127.0.0.1:4173", pathname: "/" })).toBe(
      "http://127.0.0.1:4173/?room=ab12",
    );
    // No query/hash of its own, never a double slash.
    expect(roomShareLink("ab12", { origin: "https://x.test", pathname: "" })).toBe(
      "https://x.test/?room=ab12",
    );
  });

  it("renders the QR data URL with the Blue-hour palette options", async () => {
    expect(QR_RENDER_OPTIONS).toMatchObject({
      margin: 1,
      width: 220,
      color: { dark: "#0d1330", light: "#eaf3ff" },
    });
    const render = vi.fn(async (text: string, options: unknown) => {
      void text;
      void options;
      return "data:image/png;base64,AAAA";
    });
    const url = await generateQrDataUrl("https://x.test/?room=ab12", render);
    expect(url).toBe("data:image/png;base64,AAAA");
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith("https://x.test/?room=ab12", QR_RENDER_OPTIONS);
  });

  it("returns null instead of throwing when QR generation fails or the link is empty", async () => {
    expect(await generateQrDataUrl("", async () => "data:image/png;base64,AAAA")).toBeNull();
    expect(await generateQrDataUrl("https://x.test", async () => "not-a-data-url")).toBeNull();
    const failing = vi.fn(async () => {
      throw new Error("canvas unavailable");
    });
    expect(await generateQrDataUrl("https://x.test", failing)).toBeNull();
  });
});

function device(
  peerId: string,
  isHost: boolean,
  penguins: Array<[string, number]>,
): RosterDeviceLike {
  return {
    peerId,
    label: `${peerId}-device`,
    isHost,
    connected: true,
    penguins: penguins.map(([name, colorIndex], i) => ({ name, colorIndex, penguinId: i + 1 })),
  };
}

describe("roster grouping", () => {
  const roster: RosterDeviceLike[] = [
    device("host-1", true, [
      ["Pip", 0],
      ["Pebble", 1],
    ]),
    device("guest-a", false, [["Nori", 0]]),
    device("guest-b", false, [
      ["Frosty", 0],
      ["Waddle", 1],
      ["Mochi", 2],
    ]),
  ];

  it("splits out the host's own device and counts everybody", () => {
    const groups = groupRoster(roster, "host-1");
    expect(groups.own?.peerId).toBe("host-1");
    expect(groups.remotes.map((d) => d.peerId)).toEqual(["guest-a", "guest-b"]);
    expect(groups.ownRosterPenguins).toBe(2);
    expect(groups.remotePenguins).toBe(4);
    expect(groups.totalPenguins).toBe(6);
  });

  it("splits out a guest's own device and keeps the host as a remote entry", () => {
    const groups = groupRoster(roster, "guest-a");
    expect(groups.own?.peerId).toBe("guest-a");
    expect(groups.remotes.map((d) => d.peerId)).toEqual(["host-1", "guest-b"]);
    expect(groups.remotePenguins).toBe(5);
    expect(groups.totalPenguins).toBe(6);
    expect(groups.remotes[0]?.isHost).toBe(true);
  });

  it("treats everyone as remote when the self peer is not listed yet", () => {
    const groups = groupRoster(roster, null);
    expect(groups.own).toBeNull();
    expect(groups.remotes).toHaveLength(3);
    expect(groups.remotePenguins).toBe(6);
    expect(groupRoster(roster, "unknown").own).toBeNull();
    expect(groupRoster([], "host-1")).toEqual({
      own: null,
      remotes: [],
      ownRosterPenguins: 0,
      remotePenguins: 0,
      totalPenguins: 0,
    });
  });
});

describe("party capacity (total cap incl. remote penguins)", () => {
  it("allows local penguins while local + remote < 6", () => {
    expect(partyCapacity(1, 0)).toEqual({ total: 1, remaining: 5, canAddLocal: true });
    expect(partyCapacity(2, 3)).toEqual({ total: 5, remaining: 1, canAddLocal: true });
    expect(partyCapacity(1, 4)).toEqual({ total: 5, remaining: 1, canAddLocal: true });
  });

  it("blocks adding once the room holds 6 penguins, even when remote penguins fill the room", () => {
    expect(partyCapacity(2, 4)).toEqual({ total: 6, remaining: 0, canAddLocal: false });
    expect(partyCapacity(1, 5)).toEqual({ total: 6, remaining: 0, canAddLocal: false });
    expect(partyCapacity(6, 0)).toEqual({ total: 6, remaining: 0, canAddLocal: false });
    // Defensive: over-cap totals never go negative or re-enable adding.
    expect(partyCapacity(4, 5)).toEqual({ total: 9, remaining: 0, canAddLocal: false });
    expect(partyCapacity(-2, 1)).toEqual({ total: 1, remaining: 5, canAddLocal: true });
    expect(partyCapacity(Number.NaN, 2)).toEqual({ total: 2, remaining: 4, canAddLocal: true });
    expect(MAX_ROOM_PENGUINS).toBe(6);
  });
});

describe("lobby status copy", () => {
  it("describes host states: connecting, waiting for guests, connected, error", () => {
    expect(
      netStatusLine({ role: "host", status: "connecting", deviceCount: 1, penguinCount: 1 }),
    ).toBe("Connecting… opening the room");
    expect(
      netStatusLine({ role: "host", status: "hosting", deviceCount: 1, penguinCount: 1 }),
    ).toBe("Hosting · 1 device · waiting for guests");
    expect(
      netStatusLine({ role: "host", status: "connected", deviceCount: 2, penguinCount: 3 }),
    ).toBe("Hosting · 2 devices · 3 penguins · connected");
    expect(
      netStatusLine({
        role: "host",
        status: "error",
        deviceCount: 1,
        penguinCount: 1,
        error: "relay unreachable",
      }),
    ).toBe("Hosting · connection error: relay unreachable");
    expect(netStatusLine({ role: "host", status: "error", deviceCount: 1, penguinCount: 1 })).toBe(
      "Hosting · connection error",
    );
  });

  it("describes guest states: connecting/waiting for host, connected, error", () => {
    expect(
      netStatusLine({ role: "guest", status: "connecting", deviceCount: 1, penguinCount: 1 }),
    ).toBe("Connecting… waiting for host");
    expect(
      netStatusLine({ role: "guest", status: "connected", deviceCount: 2, penguinCount: 3 }),
    ).toBe("Connected · 2 devices · 3 penguins");
    expect(
      netStatusLine({ role: "guest", status: "connected", deviceCount: 2, penguinCount: 1 }),
    ).toBe("Connected · 2 devices · 1 penguin");
    expect(
      netStatusLine({
        role: "guest",
        status: "error",
        deviceCount: 1,
        penguinCount: 1,
        error: "host gone",
      }),
    ).toBe("Connection error: host gone");
  });

  it("waiting hint + start gating", () => {
    expect(waitingHintForGuest("connecting")).toContain("Connecting");
    expect(waitingHintForGuest("connected")).toContain("Waiting for the room");
    expect(waitingHintForGuest()).toContain("Waiting for the room");

    expect(canHostStart("peer", 1, "connected")).toBe(true);
    expect(canHostStart("peer", 6, "connected")).toBe(true);
    expect(canHostStart("peer", 0, "connected")).toBe(false);
    expect(canHostStart("host", 1, "hosting")).toBe(true);
    expect(canHostStart("host", 6, "connected")).toBe(true);
    expect(canHostStart("host", 0, "hosting")).toBe(false);
    expect(canHostStart("host", 7, "hosting")).toBe(false);
    expect(canHostStart("host", 2, "connecting")).toBe(false);
    expect(canHostStart("host", 2, "error")).toBe(false);
    expect(canHostStart("host", Number.NaN, "hosting")).toBe(false);
    expect(canHostStart("guest", 2, "connected")).toBe(false);
  });
});

describe("system modals + connection banner", () => {
  it("maps every welcome rejection to a blocking modal that returns to landing", () => {
    const full = rejectModal("room-full");
    expect(full).toMatchObject({ kind: "room-full", title: "Room is full" });
    expect(full.message).toBe("Room is full (6 penguins)");
    expect(full.leavesToLanding).toBe(true);

    const progress = rejectModal("in-progress");
    expect(progress.kind).toBe("in-progress");
    expect(progress.title).toBe("Run in progress");
    expect(progress.leavesToLanding).toBe(true);

    for (const reason of ["bad-hello", "timeout", "error"] as const) {
      const modal = rejectModal(reason);
      expect(modal.kind).toBe("join-failed");
      expect(modal.title).toBe("Could not join room");
      expect(modal.message.length).toBeGreaterThan(10);
      expect(modal.leavesToLanding).toBe(true);
    }
    expect(rejectModal("timeout").message).toContain("Couldn't reach anyone in that room");
    expect(rejectModal("error").message).toBe("Could not join room. Check the code and try again.");
    expect(rejectModal("error", "signalling unreachable").message).toBe(
      "Could not join room — signalling unreachable",
    );
    expect(rejectModal("error", "  ").message).toBe(
      "Could not join room. Check the code and try again.",
    );
  });

  it("has host-left and create-failed modals and a modal OK effect", () => {
    const left = hostLeftModal();
    expect(left.kind).toBe("host-left");
    expect(left.title).toBe("Host left the game");
    expect(left.leavesToLanding).toBe(true);

    const failed = createFailedModal();
    expect(failed.kind).toBe("create-failed");
    expect(failed.title).toBe("Could not create room");
    expect(createFailedModal("no relays").message).toBe("Could not create room — no relays");

    expect(modalOkEffect(left)).toBe("to-landing");
    expect(modalOkEffect(fullModalLike())).toBe("to-landing");
    expect(modalOkEffect(null)).toBe("dismiss");
    expect(modalOkEffect({ ...failed, leavesToLanding: false })).toBe("dismiss");
  });

  it("gives non-blocking connection banner copy for reconnecting/lost", () => {
    expect(connectionBannerText("reconnecting")).toContain("reconnecting");
    expect(connectionBannerText("lost")).toContain("Connection lost");
    expect(connectionBannerText(null)).toBeNull();
  });
});

function fullModalLike() {
  return rejectModal("in-progress");
}
