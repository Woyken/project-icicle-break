import { expect, test } from "@playwright/test";

test.describe("landing page (M0 scaffold)", () => {
  test("shows the title, roadmap and a ready Pixi scene without page errors", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("./");

    await expect(page).toHaveTitle("Project Icicle Break");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Project Icicle Break");
    await expect(page.getByText("M0 · scaffold is live.")).toBeVisible();

    const scene = page.locator(".scene");
    await expect(scene).toHaveAttribute("data-scene", "ready");
    const canvas = scene.locator("canvas");
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(240);
    expect(box?.height ?? 0).toBeGreaterThan(150);

    const milestones = page.locator(".milestone");
    await expect(milestones).toHaveCount(6);
    await expect(milestones.first()).toContainText("M0");

    expect(pageErrors).toEqual([]);
  });

  test("fits the viewport without horizontal scrolling", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator(".scene canvas")).toBeVisible();

    const overflows = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflows).toBe(false);
  });
});
