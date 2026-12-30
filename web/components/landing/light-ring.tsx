"use client";

import { useEffect, useRef, type RefObject } from "react";
import { prefersCalm } from "@/lib/motion";

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

/**
 * Strands of light around an opening, in the logo's colours: pink on one side,
 * green on the other, with the dark between them. `r` is 1 at the edge of the
 * opening; `level` follows the ring but flares along the long axis, so the
 * light pools into two bright lobes. The colours change over where the ring is
 * dimmest, so they never mix to grey.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 res, hole, drift;
uniform float t, port, ratio, intro, fade;
const vec3 room=vec3(.0196);
float hash(vec3 p){p=fract(p*.3183+vec3(.1,.2,.3));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
void main(){
  vec2 px=(gl_FragCoord.xy-.5*res)/ratio;
  vec2 q=(px-drift)/hole;
  if(port>.5) q=vec2(-q.y,q.x);
  float r=length(q);
  if(r<.8){gl_FragColor=vec4(room,1.);return;}
  vec2 dir=q/r;
  float side=pow(abs(dir.x),2.4);
  float level=(r-1.)/(.5+1.25*side);
  float bend=noise(vec3(dir*1.7,t*.09))-.5;
  float broad=noise(vec3(dir*1.3+bend,level*7.-t*.16));
  float fine=noise(vec3(dir*2.1+bend*.6,level*44.+bend*14.-t*.35));
  float thread=noise(vec3(dir*3.,level*110.+bend*22.));
  float strands=.2+.5*smoothstep(.25,.75,broad)+.75*smoothstep(.35,.8,fine)+.4*smoothstep(.4,.85,thread);
  float edge=smoothstep(-.1,.3,r-1.+bend*.09);
  float glow=edge*exp(-max(level,0.)*1.15)*(.5+1.05*side)*strands;
  float rise=abs(px.y)/(.5*res.y/ratio);
  glow*=1.-mix(.84,.7,port)*smoothstep(mix(.42,.74,port),mix(.88,.98,port),rise);
  vec2 cell=fract(px/5.)-.5;
  float dots=ratio<.95?.6:smoothstep(.46,.2,length(cell));
  glow*=mix(1.,.62+.62*dots,smoothstep(.1,.55,glow));
  glow*=intro;
  float green=smoothstep(-.16,.16,dir.x+bend*.12);
  glow*=1.-.5*(1.-smoothstep(0.,.22,abs(dir.x)));
  vec3 deep=mix(vec3(.36,.03,.38),vec3(.09,.24,.02),green);
  vec3 brand=mix(vec3(.93,.13,.93),vec3(.42,.78,.10),green);
  vec3 pale=mix(vec3(1.,.88,1.),vec3(.95,1.,.84),green);
  vec3 light=mix(deep,brand,smoothstep(0.,.42,glow));
  light=mix(light,pale,.8*smoothstep(.72,1.6,glow));
  vec3 colour=room+light*min(glow*1.3,1.);
  gl_FragColor=vec4(mix(colour,room,fade),1.);
}`;

/**
 * The first screen's ring of light. `dive` (0–1) is written by the scroll
 * handler: the opening widens past the screen as you scroll into it. Plain
 * WebGL, so the first thing on the page waits for no library. The CSS ring
 * behind it shows before the first frame and to anyone saving data.
 */
export function LightRing({ dive }: { dive: RefObject<number> }) {
  const ref = useRef<HTMLCanvasElement>(null), poster = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!canvas || saving) return;
    const still = prefersCalm();
    const gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!gl) return;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
    const at = Object.fromEntries(["res", "hole", "drift", "t", "port", "ratio", "intro", "fade"].map((name) => [name, gl.getUniformLocation(program, name)]));

    let width = 0, height = 0, ratio = 1, quality = 1;
    const measure = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      ratio = Math.min(window.devicePixelRatio || 1, width < 768 ? 1.25 : 1.5) * quality;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    const pointer = { x: 0, y: 0, atX: 0, atY: 0 };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || still) return;
      pointer.x = (event.clientX / window.innerWidth - 0.5) * -26;
      pointer.y = (event.clientY / window.innerHeight - 0.5) * 26;
    };

    let frame = 0, visible = true, began = 0, last = 0, slow = 0;
    const draw = (now: number) => {
      frame = 0;
      began ||= now;
      // A device that can't keep up gets a softer picture, not a stuttering one.
      if (last && now - last > 30 && now - last < 200) slow++;
      else slow = Math.max(0, slow - 1);
      last = now;
      if (slow > 24 && quality > 0.5) { quality *= 0.72; slow = 0; measure(); }
      const age = still ? 9 : (now - began) / 1000;
      const intro = 1 - Math.pow(1 - Math.min(1, age / 1.8), 3);
      const depth = still ? 0 : dive.current;
      const grow = (0.72 + 0.28 * intro) * (1 + 2.3 * Math.pow(depth, 1.35));
      const portrait = height > width;
      const [holeX, holeY] = portrait
        ? [Math.max(width * 0.6, 214), Math.min(height * 0.36, 330)]
        : [Math.max(height * 0.43, 330), Math.max(height * 0.43, 270)];
      pointer.atX += (pointer.x - pointer.atX) * 0.05;
      pointer.atY += (pointer.y - pointer.atY) * 0.05;
      gl.uniform2f(at.res, canvas.width, canvas.height);
      gl.uniform2f(at.hole, holeX * grow, holeY * grow);
      gl.uniform2f(at.drift, pointer.atX, pointer.atY);
      gl.uniform1f(at.t, age);
      gl.uniform1f(at.port, portrait ? 1 : 0);
      gl.uniform1f(at.ratio, ratio);
      gl.uniform1f(at.intro, intro);
      gl.uniform1f(at.fade, Math.min(1, Math.max(0, (depth - 0.8) / 0.2)));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.style.opacity = "1";
      if (age > 0.9 && poster.current) poster.current.style.opacity = "0";
      if (visible && !still) frame = requestAnimationFrame(draw);
    };
    const run = () => { last = 0; if (!frame) frame = requestAnimationFrame(draw); };
    const size = new ResizeObserver(() => { measure(); run(); });
    size.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) run(); });
    seen.observe(canvas);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      seen.disconnect();
      window.removeEventListener("pointermove", onMove);
      gl.deleteProgram(program);
    };
  }, [dive]);

  return <div aria-hidden="true" className="rs-ring"><div ref={poster} className="rs-ring-still" /><canvas ref={ref} /></div>;
}
