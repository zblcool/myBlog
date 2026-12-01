/**
 * Drives one Hazeglow canvas (studio/data/haze.ts) with hazeglow/core: no React on the page.
 * It animates only while `watch` is on screen and the tab is visible, holds a still frame under
 * reduced motion (or when `still` is set), and renders at most 1x device pixels and 30 fps: a soft, grainy
 * gradient gains cost, not detail, from more. Resolves false when there is no WebGL2 on a GPU
 * (Hazeglow refuses software rendering), so the caller's CSS background stays.
 */
import { createRenderer, EFFECTS, MAX_MESH_POINTS, MAX_STOPS, MOTIONS, SHAPES } from "hazeglow/core";
import { hazeConfig } from "@/studio/data/haze";

/**
 * Hazeglow's shader serves every shape, motion and effect, switched by uniforms. Windows' shader
 * compiler (D3D, under ANGLE) spends many seconds over all of that on a first visit, and every
 * other WebGL compile on the page, the hero's booth included, waits behind it. The site shows one
 * config, so on its canvases the switches become constants: the compiler drops what is unused
 * and unrolls a loop of known length. Hazeglow still sets those uniforms; with no location left,
 * the calls do nothing.
 */
function specialise(canvas: HTMLCanvasElement) {
  const c = hazeConfig;
  const float = (n: number) => n.toFixed(6);
  const constants: Record<string, string> = {
    u_shape: String(SHAPES.indexOf(c.shape)),
    u_motion: String(MOTIONS.indexOf(c.motion)),
    u_effect: String(EFFECTS.indexOf(c.effect)),
    u_meshCount: String(Math.min(c.mesh.length, MAX_MESH_POINTS)),
    u_paletteCount: String(Math.max(1, Math.min(c.palette.length, MAX_STOPS))),
    u_loop: float(c.loop * c.speed),
  };
  // The pointer pull only exists with hover on.
  if (!c.hover) constants.u_pointerForce = float(0);
  const getContext = canvas.getContext.bind(canvas) as (type: string, attributes?: unknown) => RenderingContext | null;
  canvas.getContext = ((type: string, attributes?: unknown) => {
    const gl = getContext(type, attributes);
    if (gl instanceof WebGL2RenderingContext && !(gl as { specialised?: boolean }).specialised) {
      Object.assign(gl, { specialised: true });
      const shaderSource = gl.shaderSource.bind(gl);
      gl.shaderSource = (shader, source) =>
        shaderSource(
          shader,
          source.replace(/^uniform (int|float) (u_\w+);$/gm, (line, type, name) =>
            name in constants ? `const ${type} ${name} = ${constants[name]};` : line,
          ),
        );
    }
    return gl;
  }) as typeof canvas.getContext;
}

export function mountHaze(canvas: HTMLCanvasElement, watch: Element, options: { still?: boolean } = {}): Promise<boolean> {
  specialise(canvas);
  const renderer = createRenderer(canvas);
  if (!renderer) return Promise.resolve(false);

  const still = options.still || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scale = () => Math.min(devicePixelRatio || 1, matchMedia("(max-width: 720px)").matches ? 0.75 : 1);
  let visible = false;
  let frame = 0;
  let clock = 0;
  let last = 0;

  const draw = () => renderer.render(hazeConfig, clock);
  const resize = () => {
    const s = scale();
    const max = renderer.maxSize;
    renderer.resize(Math.min(Math.round(canvas.clientWidth * s), max), Math.min(Math.round(canvas.clientHeight * s), max));
    draw();
  };
  // A slow drift: 30 frames a second look the same as 60 and leave the GPU to whatever shares
  // the screen with it (the hero's 3D booth).
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick);
    if (now - last < 1000 / 30 - 4) return;
    clock += Math.min((now - last) / 1000, 0.1);
    last = now;
    draw();
  };
  const start = () => {
    if (frame || still || !visible || document.hidden) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };

  return renderer.ready.then((ok) => {
    if (!ok) return false;
    resize();
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visible ? start() : stop();
    }).observe(watch);
    document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
    return true;
  });
}
