/**
 * The printing press at the top of the landing page: two sheets of paper over
 * two rollers, described once for the render and for the browser.
 *
 * `scripts/render-press.ts` traces it with blank paper into
 * `images/press-light.webp`. The browser finds where each pixel lands on the
 * paper, and multiplies the light by the screen printed there, so the paper
 * can move while the light stays put.
 */
type Vec4 = [number, number, number, number]
type Sheet = { x: number; width: number; start: number; path: [z: number, y: number, radius?: number][] }

/** A path in (z, y), its corners rounded, pulled sideways into a sheet. */
export const SHEETS: Sheet[] = [
  { x: 2.75, width: 5.2, start: 0, path: [[-22, 5.4], [-1.5, 4.55, 0.7], [0.9, -0.62, 1.3], [16, -0.98]] }, // prettier-ignore
  { x: 7.7, width: 5.2, start: 5.2, path: [[-26, 7.6], [-4.6, 6.7, 0.7], [-2.4, -0.55, 1.4], [16, -0.98]] }, // prettier-ignore
]

/** One printed screen and the gap under it, along the paper. */
export const PERIOD = 5.2 * 0.665

const curved: number[] = []
const a: Vec4[] = []
const b: Vec4[] = []
/** The roller inside each top bend: z, y, radius, x. */
export const ROLLERS: Vec4[] = []

SHEETS.forEach((sheet, id) => {
  let along = sheet.start
  let [z, y] = sheet.path[0]!

  const flat = (toZ: number, toY: number) => {
    const length = Math.hypot(toZ - z, toY - y)

    curved.push(0)
    a.push([z, y, toZ, toY])
    b.push([along, length, 0, id])
    along += length
  }

  for (let i = 1; i < sheet.path.length; i++) {
    const [cz, cy, radius = 0] = sheet.path[i]!
    const next = sheet.path[i + 1]

    if (!next) {
      flat(cz, cy)
      break
    }

    const [pz, py] = sheet.path[i - 1]!
    const inLength = Math.hypot(cz - pz, cy - py)
    const outLength = Math.hypot(next[0] - cz, next[1] - cy)
    const [iz, iy] = [(cz - pz) / inLength, (cy - py) / inLength]
    const [oz, oy] = [(next[0] - cz) / outLength, (next[1] - cy) / outLength]
    const turn = Math.acos(iz * oz + iy * oy)
    const side = Math.sign(iz * oy - iy * oz)
    const cut = radius * Math.tan(turn / 2)
    const [sz, sy] = [cz - iz * cut, cy - iy * cut]
    const [mz, my] = [sz - iy * radius * side, sy + iz * radius * side]

    flat(sz, sy)
    curved.push(1)
    a.push([mz, my, radius, Math.atan2(sy - my, sz - mz)])
    b.push([along, turn, side, id])
    along += turn * radius
    if (side < 0) ROLLERS.push([mz, my, radius - 0.02, sheet.x])
    z = cz + oz * cut
    y = cy + oy * cut
  }
})

const float = (n: number) => (Number.isInteger(n) ? `${n}.0` : n.toFixed(5))
const vec4 = (rows: Vec4[]) => `vec4[](${rows.map((row) => `vec4(${row.map(float)})`)})`

/**
 * GLSL both sides use: `eye()` is the camera, and `paper()` the nearest sheet
 * along a ray, as its distance, its normal, and where on the sheet it landed.
 */
export const GLSL = `
const int PARTS = ${a.length};
const int BENT[PARTS] = int[](${curved});
const vec4 PA[PARTS] = ${vec4(a)};
const vec4 PB[PARTS] = ${vec4(b)};
const vec2 SHEET[${SHEETS.length}] = vec2[](${SHEETS.map((s) => `vec2(${float(s.x)}, ${float(s.width)})`)});

const vec3 CAMERA = vec3(-1.2, 2.7, 12.6);

vec3 eye(vec2 p, out vec3 f, out vec3 r, out vec3 u) {
  f = normalize(vec3(-.75, 1.75, 0.) - CAMERA);
  r = normalize(cross(f, vec3(0, 1, 0)));
  u = cross(r, f);
  return normalize(f * 1.42 + r * p.x + u * p.y);
}

bool paper(vec3 ro, vec3 rd, inout float t, inout vec3 n, inout vec3 at) {
  bool hit = false;
  vec2 O = ro.zy, D = rd.zy;
  for (int i = 0; i < PARTS; i++) {
    vec4 a = PA[i], b = PB[i];
    vec2 sheet = SHEET[int(b.w)];
    float ts[2];
    ts[0] = ts[1] = -1.;
    if (BENT[i] == 0) {
      vec2 e = (a.zw - a.xy) / b.y, m = vec2(-e.y, e.x);
      float d = dot(D, m);
      if (abs(d) > 1e-6) ts[0] = dot(a.xy - O, m) / d;
    } else {
      vec2 q = O - a.xy;
      float A = dot(D, D), B = dot(q, D), k = B * B - A * (dot(q, q) - a.z * a.z);
      if (k > 0.) { k = sqrt(k); ts[0] = (-B - k) / A; ts[1] = (-B + k) / A; }
    }
    for (int j = 0; j < 2; j++) {
      float far = ts[j];
      if (far < 1e-3 || far >= t) continue;
      vec3 p = ro + rd * far;
      float x = (p.x - sheet.x) / sheet.y + .5;
      if (x < 0. || x > 1.) continue;
      float s;
      vec2 m;
      if (BENT[i] == 0) {
        vec2 e = (a.zw - a.xy) / b.y;
        float l = dot(p.zy - a.xy, e);
        if (l < 0. || l > b.y) continue;
        s = b.x + l;
        m = vec2(-e.y, e.x);
      } else {
        vec2 q = p.zy - a.xy;
        float turned = mod((atan(q.y, q.x) - a.w) * b.z, 6.2831853);
        if (turned > b.y) continue;
        s = b.x + turned * a.z;
        m = -q * b.z / a.z;
      }
      t = far;
      hit = true;
      n = vec3(0., m.y, m.x);
      at = vec3(x, s, b.w);
    }
  }
  return hit;
}`
