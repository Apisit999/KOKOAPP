/**
 * One code base, two programs:
 * - KOKO Studio: the photobooth program people run on their own laptop at events (default).
 * - KOKO Box: the same program shipped inside the ready-made booth we sell; its own name, licences, data folder and cloud storage.
 * The edition is fixed at build time (KOKO_EDITION=box), never chosen at run time.
 */
export const IS_BOX = process.env.KOKO_EDITION === 'box';
export const APP_NAME = IS_BOX ? 'KOKO Box' : 'KOKO Studio';
/** Small line under the KOKO wordmark. */
export const BRAND_SUBTITLE = IS_BOX ? 'BOX / PHOTO BOOTH' : 'STUDIO / PHOTOBOOTH';
/** Licence product on the server; must match the edition (the server keeps the two products apart). */
export const EDITION_PRODUCT_ID = IS_BOX ? 'koko-box' : 'koko-photobooth';
