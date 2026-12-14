import { useMemo } from "react";

/** Street grid: blocks of BW x BH separated by streets of width STREET. */
const BW = 180;
const BH = 130;
const STREET = 34;
const PX = BW + STREET;
const PY = BH + STREET;
const DURATION_S = 16;
/** Lots closer than this to the route are the ones the ronda covers. */
const REACH = 100;

/** Route as street intersections (column, row). */
const ROUTE: [number, number][] = [
  [0, 3],
  [2, 3],
  [2, 2],
  [4, 2],
  [4, 3],
];

const corner = ([i, j]: [number, number]): [number, number] => [
  i * PX - STREET / 2,
  j * PY - STREET / 2,
];

/** Small deterministic generator, so the neighbourhood is the same on every load. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

interface Lot {
  x: number;
  y: number;
  w: number;
  h: number;
  roof: { x: number; y: number; w: number; h: number };
  lamp: { x: number; y: number };
  /** Seconds after the flight starts when the drone reaches this lot; null if outside the route. */
  at: number | null;
}

function buildScene() {
  const points = ROUTE.map(corner);
  const samples: { x: number; y: number; d: number }[] = [];
  let total = 0;
  for (let k = 0; k < points.length - 1; k++) {
    const [ax, ay] = points[k] as [number, number];
    const [bx, by] = points[k + 1] as [number, number];
    const len = Math.hypot(bx - ax, by - ay);
    for (let t = 0; t < len; t += 12) {
      samples.push({ x: ax + ((bx - ax) * t) / len, y: ay + ((by - ay) * t) / len, d: total + t });
    }
    total += len;
  }

  const reachedAt = (cx: number, cy: number): number | null => {
    let best = Number.POSITIVE_INFINITY;
    let at = 0;
    for (const s of samples) {
      const dist = Math.hypot(s.x - cx, s.y - cy);
      if (dist < best) {
        best = dist;
        at = s.d;
      }
    }
    return best < REACH ? (at / total) * DURATION_S : null;
  };

  const rand = seeded(7);
  const lots: Lot[] = [];
  const squares: { x: number; y: number }[] = [];
  for (let bj = -2; bj < 10; bj++) {
    for (let bi = -3; bi < 8; bi++) {
      const x0 = bi * PX;
      const y0 = bj * PY;
      const roll = rand();
      if (roll < 0.07) {
        squares.push({ x: x0, y: y0 });
        continue;
      }
      const cols = roll < 0.17 ? 1 : roll < 0.6 ? 3 : 4;
      const rows = cols === 1 ? 1 : 2;
      const w = (BW - (cols - 1) * 4) / cols;
      const h = (BH - (rows - 1) * 4) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = x0 + c * (w + 4);
          const y = y0 + r * (h + 4);
          const rw = w * (0.5 + rand() * 0.3);
          const rh = h * (0.45 + rand() * 0.3);
          const rx = x + 5 + rand() * (w - rw - 10);
          // Houses sit toward the back of the lot; the lamp is on the street side.
          const front = r === 0 ? y + 7 : y + h - 7;
          const ry = r === 0 ? y + h - rh - 5 : y + 5;
          lots.push({
            x,
            y,
            w,
            h,
            roof: { x: rx, y: ry, w: rw, h: rh },
            lamp: { x: x + w / 2, y: front },
            at: reachedAt(x + w / 2, y + h / 2),
          });
        }
      }
    }
  }

  const d = points.map(([x, y], k) => `${k === 0 ? "M" : "L"}${x} ${y}`).join(" ");
  return { lots, squares, d };
}

/**
 * A neighbourhood seen from above. With `flying`, a drone follows the ronda
 * route once and the lamps of the lots it covers come on as it passes.
 * Without it, the street is quiet: no route, no lights.
 */
export function Patrol({ flying = false, className }: { flying?: boolean; className?: string }) {
  const { lots, squares, d } = useMemo(buildScene, []);

  return (
    <svg
      className={className}
      viewBox="0 0 900 1100"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      style={{ ["--patrol-duration" as string]: `${DURATION_S}s` }}
    >
      <defs>
        <radialGradient id="patrol-cone">
          <stop offset="0" stopColor="#ffb648" stopOpacity="0.34" />
          <stop offset="0.6" stopColor="#ffb648" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffb648" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="900" height="1100" fill="#11284a" />
      <g transform="rotate(-14 450 550)">
        {squares.map((s) => (
          <rect
            key={`${s.x},${s.y}`}
            x={s.x}
            y={s.y}
            width={BW}
            height={BH}
            rx="10"
            fill="#174454"
          />
        ))}
        {lots.map((lot) => (
          <g key={`${lot.x},${lot.y}`}>
            <rect x={lot.x} y={lot.y} width={lot.w} height={lot.h} rx="3" fill="#163259" />
            <rect
              {...{ ...lot.roof, width: lot.roof.w, height: lot.roof.h }}
              rx="2"
              fill="#1f406e"
            />
          </g>
        ))}
        {flying && (
          <>
            {lots.map(
              (lot) =>
                lot.at !== null && (
                  <g
                    key={`lamp-${lot.x},${lot.y}`}
                    className="patrol-lamp"
                    style={{ animationDelay: `${lot.at.toFixed(2)}s` }}
                  >
                    <rect
                      x={lot.roof.x}
                      y={lot.roof.y}
                      width={lot.roof.w}
                      height={lot.roof.h}
                      rx="2"
                      fill="#2c4f7f"
                    />
                    <circle cx={lot.lamp.x} cy={lot.lamp.y} r="9" fill="#ffb648" opacity="0.22" />
                    <circle cx={lot.lamp.x} cy={lot.lamp.y} r="3" fill="#ffb648" />
                  </g>
                ),
            )}
            <path
              className="patrol-trail"
              d={d}
              pathLength="1"
              fill="none"
              stroke="#ffb648"
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity="0.75"
            />
            <g className="patrol-drone" style={{ offsetPath: `path("${d}")` }}>
              <circle r="120" fill="url(#patrol-cone)" />
              <g stroke="#f3f6fa" strokeWidth="3.5" strokeLinecap="round" fill="none">
                <path d="M-11 -11 11 11M11 -11 -11 11" />
                <circle cx="-13" cy="-13" r="7" />
                <circle cx="13" cy="-13" r="7" />
                <circle cx="-13" cy="13" r="7" />
                <circle cx="13" cy="13" r="7" />
              </g>
              <circle r="4.5" fill="#f3f6fa" />
            </g>
          </>
        )}
      </g>
    </svg>
  );
}
