/**
 * WebGL2 renderer for the act 3 glass slabs. Our own artwork, no library.
 *
 * Everything is drawn with additive blending on black, like light: the glass
 * rims (a rounded-rectangle distance field with a halo and a glint that runs
 * around the edge), a faint body with a light sweep, and the particles of
 * each layer (scene.ts). The light theme inverts the canvas in CSS.
 *
 * Loaded on demand by the scroll engine (dynamic import), so it costs nothing
 * on the first paint. Time only advances while playing.
 */

import { buildParticles, CAMERA_DISTANCE, HALF, LAYERS, SLAB, SLAB_Y, STRIDE, viewProjection } from "./scene";

export type SlabsRenderer = {
  play(): void;
  pause(): void;
  /** Smoothed pointer in -1..1, used for a small camera tilt. */
  setPointer(x: number, y: number): void;
  dispose(): void;
};

const MAX_DPR = 1.5;
/** Phones share a small GPU with scrolling and compositing: render at 1x there. */
const TOUCH_MAX_DPR = 1;

function maxDpr(): number {
  const touch = window.matchMedia?.("(hover: none) and (pointer: coarse)").matches ?? false;
  return touch ? TOUCH_MAX_DPR : MAX_DPR;
}
const MAX_SIZE = 1400;
/** Software GL would choke the main thread: keep the poster instead. */
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|software|basic render/i;
/** Frames measured before judging the frame rate, and the slowest average allowed (ms). */
const SAMPLE_FRAMES = 40;
const SLOW_FRAME_MS = 34;
/** Render scale after a slow sample; a second slow sample falls back to the poster. */
const REDUCED_SCALE = 0.6;
/** A pleasant first frame: the columns are mid-rise and the glints are spread out. */
const START_TIME = 14;

const PALETTE = /* glsl */ `
vec3 palette(float u, float t) {
  u = clamp(u + 0.07 * sin(t * 0.3), 0.0, 1.0);
  vec3 teal = vec3(0.07, 0.95, 0.78);
  vec3 blue = vec3(0.16, 0.50, 1.00);
  vec3 violet = vec3(0.50, 0.27, 1.00);
  vec3 magenta = vec3(0.90, 0.32, 0.90);
  vec3 c = mix(teal, blue, smoothstep(0.0, 0.42, u));
  c = mix(c, violet, smoothstep(0.38, 0.78, u));
  return mix(c, magenta, smoothstep(0.82, 1.05, u) * 0.55);
}`;

const GLASS_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 a_corner;
uniform mat4 u_viewProj;
uniform float u_y;
uniform vec2 u_half;
uniform float u_margin;
out vec2 v_xz;
void main() {
  v_xz = a_corner * (u_half + u_margin);
  gl_Position = u_viewProj * vec4(v_xz.x, u_y, v_xz.y, 1.0);
}`;

const GLASS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_xz;
out vec4 o;
uniform vec2 u_half;
uniform float u_radius;
uniform float u_mode;   // 0 rim slice, 1 top face, 2 bottom face
uniform float u_gain;
uniform float u_time;
uniform float u_phase;
${PALETTE}
float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  float sd = sdRoundRect(v_xz, u_half, u_radius);
  vec2 n = v_xz / u_half;
  float front = smoothstep(-1.0, 1.0, n.y);
  float ad = abs(sd);
  float core = exp(-ad * 120.0);
  float halo = exp(-ad * 18.0) * 0.2 + exp(-ad * 5.0) * 0.045;
  // A glint running around the rim.
  float ang = atan(n.y, n.x);
  float glint = pow(0.5 + 0.5 * cos(ang - u_time * 0.5 + u_phase), 22.0);
  float rim = (core * (0.5 + 0.9 * front) + halo * (0.55 + 0.6 * front)) * (1.0 + glint * 2.4);
  vec3 col = palette(n.x * 0.5 + 0.5 + n.y * 0.1, u_time);

  float body = 0.0;
  if (u_mode > 0.5) {
    float inside = 1.0 - smoothstep(-0.004, 0.004, sd);
    float sweepAt = fract(u_time * 0.06 + u_phase * 0.17) * 3.8 - 1.4;
    float sweep = exp(-pow((n.x * 0.7 - n.y * 0.5) - sweepAt, 2.0) * 16.0);
    float glass = 0.04 + 0.05 * front + 0.03 * (1.0 - (n.x * 0.5 + 0.5));
    body = inside * (glass + sweep * 0.1) * (u_mode > 1.5 ? 0.45 : 1.0);
  }
  o = vec4(col * (rim * u_gain + body), 1.0);
}`;

const POINTS_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_meta;
uniform mat4 u_viewProj;
uniform float u_time;
uniform float u_slabY[${LAYERS}];
uniform vec2 u_half;
uniform float u_pixel;
out vec3 v_color;
out float v_alpha;
flat out int v_shape;
${PALETTE}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), s.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), s.x), s.y);
}
void main() {
  int layer = int(a_meta.x + 0.5);
  float seed = a_meta.y;
  float k = a_meta.z;
  float base = u_slabY[layer];
  float T = ${SLAB.t.toFixed(3)};
  vec3 p;
  float size;
  float alpha;
  v_shape = 0;

  if (layer == 0) {
    // Raw data: slow smoke inside the glass.
    vec2 xz = a_pos.xy + vec2(sin(u_time * 0.21 + a_pos.z) * 0.09, cos(u_time * 0.17 + a_pos.z * 1.3) * 0.06);
    p = vec3(xz.x, base + 0.02 + (0.5 + 0.5 * sin(u_time * 0.4 + a_pos.z)) * 0.1, xz.y);
    float d = vnoise(xz * 1.6 + vec2(u_time * 0.08, 0.0));
    alpha = 0.05 + 0.16 * d * d;
    size = 24.0 + 30.0 * seed;
  } else if (layer == 1) {
    // Validated rows: voxel stacks that flicker gently.
    p = vec3(a_pos.x, base + T * 0.5 + 0.05 + k * 0.08, a_pos.y);
    float flick = 0.62 + 0.38 * sin(u_time * 1.2 + seed * 30.0);
    alpha = (0.22 + 0.26 * a_pos.z) * flick * (1.0 - k * 0.2);
    size = 10.5;
    v_shape = 1;
  } else if (layer == 2) {
    // Metrics: particles streaming along waves.
    float u = fract(a_pos.x + u_time * (0.022 + seed * 0.02));
    float x = (u - 0.5) * (u_half.x * 2.0 - 0.36);
    float z = a_pos.y + 0.2 * sin(x * 1.9 + u_time * 0.5 + k * 0.21) + 0.07 * sin(x * 4.3 - u_time * 0.8);
    z = clamp(z, -u_half.y + 0.12, u_half.y - 0.12);
    p = vec3(x, base + T * 0.5 + 0.04 + 0.05 * sin(x * 2.5 + u_time * 0.7 + k * 0.3), z);
    float ends = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.92, u);
    alpha = ends * (0.22 + 0.78 * pow(seed, 3.0));
    size = 3.0 + 4.5 * pow(seed, 4.0);
  } else {
    // Insight: columns of points rising out of the top slab.
    vec2 xz = a_pos.xy;
    float h = vnoise(xz * 1.5 + vec2(u_time * 0.2, -u_time * 0.12));
    h = pow(h, 2.2) * 0.85 + 0.02;
    float f = k / 7.0;
    p = vec3(xz.x, base + T + 0.01 + f * h, xz.y);
    alpha = (1.0 - f * 0.75) * (0.3 + h * 2.2) * (k == 0.0 ? 0.55 : 1.0);
    size = 3.6 + h * 2.0;
  }

  vec4 clip = u_viewProj * vec4(p, 1.0);
  gl_Position = clip;
  gl_PointSize = size * u_pixel / clip.w;
  v_color = palette(p.x / (u_half.x * 2.0) + 0.5 + p.z * 0.06, u_time);
  v_alpha = alpha;
}`;

const POINTS_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 v_color;
in float v_alpha;
flat in int v_shape;
out vec4 o;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float a;
  if (v_shape == 1) {
    float d = max(abs(c.x), abs(c.y));
    a = smoothstep(1.0, 0.6, d) * 0.65 + (smoothstep(1.0, 0.85, d) - smoothstep(0.85, 0.7, d)) * 0.7;
  } else {
    a = exp(-dot(c, c) * 4.5);
  }
  o = vec4(v_color * a * v_alpha, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      if (process.env.NODE_ENV === "development") console.warn(gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

function uniforms<K extends string>(gl: WebGL2RenderingContext, program: WebGLProgram, names: readonly K[]) {
  return Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) as Record<K, WebGLUniformLocation | null>;
}

/**
 * Returns null when WebGL2 is unavailable or runs in software: the poster
 * image then stays. A device too slow for the scene drops to a lower
 * resolution, then back to the poster.
 */
export function createSlabsRenderer(canvas: HTMLCanvasElement): SlabsRenderer | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: false, stencil: false });
  if (!gl) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  if (SOFTWARE_GL.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))) return null;

  const glassProgram = compile(gl, GLASS_VS, GLASS_FS);
  const pointsProgram = compile(gl, POINTS_VS, POINTS_FS);
  if (!glassProgram || !pointsProgram) return null;

  const gu = uniforms(gl, glassProgram, ["u_viewProj", "u_y", "u_half", "u_margin", "u_radius", "u_mode", "u_gain", "u_time", "u_phase"] as const);
  const pu = uniforms(gl, pointsProgram, ["u_viewProj", "u_time", "u_slabY", "u_half", "u_pixel"] as const);

  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const particles = buildParticles();
  const count = particles.length / STRIDE;
  const points = gl.createVertexArray();
  gl.bindVertexArray(points);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, particles, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE * 4, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE * 4, 12);
  gl.bindVertexArray(null);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 1);

  let time = START_TIME;
  let last = 0;
  let raf = 0;
  let lost = false;
  let scale = 1;
  let sampled = 0;
  let sampleMs = 0;
  const pointer = { x: 0, y: 0 };
  const slabY = new Float32Array(LAYERS);

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr()) * scale;
    const size = Math.min(MAX_SIZE, Math.round(canvas.clientWidth * dpr));
    if (size > 0 && canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    }
  };

  const draw = () => {
    if (lost) return;
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const vp = viewProjection(1, time, pointer);

    // Each slab floats on its own phase; the stack breathes a little.
    const breathe = Math.sin(time * 0.45) * 0.035;
    for (let i = 0; i < LAYERS; i++) {
      slabY[i] = SLAB_Y[i] + Math.sin(time * 0.7 + i * 1.25) * 0.045 + (i - (LAYERS - 1) / 2) * breathe;
    }

    gl.useProgram(glassProgram);
    gl.bindVertexArray(quad);
    gl.uniformMatrix4fv(gu.u_viewProj, false, vp);
    gl.uniform2f(gu.u_half, HALF[0], HALF[1]);
    gl.uniform1f(gu.u_margin, 0.45);
    gl.uniform1f(gu.u_radius, SLAB.r);
    gl.uniform1f(gu.u_time, time);
    const slices = 9;
    for (let i = 0; i < LAYERS; i++) {
      gl.uniform1f(gu.u_phase, i * 1.9);
      for (let s = 0; s <= slices + 1; s++) {
        const top = s === slices + 1;
        const bottom = s === 0;
        gl.uniform1f(gu.u_y, slabY[i] + (s / (slices + 1)) * SLAB.t);
        gl.uniform1f(gu.u_mode, top ? 1 : bottom ? 2 : 0);
        gl.uniform1f(gu.u_gain, top ? 1 : bottom ? 0.75 : 0.13);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    gl.useProgram(pointsProgram);
    gl.bindVertexArray(points);
    gl.uniformMatrix4fv(pu.u_viewProj, false, vp);
    gl.uniform1f(pu.u_time, time);
    gl.uniform1fv(pu.u_slabY, slabY);
    gl.uniform2f(pu.u_half, HALF[0], HALF[1]);
    // Point sizes are authored in pixels for a 1000 px canvas seen from CAMERA_DISTANCE.
    gl.uniform1f(pu.u_pixel, (canvas.height / 1000) * CAMERA_DISTANCE);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.bindVertexArray(null);

    if (!canvas.hasAttribute("data-ready")) canvas.setAttribute("data-ready", "");
  };

  const giveUp = () => {
    lost = true;
    cancelAnimationFrame(raf);
    raf = 0;
    canvas.removeAttribute("data-ready");
  };

  const frame = (now: number) => {
    if (last) {
      const dt = now - last;
      time += Math.min(dt / 1000, 0.05);
      // A long gap (hidden tab, debugger) says nothing about the GPU: restart the sample.
      if (dt > 250) {
        sampled = 0;
        sampleMs = 0;
      } else {
        sampleMs += dt;
        sampled += 1;
      }
      if (sampled === SAMPLE_FRAMES) {
        const slow = sampleMs / sampled > SLOW_FRAME_MS;
        sampled = 0;
        sampleMs = 0;
        if (slow && scale > REDUCED_SCALE) scale = REDUCED_SCALE;
        else if (slow) return giveUp();
      }
    }
    last = now;
    draw();
    raf = requestAnimationFrame(frame);
  };

  const onLost = (e: Event) => {
    e.preventDefault();
    giveUp();
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const observer = new ResizeObserver(() => {
    if (!raf) draw();
  });
  observer.observe(canvas);
  draw();

  return {
    play() {
      if (raf || lost) return;
      last = 0;
      sampled = 0;
      sampleMs = 0;
      raf = requestAnimationFrame(frame);
    },
    pause() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
    setPointer(x, y) {
      pointer.x = x;
      pointer.y = y;
    },
    dispose() {
      cancelAnimationFrame(raf);
      raf = 0;
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeAttribute("data-ready");
    },
  };
}
