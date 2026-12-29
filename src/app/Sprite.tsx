import { createSignal, Show } from "solid-js";
import type { JSX } from "@solidjs/web";

/** Resolves a manifest sprite path (e.g. "sprites/penguin/penguin_idle_0.png") against BASE_URL. */
export function spriteUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

export function penguinPath(frame = "idle_0"): string {
  return `sprites/penguin/penguin_${frame}.png`;
}

export function itemIconPath(itemId: string): string {
  return `sprites/items/item_${itemId}.png`;
}

export interface SpriteProps {
  /** Path relative to BASE_URL, e.g. "sprites/penguin/penguin_idle_0.png". */
  path: string;
  /** Emoji / glyph shown when the PNG is missing (art not generated yet, offline). */
  fallback?: string;
  class?: string;
  alt?: string;
  width?: number;
  height?: number;
  style?: JSX.CSSProperties;
}

/**
 * Pixel-art `<img>` with a graceful CSS/emoji fallback if the sprite file
 * cannot be loaded. All art is nearest-neighbour (`image-rendering: pixelated`).
 */
export default function Sprite(props: SpriteProps) {
  const [failed, setFailed] = createSignal(false);
  return (
    <Show
      when={!failed()}
      fallback={
        <span class={["sprite-fallback", props.class]} style={props.style} aria-hidden="true">
          {props.fallback ?? "🐧"}
        </span>
      }
    >
      <img
        class={["sprite-img", props.class]}
        style={props.style}
        src={spriteUrl(props.path)}
        alt={props.alt ?? ""}
        width={props.width}
        height={props.height}
        draggable={false}
        decoding="async"
        onError={() => setFailed(true)}
      />
    </Show>
  );
}
