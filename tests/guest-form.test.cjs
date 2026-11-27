const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DEFAULT_GUEST_FORM, normalizeGuestForm, missingAnswers, validateGuestAnswers, answersCsv, MAX_QUESTIONS } = require('../src/shared/guest-form.ts');

test('guest form settings: off by default, bad values cleaned', () => {
  assert.equal(normalizeGuestForm(null).enabled, false);
  assert.deepEqual(normalizeGuestForm(null).questions, DEFAULT_GUEST_FORM.questions);
  const form = normalizeGuestForm({ enabled: true, agreement: 'ok\u0007', signatureOnPhoto: true, questions: [
    { label: 'Name', required: true }, { label: '', kind: 'text' }, { label: 'Side', kind: 'choice', options: ['Bride', 'Groom'] }, { label: 'One option', kind: 'choice', options: ['only'] }, { label: 'Fifth' } ] });
  assert.equal(form.agreement, 'ok');
  assert.equal(form.signatureOnPhoto, false, 'no signature on the photo without a signature');
  assert.equal(form.questions.length, 3, 'empty labels dropped, at most ' + MAX_QUESTIONS);
  assert.deepEqual(form.questions.map(q => q.kind), ['text', 'choice', 'text'], 'a choice needs two options');
});

test('guest form: what is still missing', () => {
  const form = normalizeGuestForm({ enabled: true, agreement: 'agree', signature: true, questions: [{ label: 'Name', required: true }, { label: 'Side', kind: 'choice', options: ['A', 'B'] }] });
  assert.deepEqual(missingAnswers(form, { accepted: false, values: {}, signature: '' }), ['agreement', 'q1', 'signature']);
  assert.deepEqual(missingAnswers(form, { accepted: true, values: { q1: 'Ann', q2: 'C' }, signature: 'x' }), ['q2'], 'a choice outside the list');
  assert.deepEqual(missingAnswers(form, { accepted: true, values: { q1: 'Ann', q2: 'B' }, signature: 'x' }), []);
  assert.deepEqual(missingAnswers(normalizeGuestForm({ agreement: '', questions: [] }), { accepted: false, values: {}, signature: '' }), []);
});

test('guest answers: validated before they are stored', () => {
  const ok = validateGuestAnswers({ accepted: true, fields: [{ label: 'Name', value: ' Ann ' }], signature: 'data:image/png;base64,iVBORw0KGgo=', at: '2026-11-27T10:00:00Z' });
  assert.deepEqual(ok.fields, [{ label: 'Name', value: 'Ann' }]);
  assert.throws(() => validateGuestAnswers({ accepted: 'yes', fields: [] }), /Invalid/);
  assert.throws(() => validateGuestAnswers({ accepted: true, fields: [{ label: '', value: 'x' }] }), /Invalid/);
  assert.throws(() => validateGuestAnswers({ accepted: true, fields: [], signature: 'javascript:alert(1)' }), /signature/);
  assert.throws(() => validateGuestAnswers({ accepted: true, fields: [1, 2, 3, 4] }), /Invalid/);
});

test('answers CSV: one header, Thai-safe BOM, quotes and spreadsheet formulas neutralised', () => {
  const csv = answersCsv([
    { sessionId: 's1', answers: { accepted: true, fields: [{ label: 'ชื่อ', value: 'แอน, "A"' }], at: 't1' } },
    { sessionId: 's2', answers: { accepted: true, fields: [{ label: 'ชื่อ', value: '=HYPERLINK("x")' }, { label: 'Side', value: 'B' }], signature: 'data:image/png;base64,AA==', at: 't2' } },
  ]);
  assert.ok(csv.startsWith('﻿time,round,agreed,ชื่อ,Side,signature\r\n'));
  assert.ok(csv.includes('"แอน, ""A"""'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'), 'formula is not run by Excel');
  assert.ok(csv.trim().endsWith('t2,s2,yes,"\'=HYPERLINK(""x"")",B,yes'));
});
