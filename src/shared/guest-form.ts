// Guest form shown on the booth before a round: an agreement (e.g. PDPA consent / photo use), up to three short
// questions and an optional signature. Pure logic (tested in tests/guest-form.test.cjs); no UI.

export type GuestQuestion = { id: string; label: string; kind: 'text' | 'choice'; options: string[]; required: boolean };
export type GuestFormSettings = {
  enabled: boolean;
  /** Agreement text; empty = no agreement box. */
  agreement: string;
  questions: GuestQuestion[];
  signature: boolean;
  /** Print the guest's signature in the corner of the framed picture. */
  signatureOnPhoto: boolean;
};
export type GuestAnswers = { accepted: boolean; fields: { label: string; value: string }[]; signature?: string; at: string;
  /** The agreement text the guest saw (kept with the answers, so it is clear what they agreed to). */
  agreement?: string };

export const GUEST_FORM_KEY = 'koko.guest-form.v1';
export const MAX_QUESTIONS = 3;
export const MAX_SIGNATURE_LENGTH = 200_000; // data URL characters (a small PNG)
export const DEFAULT_GUEST_FORM: GuestFormSettings = {
  enabled: false,
  agreement: 'ยินยอมให้ใช้รูปถ่ายของฉันในงานนี้ และให้ผู้จัดงานติดต่อกลับได้ตามข้อมูลที่กรอก (PDPA)',
  questions: [{ id: 'q1', label: 'ชื่อเล่น', kind: 'text', options: [], required: false }],
  signature: false,
  signatureOnPhoto: false,
};

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

export function normalizeGuestForm(value: unknown): GuestFormSettings {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const questions = (Array.isArray(item.questions) ? item.questions : DEFAULT_GUEST_FORM.questions).filter(raw => raw && typeof raw === 'object' && text((raw as Record<string, unknown>).label, 60)).slice(0, MAX_QUESTIONS).map((raw, index): GuestQuestion | null => {
    const q = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const label = text(q.label, 60);
    if (!label) return null;
    const options = Array.isArray(q.options) ? q.options.map(o => text(o, 40)).filter(Boolean).slice(0, 6) : [];
    const kind = q.kind === 'choice' && options.length >= 2 ? 'choice' : 'text';
    return { id: `q${index + 1}`, label, kind, options: kind === 'choice' ? options : [], required: q.required === true };
  }).filter((q): q is GuestQuestion => q !== null);
  return {
    enabled: item.enabled === true,
    agreement: typeof item.agreement === 'string' ? text(item.agreement, 600) : DEFAULT_GUEST_FORM.agreement,
    questions,
    signature: item.signature === true,
    signatureOnPhoto: item.signature === true && item.signatureOnPhoto === true,
  };
}

/** What is still missing before the guest may start; empty = ready. */
export function missingAnswers(form: GuestFormSettings, answers: { accepted: boolean; values: Record<string, string>; signature: string }): string[] {
  const missing: string[] = [];
  if (form.agreement && !answers.accepted) missing.push('agreement');
  for (const q of form.questions) {
    const value = (answers.values[q.id] ?? '').trim();
    if (q.required && !value) missing.push(q.id);
    if (value && q.kind === 'choice' && !q.options.includes(value)) missing.push(q.id);
  }
  if (form.signature && !answers.signature) missing.push('signature');
  return missing;
}

/** Validates answers coming from the screen before they are stored with a round. Throws on anything unexpected. */
export function validateGuestAnswers(value: unknown): GuestAnswers {
  const item = (value && typeof value === 'object' ? value : null) as Record<string, unknown> | null;
  if (!item || typeof item.accepted !== 'boolean' || !Array.isArray(item.fields) || item.fields.length > MAX_QUESTIONS) throw new Error('Invalid guest answers');
  const fields = item.fields.map(raw => {
    const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return { label: text(f.label, 60), value: text(f.value, 200) };
  });
  if (fields.some(f => !f.label)) throw new Error('Invalid guest answers');
  let signature: string | undefined;
  if (item.signature !== undefined) {
    if (typeof item.signature !== 'string' || item.signature.length > MAX_SIGNATURE_LENGTH || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(item.signature)) throw new Error('Invalid signature');
    signature = item.signature;
  }
  const at = typeof item.at === 'string' && Number.isFinite(Date.parse(item.at)) ? item.at : new Date().toISOString();
  const agreement = text(item.agreement, 600);
  return { accepted: item.accepted, fields, ...(signature ? { signature } : {}), at, ...(agreement ? { agreement } : {}) };
}

/** One CSV for all rounds: time, round, agreed, the answers (by question label) and whether a signature exists. */
export function answersCsv(rows: { sessionId: string; answers: GuestAnswers }[]): string {
  const labels = [...new Set(rows.flatMap(row => row.answers.fields.map(f => f.label)))];
  const cell = (value: string) => (/[",\n\r]/.test(value) || /^[=+\-@]/.test(value) ? `"${(/^[=+\-@]/.test(value) ? "'" : '') + value.replace(/"/g, '""')}"` : value);
  const lines = [['time', 'round', 'agreed', ...labels, 'signature'].map(cell).join(',')];
  for (const row of rows) {
    const byLabel = new Map(row.answers.fields.map(f => [f.label, f.value]));
    lines.push([row.answers.at, row.sessionId, row.answers.accepted ? 'yes' : 'no', ...labels.map(l => byLabel.get(l) ?? ''), row.answers.signature ? 'yes' : 'no'].map(cell).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
