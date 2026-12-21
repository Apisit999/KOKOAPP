// Photo mosaic wall, the drawing side: loads the open event's big picture and the photos on the wall (main process,
// koko:mosaic-*), works out where each photo goes (shared/mosaic.ts) and draws it. Used by the guest display, the
// operator's preview and the full-size export.
import { useEffect, useMemo, useRef, useState } from 'react';
import { assignMosaic, averageColour, cellColours, mosaicGrid, type Rgb } from '../shared/mosaic';

type MosaicList = Awaited<ReturnType<typeof window.koko.getMosaicList>>;
type LoadedPhoto = { image: HTMLImageElement; colour: Rgb };
export type MosaicData = { list: MosaicList; target: HTMLImageElement; grid: { cols: number; rows: number }; cells: Rgb[]; photos: Map<string, LoadedPhoto> };

export function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('Picture failed to load')); image.src = url; });
}
/** RGBA pixels of a picture drawn at a small size (enough for average colours). */
function smallPixels(image: HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is unavailable');
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

/** The open event's wall, kept up to date (polled); null until there is a big picture. */
export function useMosaic(intervalMs = 3000): MosaicData | null {
  const [list, setList] = useState<MosaicList | null>(null);
  const [target, setTarget] = useState<{ version: string; image: HTMLImageElement; cells: Rgb[]; grid: { cols: number; rows: number } } | null>(null);
  const photos = useRef(new Map<string, LoadedPhoto>());
  const [loadedCount, setLoadedCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const poll = () => window.koko.getMosaicList().then(value => { if (alive) setList(value); }).catch(() => undefined);
    void poll();
    const timer = window.setInterval(poll, intervalMs);
    return () => { alive = false; window.clearInterval(timer); };
  }, [intervalMs]);
  // The big picture: fetched again only when the settings change (new picture or new grid size).
  const version = list?.hasTarget ? `${list.updatedAt}|${list.size}` : '';
  useEffect(() => {
    if (!version || !list) { setTarget(null); return; }
    let alive = true;
    void window.koko.readMosaicTarget().then(async url => {
      if (!url || !alive) return;
      const image = await loadImage(url);
      const grid = mosaicGrid(list.size, image.naturalWidth, image.naturalHeight);
      const width = grid.cols * 8, height = grid.rows * 8;
      if (alive) setTarget({ version, image, grid, cells: cellColours(smallPixels(image, width, height), width, height, grid.cols, grid.rows) });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  // Photos are loaded once each, in wall order, a few at a time.
  const ids = list?.ids ?? [];
  const idsKey = ids.join(',');
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const id of ids) {
        if (!alive) return;
        if (photos.current.has(id)) continue;
        try {
          const image = await loadImage(await window.koko.readMosaicPhoto(id));
          photos.current.set(id, { image, colour: averageColour(smallPixels(image, 16, 16)) });
          if (alive) setLoadedCount(photos.current.size);
        } catch { return; /* try again on the next poll, keeping the order */ }
      }
    })();
    return () => { alive = false; };
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => list && target ? { list, target: target.image, grid: target.grid, cells: target.cells, photos: photos.current } : null, [list, target, loadedCount]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Photo index per cell (-1 = empty), for the photos loaded so far in wall order. */
export function mosaicPlacements(data: MosaicData) {
  const loaded: LoadedPhoto[] = [];
  for (const id of data.list.ids) { const photo = data.photos.get(id); if (!photo) break; loaded.push(photo); }
  return { loaded, cellPhoto: assignMosaic(data.cells, loaded.map(photo => photo.colour)) };
}

/** Draws the wall onto a canvas of any size: empty cells show the big picture faded, filled cells the photo tinted toward it. */
export function drawMosaic(context: CanvasRenderingContext2D, data: MosaicData, blend: number, images?: Map<string, HTMLImageElement>) {
  const { width, height } = context.canvas;
  const { cols, rows } = data.grid;
  const { loaded, cellPhoto } = mosaicPlacements(data);
  const target = data.target, tw = target.naturalWidth, th = target.naturalHeight;
  context.fillStyle = '#0b0b0b'; context.fillRect(0, 0, width, height);
  context.globalAlpha = 0.22; context.drawImage(target, 0, 0, width, height); context.globalAlpha = 1;
  cellPhoto.forEach((index, cell) => {
    if (index < 0) return;
    const col = cell % cols, row = Math.floor(cell / cols);
    const x = Math.round(col * width / cols), y = Math.round(row * height / rows);
    const w = Math.round((col + 1) * width / cols) - x, h = Math.round((row + 1) * height / rows) - y;
    const id = data.list.ids[index];
    const photo = images?.get(id) ?? loaded[index].image;
    // Cover-crop the photo into the cell.
    const scale = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
    const sw = w / scale, sh = h / scale;
    context.drawImage(photo, (photo.naturalWidth - sw) / 2, (photo.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
    context.globalAlpha = blend / 100;
    context.drawImage(target, col * tw / cols, row * th / rows, tw / cols, th / rows, x, y, w, h);
    context.globalAlpha = 1;
  });
}

/** The wall filling its box at the big picture's shape; the newest photo flies into its cell. */
export function MosaicCanvas({ data, blend, className, animateNew = false }: { data: MosaicData; blend: number; className?: string; animateNew?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [arriving, setArriving] = useState<{ url: string; left: number; top: number; width: number; height: number; landed: boolean } | null>(null);
  const shownCount = useRef<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const ratio = data.target.naturalWidth / data.target.naturalHeight;
      const { clientWidth: bw, clientHeight: bh } = element;
      const width = Math.min(bw, bh * ratio), height = width / ratio;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [data.target]);
  const placement = mosaicPlacements(data);
  const count = placement.loaded.length;
  useEffect(() => {
    const element = canvas.current;
    if (!element || !size.width) return;
    const dpr = window.devicePixelRatio || 1;
    element.width = Math.round(size.width * dpr); element.height = Math.round(size.height * dpr);
    const context = element.getContext('2d');
    if (context) drawMosaic(context, data, blend);
  }, [data, blend, size, count]);
  // A new photo joined: show it big in the middle, then move it to its cell.
  useEffect(() => {
    if (!animateNew || !size.width) return;
    if (shownCount.current === null || count <= shownCount.current) { shownCount.current = count; return; }
    shownCount.current = count;
    const cell = placement.cellPhoto.indexOf(count - 1);
    if (cell < 0) return;
    const { cols, rows } = data.grid;
    const target = { left: (cell % cols) / cols * 100, top: Math.floor(cell / cols) / rows * 100, width: 100 / cols, height: 100 / rows };
    setArriving({ url: placement.loaded[count - 1].image.src, ...target, landed: false });
    const land = window.setTimeout(() => setArriving(current => current && { ...current, landed: true }), 1800);
    const done = window.setTimeout(() => setArriving(null), 3000);
    return () => { window.clearTimeout(land); window.clearTimeout(done); };
  }, [count, animateNew, size.width]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className={`mosaic-box ${className ?? ''}`}>
    <div className="mosaic-frame" style={{ width: size.width, height: size.height }}>
      <canvas ref={canvas} className="mosaic-canvas" style={{ width: size.width, height: size.height }} />
      {arriving && <img className={`mosaic-arrive${arriving.landed ? ' landed' : ''}`} src={arriving.url} alt="" style={arriving.landed ? { left: `${arriving.left}%`, top: `${arriving.top}%`, width: `${arriving.width}%`, height: `${arriving.height}%` } : undefined} />}
    </div>
  </div>;
}

/** Full-size picture of the wall (cellPx per cell, photos read at 480 px) as a JPEG, for printing or sharing. */
export async function exportMosaic(data: MosaicData, blend: number, cellPx = 160): Promise<Blob> {
  const images = new Map<string, HTMLImageElement>();
  for (const id of mosaicPlacements(data).loaded.map((_, index) => data.list.ids[index])) {
    try { images.set(id, await loadImage(await window.koko.readMosaicPhoto(id, true))); } catch { /* keep the small copy */ }
  }
  const canvas = document.createElement('canvas');
  canvas.width = data.grid.cols * cellPx; canvas.height = data.grid.rows * cellPx * (data.target.naturalHeight / data.grid.rows) / (data.target.naturalWidth / data.grid.cols);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');
  drawMosaic(context, data, blend, images);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not make the picture')), 'image/jpeg', 0.9));
}
