'use client'

import { useEffect, useRef } from 'react'
import dashboard from '@/images/press-dashboard.webp'
import light from '@/images/press-light.webp'
import products from '@/images/press-products.webp'
import shop from '@/images/press-shop.webp'
import still from '@/images/press-still.webp'
import stillSmall from '@/images/press-still-1440.webp'
import { GLSL, PERIOD } from '@/lib/press-scene'

const SCREENS = [products, dashboard, shop]

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`

const PRINT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2D light;
uniform sampler2DArray screens;
uniform vec2 size;
uniform float rolled;
out vec4 o;
${GLSL}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec3 c = texture(light, vec2(uv.x, 1. - uv.y)).rgb;
  vec3 f, r, u, n, at = vec3(0.), rd = eye((gl_FragCoord.xy - .5 * size) / size.y, f, r, u);
  float t = 1e9;
  bool hit = paper(CAMERA, rd, t, n, at);
  float along = (at.y - rolled) / ${PERIOD.toFixed(5)};
  vec2 place = vec2((at.x - .045) / .91, (fract(along) * .665 - .045) / (.91 * .625));
  vec2 even = vec2(at.x / .91, along * .665 / (.91 * .625));
  vec3 ink = textureGrad(screens, vec3(place, mod(floor(along), 3.)), dFdx(even) * .7, dFdy(even) * .7).rgb;
  if (hit && dot(n, rd) < 0. && all(greaterThan(place, vec2(0.))) && all(lessThan(place, vec2(1.)))) c *= pow(ink, vec3(1.35));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  o = vec4(c + (grain - .5) / 90., 1.);
}`

/** What draws: a graphics card, or the name of what stands in for one. */
function renderer(gl: WebGL2RenderingContext): string {
  const named = gl.getExtension('WEBGL_debug_renderer_info')

  return String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}

/** Loads the pictures, then rolls the paper until it is told to stop. */
function start(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, pictures: ImageBitmap[]) {
  const program = gl.createProgram()!

  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, PRINT],
  ] as const) {
    const shader = gl.createShader(type)!

    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }

  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
  gl.useProgram(program)

  const [lit, ...printed] = pictures as [ImageBitmap, ...ImageBitmap[]]
  const { width, height } = printed[0]!

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lit)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture())
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 6, gl.RGBA8, width, height, printed.length)
  printed.forEach((picture, i) =>
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, picture),
  )
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)

  const sharp = gl.getExtension('EXT_texture_filter_anisotropic')

  if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)

  const at = (name: string) => gl.getUniformLocation(program, name)
  const [size, rolled] = [at('size'), at('rolled')]

  gl.uniform1i(at('light'), 0)
  gl.uniform1i(at('screens'), 1)

  let frame = 0
  let last = 0
  let distance = 0
  let speed = 0.3
  let scrolled = scrollY
  let slow = 0

  const draw = (now: number) => {
    // Too much for this machine: back to the still picture.
    slow = last && now - last > 60 ? slow + 1 : 0
    if (slow > 5) {
      seen.disconnect()
      delete canvas.dataset.rolling

      return
    }

    const passed = Math.min((now - last) / 1000, 0.05)
    const pushed = Math.abs(scrollY - scrolled) / 90

    last = now
    scrolled = scrollY
    speed += (0.3 + Math.min(pushed, 6) - speed) * Math.min(1, passed * 5)
    distance = (distance + speed * passed) % (PERIOD * printed.length)

    const wide = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2))
    const high = Math.round(canvas.clientHeight * Math.min(devicePixelRatio, 2))

    if (canvas.width !== wide || canvas.height !== high) {
      canvas.width = wide
      canvas.height = high
      gl.viewport(0, 0, wide, high)
    }

    gl.uniform2f(size, wide, high)
    gl.uniform1f(rolled, distance)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    canvas.dataset.rolling = ''
    frame = requestAnimationFrame(draw)
  }

  // Nothing is drawn while the press is off the screen.
  const seen = new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame)
    last = 0
    if (entry?.isIntersecting) frame = requestAnimationFrame(draw)
  })

  seen.observe(canvas)

  return () => {
    seen.disconnect()
    cancelAnimationFrame(frame)
  }
}

/**
 * Screens coming off a printing press. The picture is there from the first
 * paint, and it is all a visitor sees who asked for less motion, or whose
 * browser has no graphics card to draw with: WebGL is there without one, and
 * every frame of it holds up the page.
 */
export function PrintingPress() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current

    if (!canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })

    if (!gl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer(gl))) return

    let gone = false
    let stop: (() => void) | undefined

    void Promise.all([light, ...SCREENS].map(async (src) => createImageBitmap(await (await fetch(src)).blob()))).then(
      (pictures) => {
        if (!gone) stop = start(canvas, gl, pictures)
      },
      () => {}, // The still picture is already there.
    )

    return () => {
      gone = true
      stop?.()
    }
  }, [])

  return (
    <div className="machine" aria-hidden="true">
      <img
        src={still}
        srcSet={`${stillSmall} 1440w, ${still} 2560w`}
        sizes="(max-width: 62rem) 178vw, 100vw"
        width="2560"
        height="1600"
        alt=""
        fetchPriority="high"
      />
      <canvas ref={ref} />
    </div>
  )
}
