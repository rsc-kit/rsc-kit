/**
 * Traces the landing page's printing press, with blank paper, in Chrome:
 *
 *   bun scripts/render-press.ts light.png 2560 1600 1200
 *
 * then `cwebp -q 86 light.png -o src/images/press-light.webp`. Playwright is
 * the e2e suite's.
 */
import { createRequire } from 'node:module'
import { GLSL, ROLLERS } from '../src/lib/press-scene'

const { chromium } = createRequire(new URL('../../e2e/package.json', import.meta.url))('@playwright/test')
const [out = 'light.png', width = 1440, height = 900, samples = 160] = process.argv
  .slice(2)
  .map((v, i) => (i ? Number(v) : v)) as [string, number, number, number]

const TRACE = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 R;
uniform int F;
out vec4 o;
uint seed;
${GLSL}
const vec4 ROLL[${ROLLERS.length}] = vec4[](${ROLLERS.map((r) => `vec4(${r.map((n) => n.toFixed(5))})`)});

float rnd() {
  seed = seed * 747796405u + 2891336453u;
  uint w = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  w = (w >> 22u) ^ w;
  return float(w) / 4294967295.;
}
vec3 sky(vec3 d) {
  float q = distance(d, normalize(vec3(.20, .10, -1.)));
  vec3 c = vec3(.010, .007, .004);
  c += vec3(1., .40, .035) * exp(-q * q * 15.) * 1.35 + vec3(1., .60, .13) * exp(-q * q * 55.) * 3.2 + vec3(1., .86, .5) * exp(-q * q * 420.) * 6.;
  c += vec3(1., .90, .76) * smoothstep(.86, .95, dot(d, normalize(vec3(-.62, .62, .50)))) * 8.2;
  c += vec3(1., .55, .10) * smoothstep(.86, .97, dot(d, normalize(vec3(.95, .35, -.1)))) * 7.;
  return c;
}
vec3 around(vec3 n) {
  float a = 6.2831853 * rnd(), z = 2. * rnd() - 1., r = sqrt(1. - z * z);
  return normalize(n + vec3(r * cos(a), r * sin(a), z) * .999);
}
bool scene(vec3 ro, vec3 rd, out float t, out vec3 n, out vec3 tint, out float gloss) {
  t = 1e9;
  vec3 at;
  bool hit = paper(ro, rd, t, n, at);
  tint = vec3(.86, .845, .81);
  gloss = 0.;
  for (int i = 0; i < ${ROLLERS.length}; i++) {
    vec4 r = ROLL[i];
    vec2 q = ro.zy - r.xy;
    float A = dot(rd.zy, rd.zy), B = dot(q, rd.zy), k = B * B - A * (dot(q, q) - r.z * r.z);
    if (k < 0.) continue;
    float u = (-B - sqrt(k)) / A;
    vec3 p = ro + rd * u;
    if (u < 1e-3 || u >= t || abs(p.x - r.w) > 2.85) continue;
    t = u; hit = true; n = normalize(vec3(0., p.y - r.y, p.z - r.x)); tint = vec3(.95, .72, .30); gloss = .22;
  }
  float u = (-1.05 - ro.y) / rd.y;
  if (u > 1e-3 && u < t && u < 90.) { t = u; hit = true; n = vec3(0, 1, 0); tint = vec3(.05, .042, .028); gloss = .30; }
  return hit;
}
void main() {
  seed = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + uint(F) * 26699u;
  rnd(); rnd();
  vec3 sum = vec3(0.);
  for (int k = 0; k < 4; k++) {
    vec3 f, r, u, ro = CAMERA, rd = eye((gl_FragCoord.xy + vec2(rnd(), rnd()) - .5 * R) / R.y, f, r, u);
    vec3 through = vec3(1.), c = vec3(0.);
    for (int b = 0; b < 5; b++) {
      float t, gloss;
      vec3 n, tint;
      if (!scene(ro, rd, t, n, tint, gloss)) { c += through * sky(rd); break; }
      if (dot(n, rd) > 0.) n = -n;
      if (b == 0) { float fog = 1. - exp(-max(0., t - 13.) * .05); c += through * fog * sky(rd) * .5; through *= 1. - fog; }
      ro += rd * t + n * 1e-3;
      bool metal = tint.r > .9;
      float fresnel = pow(1. - max(0., -dot(n, rd)), 5.);
      if (gloss > 0. && (metal || rnd() < .25 + .7 * fresnel)) {
        rd = normalize(reflect(rd, n) + gloss * .5 * around(n) * rnd());
        through *= metal ? tint : vec3(.55);
      } else { rd = around(n); through *= tint; }
    }
    sum += min(c, vec3(12.));
  }
  o = vec4(sum / 4., 1.);
}`

const DEVELOP = `#version 300 es
precision highp float;
uniform sampler2D A;
uniform float n;
out vec4 o;
void main() {
  vec3 x = texelFetch(A, ivec2(gl_FragCoord.xy), 0).rgb / n * .62;
  o = vec4(pow(clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.), vec3(1. / 2.2)), 1.);
}`

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage()

await page.setContent(`<canvas width="${width}" height="${height}"></canvas>`)

const url: string = await page.evaluate(
  async ({
    TRACE,
    DEVELOP,
    width,
    height,
    samples,
  }: {
    TRACE: string
    DEVELOP: string
    width: number
    height: number
    samples: number
  }) => {
    const canvas = document.querySelector('canvas')!
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true })!

    gl.getExtension('EXT_color_buffer_float')
    gl.getExtension('EXT_float_blend')

    const program = (source: string) => {
      const made = gl.createProgram()!
      const vertex = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`

      for (const [type, text] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, source],
      ] as const) {
        const shader = gl.createShader(type)!

        gl.shaderSource(shader, text)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader)!)
        gl.attachShader(made, shader)
      }

      gl.linkProgram(made)
      gl.useProgram(made)

      return (name: string) => gl.getUniformLocation(made, name)
    }

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)

    const sum = gl.getParameter(gl.TEXTURE_BINDING_2D)

    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sum, 0)

    const trace = program(TRACE)
    const passes = Math.ceil(samples / 4)

    gl.uniform2f(trace('R'), width, height)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.enable(gl.SCISSOR_TEST)

    for (let i = 0; i < passes; i++) {
      gl.uniform1i(trace('F'), i)

      // In strips, so no one draw is long enough for the system to stop it.
      for (let y = 0; y < height; y += 300) {
        gl.scissor(0, y, width, 300)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }

      if (i % 4 === 3) {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4))
        await new Promise((done) => setTimeout(done))
      }
    }

    gl.disable(gl.BLEND)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    const develop = program(DEVELOP)

    gl.uniform1f(develop('n'), passes)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    return canvas.toDataURL('image/png')
  },
  { TRACE, DEVELOP, width, height, samples },
)

await Bun.write(out, Buffer.from(url.split(',')[1]!, 'base64'))
await browser.close()
