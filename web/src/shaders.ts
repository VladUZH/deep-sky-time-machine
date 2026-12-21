// GLSL for the sky. All layers share one stereographic projection and one horizon frame.

export const common = /* glsl */ `
uniform mat3 uEq2Hor;     // J2000 equatorial -> horizon (east, north, up)
uniform mat3 uHor2Cam;    // horizon -> camera (right, up, forward)
uniform float uScale;     // 1 / tan(fovH / 4)
uniform float uAspect;    // width / height
uniform sampler2D uSkyline;
const float PI = 3.141592653589793;
const float SKY_MIN = -4.0;   // degrees, skyline texture encoding
const float SKY_RANGE = 30.0;

vec2 project(vec3 c) {
  float k = uScale / max(1.0 + c.z, 1e-4);
  return vec2(c.x * k, c.y * k * uAspect);
}
vec3 skylineLayers(float az) {
  vec3 s = texture2D(uSkyline, vec2(fract(az / (2.0 * PI)), 0.5)).rgb;
  return radians(s * SKY_RANGE + SKY_MIN);
}
float skyline(float az) {
  vec3 l = skylineLayers(az);
  return max(max(l.r, l.g), max(l.b, 0.0));
}
float airmass(float alt) {
  float s = max(sin(alt), 0.0);
  return 1.0 / (s + 0.025 * exp(-11.0 * s));
}
`;

// ---------------------------------------------------------------- stars
/** GLSL that moves a star along an orbit stored as Hermite keyframes in a float texture. */
export const orbitLib = /* glsl */ `
uniform sampler2D uKeys;   // two texels per keyframe: position (pc), velocity (pc/yr), relative to the Sun
uniform float uKeysW;
uniform float uFrames[16]; // keyframe times, years from now
uniform int uNF;
attribute float aBase;     // texel index of this star's first stored keyframe
attribute float aFirst;    // chapter frame index of that keyframe
attribute float aCount;    // number of stored keyframes
vec4 keyAt(float i) {
  float y = floor(i / uKeysW);
  return texelFetch(uKeys, ivec2(int(i - y * uKeysW), int(y)), 0);
}
bool orbitPos(float t, out vec3 p) {
  int k = -1;
  for (int i = 0; i < 15; i++) {
    if (i + 1 >= uNF) break;
    if (t >= uFrames[i] && t <= uFrames[i + 1]) { k = i; break; }
  }
  int f0 = int(aFirst + 0.5);
  if (k < f0 || k + 1 > f0 + int(aCount + 0.5) - 1) return false;
  float j = aBase + 2.0 * float(k - f0);
  vec3 p0 = keyAt(j).xyz, v0 = keyAt(j + 1.0).xyz, p1 = keyAt(j + 2.0).xyz, v1 = keyAt(j + 3.0).xyz;
  float h = uFrames[k + 1] - uFrames[k];
  float s = (t - uFrames[k]) / h, s2 = s * s, s3 = s2 * s;
  p = (2.0 * s3 - 3.0 * s2 + 1.0) * p0 + (s3 - 2.0 * s2 + s) * h * v0
    + (-2.0 * s3 + 3.0 * s2) * p1 + (s3 - s2) * h * v1;
  return true;
}
`;

const LINEAR_POS = `vec3 p = aPos + aVel * uTime;`;
const ORBIT_POS = `vec3 p;
  if (!orbitPos(uT, p)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }`;

function makeStarVert(orbit: boolean) {
  return /* glsl */ `
${common}
${orbit ? orbitLib + "\nuniform float uT;   // years from now\nattribute float aSyn;" : "attribute vec3 aPos;\nattribute vec3 aVel;"}
attribute float aAbs;
attribute vec3 aColor;
attribute float aSeed;
attribute vec4 aEvo;      // leaves main sequence (yr from now), dies (yr from now), magnitude change, -
attribute vec3 aColEvo;   // colour once evolved
attribute vec2 aMC;       // x: -1 plain star, -2 drawn by its Monte Carlo cloud instead, 1 nominal sample, 0 other sample
                          // y: how fast its direction becomes uncertain (rad/yr)
uniform float uCloud;     // 0..1: show uncertainty
uniform float uCloudK;    // samples per cloud
uniform float uMCReady;   // 1 once the clouds for this layer are loaded
uniform vec2 uRes;
uniform float uTime;      // years after J2000
uniform float uClock;     // seconds, for scintillation
uniform float uLim;       // magnitude that maps to brightness 1
uniform float uPx;        // device pixel ratio
uniform float uFade;
uniform float uMaxPoint;
uniform float uMagMin;    // draw only stars fainter than this (hand-over between layers)
uniform float uMagMax;    // ... and brighter than this (real stars only, for orbit layers)
uniform float uLayer;     // per-layer opacity (cross-fades between motion models)
varying vec3 vColor;
varying float vCore;
varying float vSpike;
varying float vHalo;
varying float vAlpha;
const float HALF_STEP = 0.0018;   // just under 0.5 / 255

void main() {
  ${orbit ? ORBIT_POS : LINEAR_POS}
  // Stellar evolution: swell into a giant (redder, usually brighter), then die.
  float tNow = ${orbit ? "uT" : "uTime - 26.0"};
  if (tNow > aEvo.y || (aMC.x < -1.5 && uMCReady > 0.5)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  // Uncertainty. A Monte Carlo cloud shares its star's light among K samples once they visibly separate
  // (before that the nominal sample carries it all, so the star looks exactly as today). Other stars blur.
  float spreadPx = aMC.y * abs(tNow) * uScale * uRes.x * 0.25;
  float blurPx = 0.0;
  float shareMag = 0.0;
  if (aMC.x > -0.5) {
    float w = uCloud * smoothstep(1.5, 8.0, spreadPx);
    float share = aMC.x > 0.5 ? (1.0 - w) + w / uCloudK : w / uCloudK;
    if (share < 1e-4) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    shareMag = -2.5 * log(share) / log(10.0);
  } else {
    blurPx = uCloud * spreadPx;
  }
  float evoS = aEvo.x < 1e11 ? smoothstep(aEvo.x, aEvo.x + max(0.25 * (aEvo.y - aEvo.x), 1.0), tNow) : 0.0;
  float d = max(length(p), 1e-3);
  vec3 h = uEq2Hor * (p / d);
  float alt = asin(clamp(h.z, -1.0, 1.0));
  float az = atan(h.x, h.y);
  vec3 c = uHor2Cam * h;
  if (c.z < -0.35 || alt < skyline(az)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  float mag0 = aAbs + aEvo.z * evoS + 5.0 * log(d / 10.0) / log(10.0) + shareMag;
  if (mag0 < uMagMin${orbit ? " || (aSyn < 0.5 && mag0 > uMagMax)" : ""}) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  float X = airmass(alt);
  float mag = mag0 + 0.2 * (X - 1.0);
  mag = max(mag, -8.0);
  float b = pow(10.0, -0.4 * (mag - uLim));
  if (b < 0.015) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  float core = uPx * (1.05 + 0.82 * pow(b, 0.32));
  float spread = mix(2.4, 6.0, smoothstep(40.0, 2500.0, b));
  float size = min(core * spread, uMaxPoint);
  // An uncertain position spreads the star's light over a larger, fainter disc.
  float coreB = max(core, blurPx);
  float dimB = (core * core) / (coreB * coreB);
  size = min(max(size, coreB * 2.6), uMaxPoint);
  core = coreB;
  vHalo = smoothstep(8.0, 400.0, b);
  vSpike = smoothstep(250.0, 4000.0, b);

  float horizon = clamp((X - 1.0) / 8.0, 0.0, 1.0);
  float tw = 1.0 + (0.05 + 0.3 * horizon) * sin(uClock * (5.0 + aSeed * 11.0) + aSeed * 91.0)
                                         * sin(uClock * (2.3 + aSeed * 4.0) + aSeed * 17.0);
  vAlpha = min(1.0, pow(b, 0.95)) * tw * uFade * uLayer * dimB;
  // The canvas holds 8 bits per channel and stars are added to it: a star whose brightest pixel adds less than
  // half a step (0.5 / 255) changes nothing. Deep in time, blur spreads tens of thousands of faint stars that
  // thin, each over a disc up to 160 px wide; they used to be rasterised in full for no visible result.
  if (vAlpha * (1.0 + 0.4 * vHalo + 1.1 * vSpike) < HALF_STEP) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  // For the same reason a blurred disc is only drawn out to where it still adds half a step (stars with a
  // halo or spikes keep their full size: those reach further than the core).
  if (vHalo <= 0.0 && vSpike <= 0.0) size = min(size, core * 0.884 * sqrt(log(vAlpha / HALF_STEP)) + 2.0);
  vCore = core / size;
  vColor = mix(aColor, aColEvo, evoS) * mix(vec3(1.0), vec3(1.0, 0.72, 0.52), horizon);

  gl_Position = vec4(project(c), 0.0, 1.0);
  gl_PointSize = size;
}
`;
}

export const starVert = makeStarVert(false);
export const orbitStarVert = makeStarVert(true);

export const starFrag = /* glsl */ `
varying vec3 vColor;
varying float vCore;
varying float vSpike;
varying float vHalo;
varying float vAlpha;
void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;
  float rc = r / vCore;
  float core = exp(-rc * rc * 2.0);
  // Most stars have neither halo nor spikes: skip that maths for them.
  float halo = 0.0, spikes = 0.0;
  if (vHalo > 0.001) halo = vHalo * (0.30 * exp(-r * r * 9.0) + 0.10 * exp(-r * 4.0));
  if (vSpike > 0.001) {
    vec2 a = 1.0 - abs(uv);
    spikes = vSpike * 0.55 * (exp(-abs(uv.y) * 90.0) * a.x * a.x * a.x + exp(-abs(uv.x) * 90.0) * a.y * a.y * a.y);
  }
  float edge = 1.0 - smoothstep(0.8, 1.0, r);
  float I = (core + halo + spikes) * edge;
  vec3 col = mix(vColor, vec3(1.0), clamp(core * core * 0.7, 0.0, 1.0));
  gl_FragColor = vec4(col * I * vAlpha, 1.0);
}
`;

// ---------------------------------------------------------------- lines (screen-space quads)
export const lineVert = /* glsl */ `
${common}
attribute vec3 aA;
attribute vec3 aVA;
attribute vec3 aB;
attribute vec3 aVB;
attribute float aRest;
attribute float aF;
attribute float aFo;
attribute float aSide;
attribute float aCon;
attribute float aAbsA;
attribute float aAbsB;
attribute float aDeathA;  // years from now
attribute float aDeathB;
uniform float uConAlpha[96];
uniform float uTime;
uniform vec2 uRes;        // drawing buffer size, px
uniform float uWidth;     // px, including antialias padding
uniform float uGap;       // radians kept clear around each star
uniform float uAlpha;
uniform vec3 uColor;
uniform vec3 uWarn;
uniform float uTear;      // 1 = fade lines as they stretch
varying float vAcross;
varying float vAlpha;
varying vec3 vColor;
varying float vOcc;

vec3 along(vec3 dA, vec3 dB, float ang, float f) {
  float g = clamp(uGap / max(ang, 1e-5), 0.0, 0.45);
  return normalize(mix(dA, dB, g + f * (1.0 - 2.0 * g)));
}

void main() {
  vec3 pA = aA + aVA * uTime;
  vec3 pB = aB + aVB * uTime;
  vec3 dA = normalize(pA);
  vec3 dB = normalize(pB);
  // Lines between bright stars stay crisp; lines to faint stars are a whisper.
  float magA = aAbsA + 5.0 * log(max(length(pA), 1e-3) / 10.0) / log(10.0);
  float magB = aAbsB + 5.0 * log(max(length(pB), 1e-3) / 10.0) / log(10.0);
  float lum = mix(0.25, 1.0, smoothstep(5.2, 2.2, max(magA, magB)));
  float ang = acos(clamp(dot(dA, dB), -1.0, 1.0));
  float stretch = ang / max(aRest, 1e-5);

  vec3 h0 = uEq2Hor * along(dA, dB, ang, aF);
  vec3 h1 = uEq2Hor * along(dA, dB, ang, aFo);
  vec3 c0 = uHor2Cam * h0;
  vec3 c1 = uHor2Cam * h1;
  if (c0.z < -0.3 || c1.z < -0.3) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 s0 = project(c0);
  vec2 s1 = project(c1);
  vec2 P0 = s0 * uRes * 0.5;
  vec2 P1 = s1 * uRes * 0.5;
  vec2 dir = aFo > aF ? P1 - P0 : P0 - P1;
  dir = length(dir) > 1e-4 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  vec2 P = P0 + n * aSide * uWidth * 0.5;
  gl_Position = vec4(P / (uRes * 0.5), 0.0, 1.0);

  float alt = asin(clamp(h0.z, -1.0, 1.0));
  vOcc = alt - skyline(atan(h0.x, h0.y));
  float deform = max(stretch, 1.0 / max(stretch, 1e-3));
  float grown = abs(ang - aRest);
  float tear = mix(1.0, (1.0 - smoothstep(1.25, 1.9, deform)) * (1.0 - smoothstep(0.09, 0.2, grown)), uTear);
  float tooLong = 1.0 - smoothstep(0.32, 0.5, ang);
  float horizon = clamp((airmass(alt) - 1.0) / 10.0, 0.0, 1.0);
  float conA = aCon < 0.0 ? 1.0 : uConAlpha[int(aCon + 0.5)];
  float alive = (uTime - 26.0) < min(aDeathA, aDeathB) ? 1.0 : 0.0;
  vAlpha = uAlpha * tear * tooLong * conA * lum * alive * (1.0 - 0.6 * horizon);
  float warn = uTear * smoothstep(1.06, 1.7, deform);
  vColor = mix(uColor, uWarn, warn);
  vAcross = aSide;
}
`;

export const lineFrag = /* glsl */ `
uniform float uWidth;
varying float vAcross;
varying float vAlpha;
varying vec3 vColor;
varying float vOcc;
void main() {
  if (vOcc < 0.0) discard;
  float a = clamp((1.0 - abs(vAcross)) * uWidth * 0.5, 0.0, 1.0);
  gl_FragColor = vec4(vColor * a * vAlpha, 1.0);
}
`;

// ---------------------------------------------------------------- noise and the Milky Way model
const noise = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x),
                 mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x),
                 mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}

`;

const milkyWayModel = /* glsl */ `
float blob(vec3 g, float l, float b, float size) {
  vec3 c = vec3(cos(radians(b)) * cos(radians(l)), cos(radians(b)) * sin(radians(l)), sin(radians(b)));
  float d = acos(clamp(dot(g, c), -1.0, 1.0));
  return exp(-d * d / (2.0 * radians(size) * radians(size)));
}

vec3 milkyWay(vec3 g) {
  float l = atan(g.y, g.x);
  float b = asin(clamp(g.z, -1.0, 1.0));
  float l2 = l * l;

  vec3 w = vec3(fbm(g * 2.2), fbm(g * 2.2 + 7.3), fbm(g * 2.2 + 13.1));
  vec3 q = g * 5.0 + (w - 0.5) * 1.6;

  float width = mix(0.085, 0.2, exp(-l2 / 1.1));
  float disk = exp(-pow(abs(b) / width, 1.25));
  float bulge = exp(-(l2 / 0.22 + b * b / 0.045));
  float halo = exp(-pow(abs(b) / 0.5, 1.5)) * 0.10;
  float I = disk * (0.32 + 0.68 * exp(-l2 / 2.2)) + 0.55 * bulge + halo;

  float clumps = smoothstep(0.25, 0.8, fbm(q));
  I *= 0.3 + 1.2 * clumps;
  // Granular texture of unresolved star clouds.
  float grain = vnoise(g * 160.0) * 0.6 + vnoise(g * 420.0) * 0.4;
  I *= 0.62 + 0.75 * grain;

  // The Great Rift and dust lanes along the plane.
  float laneB = b + 0.012 + 0.025 * sin(l * 2.7) + 0.04 * (w.x - 0.5);
  float lane = exp(-pow(laneB / (0.03 + 0.03 * w.y), 2.0));
  float rift = lane * smoothstep(1.7, 0.2, abs(l - 0.35)) * smoothstep(0.35, 0.65, fbm(q * 1.7 + 4.0));
  float fil = exp(-pow(b / 0.16, 2.0)) * smoothstep(0.5, 0.75, fbm(q * 3.1 + 11.0));
  float coalsack = blob(g, 301.0, -1.0, 2.6);
  float ophDust = blob(g, 0.0, 12.0, 6.0) * smoothstep(0.45, 0.7, fbm(q * 2.0));
  float dust = clamp(0.9 * rift + 0.55 * fil + 0.8 * coalsack + 0.5 * ophDust, 0.0, 0.95);
  I *= 1.0 - dust;

  vec3 cool = vec3(0.62, 0.70, 1.0);
  vec3 warm = vec3(1.0, 0.85, 0.70);
  vec3 col = mix(cool, warm, clamp(bulge * 1.6 + 0.35 * exp(-l2 / 1.5), 0.0, 1.0)) * I;

  // Emission nebulae (H-alpha), placed at their real galactic coordinates.
  float neb = blob(g, 287.6, -0.6, 2.5) + blob(g, 85.0, -1.0, 3.5) * 0.8 + blob(g, 6.0, -1.2, 1.6)
            + blob(g, 16.0, 0.8, 1.6) * 0.7 + blob(g, 134.0, 1.0, 2.2) * 0.5 + blob(g, 206.0, -2.0, 1.4) * 0.5
            + blob(g, 160.0, -12.0, 1.8) * 0.4 + blob(g, 209.0, -19.0, 7.0) * 0.35 + blob(g, 263.0, -7.0, 13.0) * 0.25;
  neb *= 0.45 + 0.9 * smoothstep(0.3, 0.8, fbm(q * 2.4 + 2.0));
  col += vec3(1.0, 0.30, 0.42) * neb * 0.55 * (1.0 - dust * 0.7);
  // Rho Ophiuchi: gold and blue reflection.
  col += vec3(1.0, 0.75, 0.35) * blob(g, 353.0, 17.0, 2.5) * 0.25 + vec3(0.4, 0.55, 1.0) * blob(g, 354.5, 19.5, 1.5) * 0.2;

  return col;
}

`;

/** Renders the (static) Milky Way once into a galactic plate carrée texture. */
export const bakeFrag = /* glsl */ `
const float PI = 3.141592653589793;
uniform float uGain;
uniform vec4 uTile; // x, y offset and w, h size of this tile in texture space (0..1)
varying vec2 vNdc;
${noise}
${milkyWayModel}
void main() {
  vec2 uv = uTile.xy + (vNdc * 0.5 + 0.5) * uTile.zw;
  float l = uv.x * 2.0 * PI;
  float b = (uv.y - 0.5) * PI;
  vec3 g = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
  vec3 mw = milkyWay(g) * uGain;
  vec3 x = mw / (1.0 + mw);                   // bounded, invertible
  gl_FragColor = vec4(sqrt(x), 1.0);
}
`;

// ---------------------------------------------------------------- sky, Milky Way, terrain
export const bgVert = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const bgFrag = /* glsl */ `
${common}
uniform float uMilkyWay;
uniform sampler2D uMilkyWayTex;   // baked once at load, galactic plate carrée
uniform float uLgc;    // how far the Galactic centre has swung in longitude as the Sun orbits (rad)
uniform float uFlash;  // a bright supernova lights up the whole sky
uniform float uBshift; // apparent shift of the band as the Sun rises above or sinks below the disk (rad)
uniform float uFade;
uniform float uGlowAz;
uniform float uClock;
varying vec2 vNdc;

const mat3 EQ2GAL = mat3(
  -0.0548755604, 0.4941094279, -0.8676661490,
  -0.8734370902, -0.4448296300, -0.1980763734,
  -0.4838350155, 0.7469822445, 0.4559837762);   // column-major: rows of the IAU matrix

${noise}float extra(vec3 g, float l, float b, float size) {
  vec3 c = vec3(cos(radians(b)) * cos(radians(l)), cos(radians(b)) * sin(radians(l)), sin(radians(b)));
  float cd = dot(g, c);
  // Seven widths out the glow is below 1e-10, too small to alter the sum it is added to: skip the maths there.
  if (cd < cos(radians(size) * 7.0)) return 0.0;
  float d = acos(clamp(cd, -1.0, 1.0));
  return exp(-d * d / (2.0 * radians(size) * radians(size)));
}

vec3 skyColor(float alt, float az) {
  float a = max(alt, 0.0);
  vec3 zen = vec3(0.006, 0.010, 0.032);
  vec3 mid = vec3(0.020, 0.030, 0.082);
  vec3 hor = vec3(0.085, 0.092, 0.205);
  vec3 col = mix(hor, mid, smoothstep(0.0, 0.32, a));
  col = mix(col, zen, smoothstep(0.22, 1.25, a));
  float dAz = acos(clamp(cos(az - uGlowAz), -1.0, 1.0));
  float glow = exp(-a / 0.045) * (0.25 + 0.75 * exp(-dAz * dAz / 0.5));
  col += vec3(0.42, 0.24, 0.17) * glow * 0.42;
  col += vec3(0.10, 0.06, 0.16) * exp(-a / 0.16) * 0.45;
  return col;
}

void main() {
  vec2 q = vec2(vNdc.x / uScale, vNdc.y / (uScale * uAspect));
  float rho = length(q);
  float psi = 2.0 * atan(rho);
  vec3 c = vec3(rho > 0.0 ? q / rho * sin(psi) : vec2(0.0), cos(psi));
  vec3 h = transpose(uHor2Cam) * c;
  float alt = asin(clamp(h.z, -1.0, 1.0));
  float az = atan(h.x, h.y);

  vec3 sky = skyColor(alt, az);
  if (uMilkyWay > 0.0 && alt > -0.1) {
    vec3 eq = transpose(uEq2Hor) * h;
    vec3 g = EQ2GAL * eq;
    float ext = exp(-0.28 * (airmass(alt) - 1.0));
    vec2 uv = vec2(fract((atan(g.y, g.x) - uLgc) / (2.0 * PI)),
                   clamp((asin(clamp(g.z, -1.0, 1.0)) - uBshift) / PI + 0.5, 0.0, 1.0));
    vec3 enc = texture2D(uMilkyWayTex, uv).rgb;
    vec3 x = enc * enc;                       // sqrt-encoded for 8-bit precision
    vec3 mw = x / max(1.0 - x, 1e-3) * uMilkyWay * ext;
    // Galaxies beyond the Milky Way do not swing round with the Sun's orbit: they stay put.
    float lmc = extra(g, 280.5, -32.9, 3.2);
    float vn = lmc > 0.0 ? vnoise(g * 30.0) : 0.0;   // texture of the Large Magellanic Cloud, needed only on it
    mw += (vec3(0.85, 0.85, 1.0) * (lmc * (0.6 + 0.5 * vn) * 0.55 + extra(g, 302.8, -44.3, 1.6) * 0.38)
         + vec3(1.0, 0.92, 0.8) * extra(g, 121.2, -21.6, 0.9) * 0.22) * 0.42 * uMilkyWay * ext;
    sky += mw / (1.0 + mw * 2.2);   // soft shoulder: bright regions glow instead of clipping
  }

  sky += vec3(0.10, 0.13, 0.20) * uFlash * (0.4 + 0.6 * smoothstep(-0.05, 0.5, alt));

  // Terrain: three silhouette layers with atmospheric perspective.
  vec3 L = skylineLayers(az);
  float px = max(fwidth(alt), 1e-5);
  vec3 hor = vec3(0.085, 0.092, 0.205);
  vec3 nearCol = vec3(0.006, 0.007, 0.012);
  float nearTop = max(L.b, 0.0);

  vec3 col = sky;
  // The far and middle ridges, with their rock texture and horizon tint, exist only below their crest lines:
  // open sky (most of the picture) skips all of it.
  if (alt - max(L.r, L.g) < px) {
    float dAz = acos(clamp(cos(az - uGlowAz), -1.0, 1.0));
    vec3 glowTint = vec3(0.42, 0.24, 0.17) * (0.25 + 0.75 * exp(-dAz * dAz / 0.5));
    vec3 farCol = hor * 0.42 + glowTint * 0.10;
    vec3 midCol = hor * 0.16 + glowTint * 0.03;
    float n = vnoise(vec3(az * 60.0, alt * 60.0, 0.0)) * 0.5 + vnoise(vec3(az * 240.0, alt * 240.0, 3.0)) * 0.5;
    farCol *= 0.9 + 0.2 * n;
    midCol *= 0.85 + 0.3 * n;
    col = mix(col, farCol, smoothstep(px, -px, alt - L.r));
    col = mix(col, midCol, smoothstep(px, -px, alt - L.g));
  }
  float rim = exp(-max(nearTop - alt, 0.0) / 0.003) * 0.6;
  col = mix(col, nearCol + hor * rim * 0.25, smoothstep(px, -px, alt - nearTop));

  // Gentle vignette and dithering against banding.
  float vig = 1.0 - 0.28 * smoothstep(0.6, 1.6, length(vNdc * vec2(1.0, 0.85)));
  col *= vig;
  // Dithering against banding, plus a fine static film grain (used to be a full-screen blended overlay).
  col += (hash13(vec3(gl_FragCoord.xy, uClock)) - 0.5) / 255.0;
  col *= 0.985 + 0.03 * hash13(vec3(floor(gl_FragCoord.xy * 0.5), 7.0));
  gl_FragColor = vec4(col * uFade, 1.0);
}
`;

// ---------------------------------------------------------------- motion trails
// Each moving star drags a short fading tail: where it was over the last moment of playback.
export const trailVert = /* glsl */ `
#define TNOW (uTime - 26.0)
${common}
attribute vec3 aPos;
attribute vec3 aVel;
attribute float aAbs;
attribute vec3 aColor;
attribute float aF;      // 0 at the star, 1 at the end of the tail
attribute float aFo;
attribute float aSide;
attribute float aDeath;  // years from now
uniform float uTime;
uniform float uSpan;     // years covered by the tail
uniform vec2 uRes;
uniform float uWidth;
uniform float uAlpha;
uniform float uLim;      // stars fainter than this leave no trail (comparing: only the stars you can follow)
uniform float uTaper;    // 1: tails fade away from the star; 0: the whole path stays visible (comparing)
varying float vAcross;
varying float vAlpha;
varying vec3 vColor;
varying float vOcc;

vec3 dirAt(float f) { return normalize(aPos + aVel * (uTime - f * uSpan)); }

void main() {
  vec3 h0 = uEq2Hor * dirAt(aF);
  vec3 h1 = uEq2Hor * dirAt(aFo);
  vec3 c0 = uHor2Cam * h0;
  vec3 c1 = uHor2Cam * h1;
  if (c0.z < -0.3 || c1.z < -0.3 || uAlpha < 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 P0 = project(c0) * uRes * 0.5;
  vec2 P1 = project(c1) * uRes * 0.5;
  vec2 dir = aFo > aF ? P1 - P0 : P0 - P1;
  dir = length(dir) > 1e-4 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  // Taper: full width at the star, a hairline at the end.
  float w = uWidth * mix(1.0, 0.35, aF);
  gl_Position = vec4((P0 + n * aSide * w * 0.5) / (uRes * 0.5), 0.0, 1.0);

  vec3 p = aPos + aVel * uTime;
  float mag = aAbs + 5.0 * log(max(length(p), 1e-3) / 10.0) / log(10.0);
  // Bright stars leave clear tracks; faint ones only a hint, so the sky does not look like rain.
  float b = pow(10.0, -0.4 * (mag - 3.2));
  float alt = asin(clamp(h0.z, -1.0, 1.0));
  vOcc = alt - skyline(atan(h0.x, h0.y));
  float along = mix(0.55 + 0.45 * (1.0 - aF), pow(1.0 - aF, 1.6), uTaper);
  vAlpha = uAlpha * along * clamp(pow(b, 0.6), 0.08, 1.0) * smoothstep(uLim + 0.4, uLim - 0.4, mag) * (TNOW < aDeath ? 1.0 : 0.0);
  vColor = mix(aColor, vec3(0.75, 0.85, 1.0), 0.4);
  vAcross = aSide;
}
`;

/** Trails for stars on integrated orbits (deep time). */
export const orbitTrailVert = trailVert
  .replace("attribute vec3 aPos;\nattribute vec3 aVel;", orbitLib + "\nuniform float uT;")
  .replace(
    "vec3 dirAt(float f) { return normalize(aPos + aVel * (uTime - f * uSpan)); }",
    `bool inWindow = true;
vec3 dirAt(float f) {
  vec3 q;
  if (!orbitPos(uT - f * uSpan, q)) { inWindow = false; return vec3(0.0, 0.0, 1.0); }
  return normalize(q);
}`,
  )
  .replace("if (c0.z < -0.3 || c1.z < -0.3 || uAlpha < 0.002) {", "if (!inWindow || c0.z < -0.3 || c1.z < -0.3 || uAlpha < 0.002) {")
  .replace("vec3 p = aPos + aVel * uTime;", "vec3 p;\n  orbitPos(uT, p);")
  .replace("#define TNOW (uTime - 26.0)", "#define TNOW uT");
