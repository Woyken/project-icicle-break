import { Application, Container, Graphics, Sprite, Texture } from "pixi.js";
import { groundToScreen } from "./iso";

/**
 * M0 placeholder scene: a small, self-contained Blue-hour aurora diorama drawn with
 * PixiJS 8 and procedurally generated pixel textures. It proves the renderer pipeline
 * and sets the visual mood; real game sprites replace it from M1 on.
 */

export interface PlaceholderScene {
  destroy(): void;
}

const TILE_HALF_WIDTH = 32;
const TILE_HALF_HEIGHT = 16;

const COLORS = {
  snowA: 0xc7d6f5,
  snowB: 0xb1c5ee,
  snowC: 0xdbe7ff,
  snowD: 0x9fb5e6,
  ink: 0x060a1c,
  pineDark: 0x123c55,
  pineMid: 0x1a516b,
  pineLight: 0x236582,
  pineTrunk: 0x3b2a33,
  rock: 0x6f86bd,
  rockLight: 0x93a9d8,
  igloo: 0xdfe9ff,
  iglooShade: 0xa9bfec,
  iglooLine: 0x8ea6dc,
  door: 0x27356b,
  doorDark: 0x18224f,
  lantern: 0xffe08a,
  log: 0x4a2f2a,
  logLight: 0x6b453b,
  fire: 0xffb347,
  fireCore: 0xffe08a,
  snowflake: 0xeaf3ff,
} as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pixelTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.imageSmoothingEnabled = false;
  draw(ctx);
  const texture = Texture.from(canvas);
  texture.source.scaleMode = "nearest";
  return texture;
}

const PENGUIN_DARK = "#141a33";
const PENGUIN_WHITE = "#eef3ff";
const PENGUIN_ORANGE = "#ff9f43";
const PENGUIN_EYE = "#0d1330";

function penguinTexture(frame: number, blink: boolean): Texture {
  return pixelTexture(14, 16, (ctx) => {
    ctx.fillStyle = PENGUIN_DARK;
    ctx.fillRect(4, 1, 6, 1);
    ctx.fillRect(2, 2, 10, 3);
    ctx.fillRect(1, 5, 12, 7);
    ctx.fillRect(2, 12, 10, 2);
    ctx.fillRect(0, 6, 1, 5);
    ctx.fillRect(13, 6, 1, 5);

    ctx.fillStyle = PENGUIN_WHITE;
    ctx.fillRect(4, 7, 6, 6);
    ctx.fillRect(3, 8, 8, 4);
    ctx.fillRect(4, 3, 2, 3);
    ctx.fillRect(8, 3, 2, 3);

    if (!blink) {
      ctx.fillStyle = PENGUIN_EYE;
      ctx.fillRect(5, 4, 1, 1);
      ctx.fillRect(8, 4, 1, 1);
    }

    ctx.fillStyle = PENGUIN_ORANGE;
    ctx.fillRect(6, 5, 2, 2);
    ctx.fillRect(frame === 0 ? 4 : 3, 14, 2, 2);
    ctx.fillRect(frame === 0 ? 8 : 9, 14, 2, 2);
  });
}

const FLAME_COLORS: Record<string, string> = {
  o: "#ff7a2f",
  y: "#ffb347",
  w: "#ffe08a",
};

const FLAME_FRAMES: readonly (readonly string[])[] = [
  [
    "...oo...",
    "..ooo...",
    "..oyo...",
    ".ooyoo..",
    ".oywyo..",
    ".oywyo..",
    "ooywyyoo",
    "oyywwyyo",
    ".oyyyo..",
    "..ooo...",
  ],
  [
    "....o...",
    "...oo...",
    "..oyo...",
    "..oyoo..",
    ".ooyoo..",
    ".oywyo..",
    "ooywyyoo",
    "oyywwyyo",
    ".oyyyo..",
    "..ooo...",
  ],
];

function flameTexture(frame: number): Texture {
  const rows = FLAME_FRAMES[frame % FLAME_FRAMES.length] ?? [];
  return pixelTexture(8, 10, (ctx) => {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const key = row[x];
        const color = key ? FLAME_COLORS[key] : undefined;
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    });
  });
}

function makeGround(): Graphics {
  const ground = new Graphics();
  const shades = [COLORS.snowA, COLORS.snowB, COLORS.snowC, COLORS.snowD];
  for (let gx = -5; gx <= 5; gx++) {
    for (let gy = -5; gy <= 5; gy++) {
      if (Math.abs(gx) + Math.abs(gy) > 7) continue;
      const center = groundToScreen(gx, gy);
      const shade = shades[(gx * 3 + gy * 5 + 1000) % shades.length] ?? COLORS.snowA;
      ground
        .poly([
          center.x,
          center.y - TILE_HALF_HEIGHT - 1,
          center.x + TILE_HALF_WIDTH + 1,
          center.y,
          center.x,
          center.y + TILE_HALF_HEIGHT + 1,
          center.x - TILE_HALF_WIDTH - 1,
          center.y,
        ])
        .fill({ color: shade, alpha: 0.96 });
    }
  }
  return ground;
}

function makeIgloo(): Container {
  const igloo = new Container();
  const shadow = new Graphics().ellipse(0, 0, 44, 15).fill({ color: COLORS.ink, alpha: 0.35 });

  const shape = new Graphics();
  const dome: number[] = [];
  for (let i = 0; i <= 18; i++) {
    const angle = Math.PI + (Math.PI * i) / 18;
    dome.push(Math.cos(angle) * 38, Math.sin(angle) * 32);
  }
  shape.poly(dome).fill(COLORS.igloo);

  // Right-hand shade and a snow highlight on the upper left.
  const shade: number[] = [];
  for (let i = 0; i <= 9; i++) {
    const angle = -Math.PI / 2 + (Math.PI * i) / 18;
    shade.push(Math.cos(angle) * 38, Math.sin(angle) * 32);
  }
  shade.push(0, 0);
  shape.poly(shade).fill({ color: COLORS.iglooShade, alpha: 0.85 });
  shape.ellipse(-16, -20, 12, 6).fill({ color: 0xf3f8ff, alpha: 0.9 });

  // Igloo block seams.
  shape.moveTo(-34, -8).lineTo(34, -8).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.55 });
  shape.moveTo(-26, -19).lineTo(26, -19).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.5 });
  shape.moveTo(-12, -30).lineTo(12, -30).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.45 });
  shape.moveTo(-20, -19).lineTo(-20, -8).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.5 });
  shape.moveTo(10, -19).lineTo(10, -8).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.5 });
  shape.moveTo(-4, -8).lineTo(-4, 0).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.5 });
  shape.moveTo(18, -8).lineTo(18, 0).stroke({ width: 1, color: COLORS.iglooLine, alpha: 0.5 });

  // Warm doorway and a little lantern.
  shape.roundRect(-12, -21, 24, 21, 11).fill(COLORS.door);
  shape.roundRect(-8, -17, 16, 17, 8).fill(COLORS.doorDark);
  shape.rect(-3, -12, 6, 4).fill({ color: COLORS.fire, alpha: 0.95 });
  shape.circle(0, -30, 3).fill(COLORS.lantern);
  shape.circle(0, -30, 7).fill({ color: COLORS.lantern, alpha: 0.2 });

  igloo.addChild(shadow, shape);
  return igloo;
}

function makePine(): Container {
  const pine = new Container();
  const g = new Graphics();
  g.ellipse(0, 0, 26, 9).fill({ color: COLORS.ink, alpha: 0.3 });
  g.rect(-3, -14, 6, 14).fill(COLORS.pineTrunk);
  g.poly([-27, -8, 0, -42, 27, -8]).fill(COLORS.pineDark);
  g.poly([-22, -28, 0, -60, 22, -28]).fill(COLORS.pineMid);
  g.poly([-16, -48, 0, -74, 16, -48]).fill(COLORS.pineLight);
  g.poly([0, -42, 10, -29, -10, -29]).fill({ color: COLORS.snowA, alpha: 0.95 });
  g.poly([0, -60, 8, -48, -8, -48]).fill({ color: COLORS.snowC, alpha: 0.95 });
  g.poly([0, -74, 6, -62, -6, -62]).fill({ color: COLORS.snowA, alpha: 0.95 });
  pine.addChild(g);
  return pine;
}

function makeRock(): Container {
  const rock = new Container();
  const g = new Graphics();
  g.ellipse(0, 0, 18, 6).fill({ color: COLORS.ink, alpha: 0.28 });
  g.poly([-16, 0, -12, -14, 0, -21, 12, -16, 17, -4, 13, 0]).fill(COLORS.rock);
  g.poly([-12, -14, 0, -21, 6, -18, -3, -9]).fill(COLORS.rockLight);
  g.poly([-10, -15, 0, -22, 7, -18, 0, -14]).fill({ color: COLORS.snowC, alpha: 0.95 });
  rock.addChild(g);
  return rock;
}

function makeCampfire(flames: Texture[]): {
  view: Container;
  tick: (time: number) => void;
} {
  const view = new Container();
  const glowWide = new Graphics().circle(0, -12, 74).fill({ color: COLORS.fire, alpha: 0.13 });
  const glowNear = new Graphics().circle(0, -12, 38).fill({ color: COLORS.fire, alpha: 0.2 });
  const shadow = new Graphics().ellipse(0, 0, 20, 6).fill({ color: COLORS.ink, alpha: 0.3 });

  const logs = new Graphics();
  logs.roundRect(-14, -5, 28, 6, 3).fill(COLORS.log).rotation = 0.32;
  logs.position.y = -2;
  const logsB = new Graphics().roundRect(-13, -4, 26, 5, 2).fill(COLORS.logLight);
  logsB.rotation = -0.34;
  logsB.position.y = -4;

  const flame = new Sprite(flames[0]);
  flame.anchor.set(0.5, 1);
  flame.scale.set(3.2);
  flame.position.set(0, 0);

  view.addChild(glowWide, glowNear, shadow, logs, logsB, flame);

  return {
    view,
    tick: (time) => {
      const frame = Math.floor(time / 0.14) % flames.length;
      const texture = flames[frame];
      if (texture) flame.texture = texture;
      const pulse = 1 + Math.sin(time * 9) * 0.07 + Math.sin(time * 13.7) * 0.04;
      flame.scale.set(3.2, 3.2 * pulse);
      glowNear.alpha = 0.85 + Math.sin(time * 11) * 0.12;
    },
  };
}

interface Snowflake {
  view: Graphics;
  x: number;
  y: number;
  speed: number;
  drift: number;
  phase: number;
  size: number;
}

export function createPlaceholderScene(host: HTMLElement): PlaceholderScene {
  let disposed = false;
  let app: Application | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let cleanupScene: (() => void) | null = null;

  const boot = async () => {
    const instance = new Application();
    await instance.init({
      resizeTo: host,
      backgroundAlpha: 0,
      antialias: false,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: "webgl",
    });
    if (disposed) {
      instance.destroy(true, { children: true });
      return;
    }
    app = instance;
    host.appendChild(instance.canvas);
    host.dataset.scene = "ready";

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const random = mulberry32(0x1c1c1e);

    const root = new Container();
    const props = new Container();
    props.sortableChildren = true;

    const ground = makeGround();
    root.addChild(ground, props);
    instance.stage.addChild(root);

    const addProp = (view: Container, groundX: number, groundY: number) => {
      const position = groundToScreen(groundX, groundY);
      view.position.set(position.x, position.y);
      view.zIndex = groundX + groundY;
      props.addChild(view);
      return view;
    };

    addProp(makeIgloo(), -3.2, -1.6);
    addProp(makePine(), -1.2, 3.0);
    addProp(makePine(), 4.6, -3.6);
    addProp(makeRock(), 2.6, -3.4);
    addProp(makeRock(), -4.2, 2.2);

    const flames = [flameTexture(0), flameTexture(1)];
    const fire = makeCampfire(flames);
    addProp(fire.view, 2.4, 0.4);

    const penguinTextures = {
      walkA: penguinTexture(0, false),
      walkB: penguinTexture(1, false),
      blinkA: penguinTexture(0, true),
      blinkB: penguinTexture(1, true),
    };
    const penguin = new Container();
    const penguinShadow = new Graphics()
      .ellipse(0, 2, 18, 6)
      .fill({ color: COLORS.ink, alpha: 0.32 });
    const penguinSprite = new Sprite(penguinTextures.walkA);
    penguinSprite.anchor.set(0.5, 1);
    penguinSprite.scale.set(3);
    penguin.addChild(penguinShadow, penguinSprite);
    addProp(penguin, -0.4, 0.8);
    const penguinBaseY = penguin.y;

    // Snowfall in screen space so flakes cover the whole pane, not only the diorama.
    const snowLayer = new Container();
    instance.stage.addChild(snowLayer);
    const flakes: Snowflake[] = [];
    for (let i = 0; i < 64; i++) {
      const size = random() < 0.35 ? 3 : 2;
      const view = new Graphics()
        .rect(0, 0, size, size)
        .fill({ color: COLORS.snowflake, alpha: 0.55 + random() * 0.4 });
      const flake: Snowflake = {
        view,
        x: random(),
        y: random(),
        speed: 22 + random() * 46,
        drift: 8 + random() * 22,
        phase: random() * Math.PI * 2,
        size,
      };
      flakes.push(flake);
      snowLayer.addChild(view);
    }

    const layout = () => {
      if (!app) return;
      const width = app.screen.width;
      const height = app.screen.height;
      if (width <= 0 || height <= 0) return;
      const scale = Math.max(0.5, Math.min(width / 620, height / 340));
      root.scale.set(scale);
      root.position.set(width / 2, height * 0.62);
      for (const flake of flakes) {
        flake.view.position.set(flake.x * width, flake.y * height);
      }
    };
    layout();

    resizeObserver = new ResizeObserver(layout);
    resizeObserver.observe(host);

    let elapsed = 0;
    const renderFrame = (time: number, dt: number) => {
      const width = app?.screen.width ?? 0;
      const height = app?.screen.height ?? 0;
      fire.tick(time);

      const walkingFrame = Math.floor(time / 0.38) % 2;
      const blinkCycle = time % 3.4;
      const blink = blinkCycle > 3.16;
      penguinSprite.texture = blink
        ? walkingFrame === 0
          ? penguinTextures.blinkA
          : penguinTextures.blinkB
        : walkingFrame === 0
          ? penguinTextures.walkA
          : penguinTextures.walkB;
      penguinSprite.y = Math.sin(time * 2.1) * 1.2;
      penguinSprite.rotation = Math.sin(time * 3.4) * 0.025;
      penguin.y = penguinBaseY;

      if (reducedMotion || width <= 0 || height <= 0 || dt <= 0) return;
      for (const flake of flakes) {
        flake.x -= ((flake.drift + Math.sin(time * 1.3 + flake.phase) * 10) * dt) / width;
        flake.y += (flake.speed * dt) / height;
        if (flake.y > 1.02) {
          flake.y = -0.02;
          flake.x = random();
        }
        if (flake.x < -0.02) flake.x = 1.02;
        flake.view.position.set(flake.x * width, flake.y * height);
      }
    };

    if (reducedMotion) {
      renderFrame(0, 0);
    } else {
      const tickerCallback = () => {
        const dt = Math.min(instance.ticker.deltaMS / 1000, 0.05);
        elapsed += dt;
        renderFrame(elapsed, dt);
      };
      instance.ticker.add(tickerCallback);
      cleanupScene = () => instance.ticker.remove(tickerCallback);
    }
  };

  void boot().catch(() => {
    if (host.isConnected) host.dataset.scene = "unavailable";
  });

  return {
    destroy() {
      disposed = true;
      resizeObserver?.disconnect();
      resizeObserver = null;
      cleanupScene?.();
      cleanupScene = null;
      if (app) {
        app.destroy(true, { children: true });
        app = null;
      }
      delete host.dataset.scene;
    },
  };
}
