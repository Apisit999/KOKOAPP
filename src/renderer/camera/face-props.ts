// AR face props: hats, ears, glasses, a moustache and a bow tie that follow each guest's face, live on the camera screen and in the saved photo.
// Pure parts here (catalogue, where a prop goes on a face, settings check) so they are tested; the face model and drawing are in face-tracking.ts.
// The art is drawn for this program (plain SVG), so there is nothing to license.

/** One face from the face model: 478 points, x and y as 0..1 of the picture. */
export type FacePoint = { x: number; y: number };
export type PropAnchor = 'eyes' | 'head' | 'nose' | 'chin';
export type FacePropId = 'crown' | 'party-hat' | 'bunny-ears' | 'cat-ears' | 'sunglasses' | 'heart-glasses' | 'moustache' | 'bow-tie';
type PropDef = {
  id: FacePropId; name: [string, string]; anchor: PropAnchor;
  /** Prop width as a share of the face width (cheek to cheek). */
  width: number;
  /** Move along the face's "up" direction, in prop heights (0.5 = the prop's bottom edge sits on the anchor). 'head' = top of the head, worked out above the forehead point. */
  lift: number;
  /** SVG art; its width/height attributes give the shape. */
  svg: string;
};

const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

export const FACE_PROPS: readonly PropDef[] = [
  { id: 'crown', name: ['มงกุฎ', 'Crown'], anchor: 'head', width: 1.0, lift: 0.3, svg: svg(200, 120,
    '<path d="M14 112 L8 34 L52 72 L100 10 L148 72 L192 34 L186 112 Z" fill="#f4c542" stroke="#a87312" stroke-width="6" stroke-linejoin="round"/>' +
    '<rect x="14" y="94" width="172" height="20" rx="4" fill="#e0a81f" stroke="#a87312" stroke-width="5"/>' +
    '<circle cx="100" cy="66" r="11" fill="#e63b5a" stroke="#8a1f33" stroke-width="3"/><circle cx="52" cy="84" r="8" fill="#3b8fe6" stroke="#1f4f8a" stroke-width="3"/><circle cx="148" cy="84" r="8" fill="#3bc47a" stroke="#1f7a47" stroke-width="3"/>' +
    '<circle cx="8" cy="32" r="7" fill="#fff3c4"/><circle cx="100" cy="9" r="8" fill="#fff3c4"/><circle cx="192" cy="32" r="7" fill="#fff3c4"/>') },
  { id: 'party-hat', name: ['หมวกปาร์ตี้', 'Party hat'], anchor: 'head', width: 0.66, lift: 0.36, svg: svg(160, 210,
    '<defs><clipPath id="c"><path d="M80 22 L150 196 Q80 214 10 196 Z"/></clipPath></defs>' +
    '<path d="M80 22 L150 196 Q80 214 10 196 Z" fill="#7b5cff"/>' +
    '<g clip-path="url(#c)" stroke="#ffd23f" stroke-width="16"><path d="M-20 80 L180 150"/><path d="M-20 150 L180 220"/><path d="M-20 10 L180 80"/></g>' +
    '<path d="M80 22 L150 196 Q80 214 10 196 Z" fill="none" stroke="#3d2a99" stroke-width="5" stroke-linejoin="round"/>' +
    '<circle cx="80" cy="20" r="17" fill="#ff5fa2" stroke="#b02a68" stroke-width="4"/>') },
  { id: 'bunny-ears', name: ['หูกระต่าย', 'Bunny ears'], anchor: 'head', width: 1.05, lift: 0.4, svg: svg(220, 200,
    '<g stroke="#d9cfd3" stroke-width="5"><ellipse cx="62" cy="98" rx="34" ry="92" transform="rotate(-12 62 98)" fill="#ffffff"/><ellipse cx="158" cy="98" rx="34" ry="92" transform="rotate(12 158 98)" fill="#ffffff"/></g>' +
    '<ellipse cx="62" cy="104" rx="17" ry="68" transform="rotate(-12 62 104)" fill="#ffb3c8"/><ellipse cx="158" cy="104" rx="17" ry="68" transform="rotate(12 158 104)" fill="#ffb3c8"/>') },
  { id: 'cat-ears', name: ['หูแมว', 'Cat ears'], anchor: 'head', width: 1.1, lift: 0.22, svg: svg(220, 110,
    '<g stroke="#2b2b2b" stroke-width="6" stroke-linejoin="round"><path d="M14 104 L34 8 L96 80 Z" fill="#3a3a3a"/><path d="M206 104 L186 8 L124 80 Z" fill="#3a3a3a"/></g>' +
    '<path d="M32 86 L42 34 L76 74 Z" fill="#ff9fbd"/><path d="M188 86 L178 34 L144 74 Z" fill="#ff9fbd"/>') },
  { id: 'sunglasses', name: ['แว่นดำ', 'Sunglasses'], anchor: 'eyes', width: 1.08, lift: 0.05, svg: svg(220, 78,
    '<path d="M6 16 H214" stroke="#111" stroke-width="10" stroke-linecap="round"/>' +
    '<path d="M14 14 H100 Q102 70 58 72 Q16 70 14 14 Z" fill="#141414" stroke="#000" stroke-width="5"/><path d="M120 14 H206 Q204 70 162 72 Q118 70 120 14 Z" fill="#141414" stroke="#000" stroke-width="5"/>' +
    '<path d="M28 24 L50 24 L34 44 Z" fill="#ffffff" opacity=".35"/><path d="M134 24 L156 24 L140 44 Z" fill="#ffffff" opacity=".35"/>') },
  { id: 'heart-glasses', name: ['แว่นหัวใจ', 'Heart glasses'], anchor: 'eyes', width: 1.05, lift: 0.08, svg: svg(220, 92,
    '<path d="M98 38 Q110 30 122 38" fill="none" stroke="#c2185b" stroke-width="7" stroke-linecap="round"/>' +
    '<g fill="#ff3d7f" fill-opacity=".85" stroke="#c2185b" stroke-width="6" stroke-linejoin="round"><path d="M56 86 L16 46 Q0 26 16 12 Q36 -2 56 22 Q76 -2 96 12 Q112 26 96 46 Z"/><path d="M164 86 L124 46 Q108 26 124 12 Q144 -2 164 22 Q184 -2 204 12 Q220 26 204 46 Z"/></g>' +
    '<ellipse cx="34" cy="26" rx="10" ry="6" fill="#fff" opacity=".55"/><ellipse cx="142" cy="26" rx="10" ry="6" fill="#fff" opacity=".55"/>') },
  { id: 'moustache', name: ['หนวด', 'Moustache'], anchor: 'nose', width: 0.5, lift: 0, svg: svg(200, 70,
    '<path d="M100 22 C 84 4, 58 6, 44 22 C 32 36, 16 40, 4 30 C 10 54, 40 66, 66 56 C 82 50, 94 40, 100 34 C 106 40, 118 50, 134 56 C 160 66, 190 54, 196 30 C 184 40, 168 36, 156 22 C 142 6, 116 4, 100 22 Z" fill="#4a2c17" stroke="#2a180b" stroke-width="4" stroke-linejoin="round"/>') },
  { id: 'bow-tie', name: ['หูกระต่ายผูกคอ', 'Bow tie'], anchor: 'chin', width: 0.55, lift: -0.95, svg: svg(160, 80,
    '<g stroke="#7a0f1d" stroke-width="5" stroke-linejoin="round"><path d="M80 40 L10 6 Q2 40 10 74 Z" fill="#d7263d"/><path d="M80 40 L150 6 Q158 40 150 74 Z" fill="#d7263d"/><rect x="64" y="24" width="32" height="32" rx="8" fill="#b51d31"/></g>' +
    '<circle cx="36" cy="28" r="5" fill="#fff" opacity=".7"/><circle cx="40" cy="52" r="5" fill="#fff" opacity=".7"/><circle cx="124" cy="28" r="5" fill="#fff" opacity=".7"/><circle cx="120" cy="52" r="5" fill="#fff" opacity=".7"/>') },
];

/** Most props on one template; more would cover the faces. */
export const MAX_FACE_PROPS = 3;
const IDS = new Set<string>(FACE_PROPS.map(prop => prop.id));
export const facePropById = (id: string) => FACE_PROPS.find(prop => prop.id === id);

/** Saved template setting -> a clean list (known props, no repeats, at most MAX_FACE_PROPS), or undefined when there is none. */
export function cleanFaceProps(value: unknown): FacePropId[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = [...new Set(value.filter((id): id is FacePropId => typeof id === 'string' && IDS.has(id)))].slice(0, MAX_FACE_PROPS);
  return list.length ? list : undefined;
}

/** Shape of an SVG prop, from its width/height attributes. */
export function propAspect(prop: PropDef): number {
  const match = /width="(\d+)" height="(\d+)"/.exec(prop.svg);
  return match ? Number(match[2]) / Number(match[1]) : 1;
}

// Face model point numbers (MediaPipe face mesh).
const HEAD_ABOVE_FOREHEAD = 0.2;
const EYE_OUTER_A = 33, EYE_OUTER_B = 263, CHEEK_A = 234, CHEEK_B = 454, FOREHEAD = 10, UNDER_NOSE = 2, LIP_TOP = 0, CHIN = 152;

/** Where to draw one prop on one face, in pixels: centre, size and turn (radians), so tilted heads get tilted props. */
export function placeProp(face: readonly FacePoint[], prop: PropDef, imageWidth: number, imageHeight: number) {
  const px = (i: number) => ({ x: face[i].x * imageWidth, y: face[i].y * imageHeight });
  const a = px(EYE_OUTER_A), b = px(EYE_OUTER_B);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const up = { x: Math.sin(angle), y: -Math.cos(angle) };
  const c1 = px(CHEEK_A), c2 = px(CHEEK_B);
  const faceWidth = Math.hypot(c2.x - c1.x, c2.y - c1.y);
  const width = faceWidth * prop.width, height = width * propAspect(prop);
  const mid = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  // The face model stops at the upper forehead; the top of the head is about a fifth of the face height (forehead to chin) above it.
  const forehead = px(FOREHEAD), chin = px(CHIN), faceHeight = Math.hypot(forehead.x - chin.x, forehead.y - chin.y);
  const headTop = { x: forehead.x + up.x * faceHeight * HEAD_ABOVE_FOREHEAD, y: forehead.y + up.y * faceHeight * HEAD_ABOVE_FOREHEAD };
  const anchor = prop.anchor === 'eyes' ? mid(a, b) : prop.anchor === 'head' ? headTop : prop.anchor === 'nose' ? mid(px(UNDER_NOSE), px(LIP_TOP)) : chin;
  return { x: anchor.x + up.x * prop.lift * height, y: anchor.y + up.y * prop.lift * height, width, height, angle };
}
