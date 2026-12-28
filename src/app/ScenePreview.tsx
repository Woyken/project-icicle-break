import { onSettled } from "solid-js";
import { createPlaceholderScene, type PlaceholderScene } from "../render/placeholderScene";

/** Mounts the PixiJS placeholder diorama inside the landing page. */
export default function ScenePreview() {
  let scene: PlaceholderScene | undefined;

  onSettled(() => () => scene?.destroy());

  return (
    <div
      class="scene"
      aria-hidden="true"
      ref={(element) => {
        scene = createPlaceholderScene(element);
      }}
    />
  );
}
