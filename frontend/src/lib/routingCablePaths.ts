import { socketPoint, type Cable, type Point, type RoutingNode, type SocketEdge } from "./routingCanvas";

type Rect = Point & { width: number; height: number };
type Track = { start: number; end: number; y: number };
const spacing = 18;
const normal: Record<SocketEdge, Point> = {
  left: {x: -1, y: 0}, right: {x: 1, y: 0}, top: {x: 0, y: -1}, bottom: {x: 0, y: 1}
};

export function cableCurve(a: Point, b: Point, from: SocketEdge, to: SocketEdge, lane = 0) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const bend = Math.min(120, Math.max(32, Math.abs(normal[from].x ? dx : dy) / 2));
  // Offset perpendicular to the chord so steep parallel cables also separate.
  const offset = lane * spacing * 1.6;
  const control = (p: Point, edge: SocketEdge) =>
    (p.x + normal[edge].x * bend - dy / length * offset) + " " +
    (p.y + normal[edge].y * bend + dx / length * offset);
  return `M ${a.x} ${a.y} C ${control(a, from)}, ${control(b, to)}, ${b.x} ${b.y}`;
}

function overlaps(a: number, b: number, c: number, d: number) {
  return a < d && c < b;
}

/** Pick a free horizontal run across the intervening cards. All visible cables
 * reserve space together, including cables with completely different sockets. */
function corridor(a: Point, b: Point, start: number, end: number, cards: Rect[], tracks: Track[]) {
  const blocked = cards.map(r => [r.y - spacing, r.y + r.height + spacing]);
  for (const t of tracks) {
    if (overlaps(start, end, t.start, t.end)) blocked.push([t.y - spacing, t.y + spacing]);
  }
  blocked.sort((l, r) => l[0] - r[0]);
  const mid = (a.y + b.y) / 2;
  let low = mid, high = mid;
  for (const [top, bottom] of blocked) if (top < high && high < bottom) high = bottom;
  for (let i = blocked.length - 1; i >= 0; i--) {
    const [top, bottom] = blocked[i];
    if (top < low && low < bottom) low = top;
  }
  const y = mid - low <= high - mid ? low : high;
  tracks.push({ start, end, y });
  return y;
}

const transpose = (p: Point): Point => ({x: p.y, y: p.x});

function facingPath(a: Point, b: Point, cards: Rect[], tracks: Track[], vertical: boolean, reverse = false) {
  const backwards = b.x <= a.x;
  const left = backwards ? b.x - 32 : a.x;
  const right = backwards ? a.x + 32 : b.x;
  const between = cards.filter(n => backwards
    ? overlaps(n.x, n.x + n.width, left, right)
    : n.x >= left + 12 && n.x + n.width <= right - 12);
  const flat = Math.abs(a.y - b.y) < 1;
  if (!backwards && !between.length && !flat) return null;

  let entry = left + (right - left) / 3, exit = right - (right - left) / 3;
  if (backwards) {
    entry = right;
    exit = left;
  } else if (between.length) {
    entry = Math.min(...between.map(n => n.x)) - 12;
    exit = Math.max(...between.map(n => n.x + n.width)) + 12;
  }
  const y = corridor(a, b, Math.min(entry, exit), Math.max(entry, exit), between, tracks);
  if (reverse) {
    [a, b] = [b, a];
    [entry, exit] = [exit, entry];
  }
  const turn = reverse ? -32 : 32;
  const x1 = backwards ? entry + turn : (a.x + entry) / 2;
  const x2 = backwards ? exit - turn : (exit + b.x) / 2;
  const point = (x: number, y: number) => vertical ? y + " " + x : x + " " + y;
  return `M ${point(a.x, a.y)} C ${point(x1, a.y)}, ${point(x1, y)}, ${point(entry, y)} L ${point(exit, y)} C ${point(x2, y)}, ${point(x2, b.y)}, ${point(b.x, b.y)}`;
}

export function routingCablePaths(cables: Cable[], nodes: Map<string, RoutingNode>, positions: Record<string, Point>) {
  const cards = [...nodes.values()].map(n => ({ x: positions[n.id]?.x ?? n.x, y: positions[n.id]?.y ?? n.y, width: n.width, height: n.height }));
  const transposed = cards.map(n => ({ ...transpose(n), width: n.height, height: n.width }));
  const paths = new Map<string, string>();
  const horizontalTracks: Track[] = [], verticalTracks: Track[] = [];
  for (const c of cables) {
    const source = nodes.get(c.source.node)!, target = nodes.get(c.target.node)!;
    const a = socketPoint(source, c.source, positions[source.id]);
    const b = socketPoint(target, c.target, positions[target.id]);
    const from = c.source.edge, to = c.target.edge;
    let path = null;
    if (from === "right" && to === "left") {
      path = facingPath(a, b, cards, horizontalTracks, false);
    } else if (from === "left" && to === "right") {
      path = facingPath(b, a, cards, horizontalTracks, false, true);
    } else if (from === "bottom" && to === "top") {
      path = facingPath(transpose(a), transpose(b), transposed, verticalTracks, true);
    } else if (from === "top" && to === "bottom") {
      // Plan the return from the owner's edge so it shares the feed's track coordinates.
      path = facingPath(transpose(b), transpose(a), transposed, verticalTracks, true, true);
    }
    paths.set(c.key, path ?? cableCurve(a, b, from, to, c.lane));
  }
  return paths;
}
