/**
 * Decorative animated aurora night backdrop for the menu screens (landing, lobby):
 * layered aurora ribbons, pixel stars, moon glow and slow pixel snow. Purely CSS
 * driven (transform/opacity only) and disabled under prefers-reduced-motion.
 */

const STARS: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  delay: string;
  tone: string;
}> = [
  { left: "6%", top: "14%", size: 3, delay: "0s", tone: "a" },
  { left: "12%", top: "32%", size: 2, delay: "1.2s", tone: "b" },
  { left: "18%", top: "8%", size: 2, delay: "2.4s", tone: "a" },
  { left: "24%", top: "22%", size: 3, delay: "0.6s", tone: "c" },
  { left: "31%", top: "6%", size: 2, delay: "1.8s", tone: "a" },
  { left: "37%", top: "28%", size: 2, delay: "3.1s", tone: "b" },
  { left: "44%", top: "12%", size: 3, delay: "0.9s", tone: "a" },
  { left: "52%", top: "20%", size: 2, delay: "2.2s", tone: "c" },
  { left: "58%", top: "5%", size: 2, delay: "1.4s", tone: "b" },
  { left: "64%", top: "26%", size: 3, delay: "0.3s", tone: "a" },
  { left: "71%", top: "10%", size: 2, delay: "2.8s", tone: "c" },
  { left: "77%", top: "30%", size: 2, delay: "1.1s", tone: "b" },
  { left: "83%", top: "16%", size: 3, delay: "0.5s", tone: "a" },
  { left: "89%", top: "6%", size: 2, delay: "1.9s", tone: "b" },
  { left: "94%", top: "24%", size: 2, delay: "3.4s", tone: "a" },
  { left: "9%", top: "48%", size: 2, delay: "2.6s", tone: "c" },
  { left: "27%", top: "44%", size: 2, delay: "0.8s", tone: "b" },
  { left: "47%", top: "40%", size: 2, delay: "1.6s", tone: "a" },
  { left: "68%", top: "46%", size: 2, delay: "3.0s", tone: "c" },
  { left: "91%", top: "42%", size: 2, delay: "0.2s", tone: "b" },
];

const SNOW: ReadonlyArray<{
  left: string;
  delay: string;
  duration: string;
  size: number;
  drift: string;
}> = [
  { left: "4%", delay: "0s", duration: "13s", size: 3, drift: "18px" },
  { left: "11%", delay: "4s", duration: "17s", size: 2, drift: "-14px" },
  { left: "19%", delay: "8s", duration: "12s", size: 4, drift: "22px" },
  { left: "27%", delay: "2s", duration: "19s", size: 2, drift: "-20px" },
  { left: "36%", delay: "6s", duration: "15s", size: 3, drift: "12px" },
  { left: "45%", delay: "10s", duration: "18s", size: 2, drift: "-10px" },
  { left: "54%", delay: "1s", duration: "14s", size: 4, drift: "16px" },
  { left: "62%", delay: "7s", duration: "20s", size: 2, drift: "-18px" },
  { left: "70%", delay: "3s", duration: "13s", size: 3, drift: "20px" },
  { left: "79%", delay: "9s", duration: "16s", size: 2, drift: "-12px" },
  { left: "87%", delay: "5s", duration: "19s", size: 3, drift: "14px" },
  { left: "94%", delay: "11s", duration: "15s", size: 2, drift: "-16px" },
];

export default function AuroraBackdrop() {
  return (
    <div class="aurora-bg" aria-hidden="true">
      <div class="aurora-sky" />
      <div class="aurora-ribbon ribbon-a" />
      <div class="aurora-ribbon ribbon-b" />
      <div class="aurora-ribbon ribbon-c" />
      <div class="aurora-moon" />
      <div class="aurora-stars">
        {STARS.map((star) => (
          <i
            class={`aurora-star star-${star.tone}`}
            style={{
              left: star.left,
              top: star.top,
              width: `${star.size}px`,
              height: `${star.size}px`,
              "animation-delay": star.delay,
            }}
          />
        ))}
      </div>
      <div class="aurora-snow">
        {SNOW.map((flake) => (
          <i
            style={{
              left: flake.left,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              "animation-delay": flake.delay,
              "animation-duration": flake.duration,
              "--drift": flake.drift,
            }}
          />
        ))}
      </div>
      <div class="aurora-horizon" />
    </div>
  );
}
