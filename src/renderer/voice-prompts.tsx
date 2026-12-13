import { useEffect, useRef, useState } from 'react';
import { Explain } from './ui-common';

/**
 * Spoken guidance for guests (countdown numbers, "next photo", "done, scan the QR"), like dslrBooth's sound prompts.
 * Each line plays the owner's own recording when there is one, otherwise the computer's voice (Windows / macOS speech,
 * offline). Per event (see event-profile.ts).
 */
export const VOICE_KEY = 'koko.voice.v1';
export type VoiceTexts = { ready: string; next: string; done: string; video: string };
export type ClipKey = keyof VoiceTexts | 'n1' | 'n2' | 'n3';
export type VoiceSettings = { enabled: boolean; voiceURI: string; rate: number; volume: number; countNumbers: boolean; texts: VoiceTexts; clips: Partial<Record<ClipKey, string>> };
export const DEFAULT_VOICE_TEXTS: VoiceTexts = {
  ready: 'เตรียมตัว มองที่กล้อง',
  next: 'ภาพที่ {n} เปลี่ยนท่าได้เลย',
  done: 'เสร็จแล้ว สแกนคิวอาร์เพื่อรับรูปได้เลย',
  video: 'เริ่มอัดแล้ว พูดได้เลย'
};
const CLIP_KEYS: ClipKey[] = ['ready', 'next', 'done', 'video', 'n1', 'n2', 'n3'];
const CLIP_ID = /^[0-9a-f]{32}\.(webm|ogg|mp3|wav|m4a)$/;
const DEFAULT: VoiceSettings = { enabled: false, voiceURI: '', rate: 1, volume: 1, countNumbers: true, texts: DEFAULT_VOICE_TEXTS, clips: {} };
const clamp = (value: unknown, min: number, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const phrase = (value: unknown, fallback: string) => (typeof value === 'string' ? value.slice(0, 160) : fallback);

export function loadVoice(): VoiceSettings {
  try {
    const v = JSON.parse(localStorage.getItem(VOICE_KEY) ?? '{}') ?? {};
    const t = v.texts ?? {};
    const clips: VoiceSettings['clips'] = {};
    for (const key of CLIP_KEYS) if (typeof v.clips?.[key] === 'string' && CLIP_ID.test(v.clips[key])) clips[key] = v.clips[key];
    return {
      enabled: v.enabled === true, voiceURI: typeof v.voiceURI === 'string' ? v.voiceURI : '', rate: clamp(v.rate, 0.6, 1.5, 1), volume: clamp(v.volume, 0, 1, 1),
      countNumbers: v.countNumbers !== false, clips,
      texts: { ready: phrase(t.ready, DEFAULT_VOICE_TEXTS.ready), next: phrase(t.next, DEFAULT_VOICE_TEXTS.next), done: phrase(t.done, DEFAULT_VOICE_TEXTS.done), video: phrase(t.video, DEFAULT_VOICE_TEXTS.video) }
    };
  } catch { return DEFAULT; }
}
function saveVoice(value: VoiceSettings) { localStorage.setItem(VOICE_KEY, JSON.stringify(value)); }

/** Thai voices first (the guests' language), then the rest; on-device voices only, so nothing needs the internet. */
function listVoices(): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === 'undefined') return [];
  return speechSynthesis.getVoices().filter(voice => voice.localService).sort((a, b) => Number(b.lang.toLowerCase().startsWith('th')) - Number(a.lang.toLowerCase().startsWith('th')));
}
function pickVoice(settings: VoiceSettings) {
  const voices = listVoices();
  return voices.find(voice => voice.voiceURI === settings.voiceURI) ?? voices.find(voice => voice.lang.toLowerCase().startsWith('th')) ?? null;
}

const clipUrls = new Map<string, Promise<string>>();
function clipUrl(id: string) {
  let url = clipUrls.get(id);
  if (!url) {
    url = window.koko.readVoiceClip(id).then(clip => URL.createObjectURL(new Blob([clip.bytes as BlobPart], { type: clip.mime })));
    url.catch(() => clipUrls.delete(id));
    clipUrls.set(id, url);
  }
  return url;
}
/** Loads the event's recordings ahead of time, so the first "3" is not late. */
function preloadClips(settings: VoiceSettings) { for (const id of Object.values(settings.clips)) if (id) void clipUrl(id).catch(() => undefined); }

let playing: HTMLAudioElement | null = null;
let generation = 0;
function stopAll() {
  generation++;
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  if (playing) { playing.pause(); playing = null; }
}

/** Says one line now, cutting off whatever was still being said (a countdown must never lag behind). */
export function speakLine(key: ClipKey, text: string, settings: VoiceSettings = loadVoice()) {
  if (!settings.enabled) return;
  stopAll();
  const turn = generation;
  const clip = settings.clips[key];
  if (clip) {
    void clipUrl(clip).then(url => {
      if (turn !== generation) return;
      const audio = new Audio(url); audio.volume = settings.volume; playing = audio;
      return audio.play();
    }).catch(() => { if (turn === generation) speakText(text, settings); });
    return;
  }
  speakText(text, settings);
}
function speakText(text: string, settings: VoiceSettings) {
  if (!text.trim() || typeof speechSynthesis === 'undefined') return;
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickVoice(settings);
  if (voice) { utterance.voice = voice; utterance.lang = voice.lang; } else utterance.lang = 'th-TH';
  utterance.rate = settings.rate; utterance.volume = settings.volume;
  speechSynthesis.speak(utterance);
}

/**
 * Follows the round on the guest screen and speaks at the right moments. countdown is the number on screen (null = none),
 * shot is the photo being taken (1-based), countdownFrom the length of a full countdown.
 */
export function useVoiceGuide(input: { active: boolean; countdown: number | null; countdownFrom: number; shot: number; reviewing: boolean; recordingVideo: boolean }) {
  const settings = useRef(loadVoice());
  const last = useRef<string>('');
  useEffect(() => { if (input.active) { settings.current = loadVoice(); preloadClips(settings.current); } }, [input.active]);
  useEffect(() => () => stopAll(), []);
  useEffect(() => {
    if (!input.active || !settings.current.enabled) return;
    const s = settings.current;
    let key = ''; let line: ClipKey | null = null; let text = '';
    if (input.countdown !== null) {
      key = `count:${input.shot}:${input.countdown}`;
      // The first second of a countdown introduces the photo; the last three are counted out loud.
      if (input.countdown === input.countdownFrom && input.countdownFrom > 3) { line = input.shot > 1 ? 'next' : 'ready'; text = line === 'next' ? s.texts.next.replace('{n}', String(input.shot)) : s.texts.ready; }
      else if (input.countdown <= 3 && s.countNumbers) { line = `n${input.countdown}` as ClipKey; text = String(input.countdown); }
    } else if (input.recordingVideo) { key = 'video'; line = 'video'; text = s.texts.video; }
    else if (input.reviewing) { key = 'done'; line = 'done'; text = s.texts.done; }
    else { last.current = ''; return; }
    if (key === last.current) return;
    last.current = key;
    if (line) speakLine(line, text, s);
  }, [input.active, input.countdown, input.countdownFrom, input.shot, input.reviewing, input.recordingVideo]);
}

/** Record from the microphone (click to start, click to stop, at most 8 s) or pick a sound file, for one line. */
function ClipControls({ th, clip, onClip, onError }: { th: boolean; clip: string | undefined; onClip: (id: string | undefined) => void; onError: (message: string) => void }) {
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const store = async (bytes: Uint8Array) => {
    try { onClip((await window.koko.saveVoiceClip(bytes)).id); }
    catch (error) { onError(error instanceof Error && /2 MB/.test(error.message) ? (th ? 'ไฟล์เสียงใหญ่เกิน 2 MB' : 'The sound file is over 2 MB.') : (th ? 'ใช้ไฟล์เสียง MP3, WAV, M4A, OGG หรือ WebM' : 'Use an MP3, WAV, M4A, OGG or WebM sound file.')); }
  };
  async function toggleRecord() {
    if (recorder.current) { recorder.current.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const item = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      item.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      item.onstop = () => {
        stream.getTracks().forEach(track => track.stop()); recorder.current = null; setRecording(false);
        void new Blob(chunks, { type: 'audio/webm' }).arrayBuffer().then(buffer => store(new Uint8Array(buffer)));
      };
      recorder.current = item; item.start(); setRecording(true);
      window.setTimeout(() => { if (recorder.current === item) item.stop(); }, 8000);
    } catch { onError(th ? 'เปิดไมโครโฟนไม่ได้ ตรวจว่าต่อไมค์แล้วและอนุญาตให้ใช้' : 'Could not open the microphone. Check it is connected and allowed.'); }
  }
  return <span className="voice-clip">
    <button type="button" className={`camera-secondary ${recording ? 'is-recording' : ''}`} onClick={() => void toggleRecord()}>{recording ? (th ? '■ หยุดอัด' : '■ Stop') : (th ? '● อัดเสียง' : '● Record')}</button>
    <button type="button" className="camera-secondary" onClick={() => file.current?.click()}>{th ? 'เลือกไฟล์' : 'File'}</button>
    <input ref={file} type="file" accept="audio/*" hidden onChange={event => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) void picked.arrayBuffer().then(buffer => store(new Uint8Array(buffer))); }} />
    {clip && <><span className="voice-clip-mark">{th ? 'ใช้เสียงที่อัด' : 'Own recording'}</span><button type="button" className="text-link" onClick={() => onClip(undefined)}>{th ? 'กลับไปใช้เสียงเครื่อง' : 'Use computer voice'}</button></>}
  </span>;
}

/** Event tab "Capture": turn the voice on, pick or record it, change what it says, and try it. */
export function VoiceSettingsSection({ th }: { th: boolean }) {
  const [settings, setSettings] = useState(loadVoice);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(listVoices);
  const [error, setError] = useState('');
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    const update = () => setVoices(listVoices());
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  const save = (next: VoiceSettings) => { setSettings(next); saveVoice(next); setError(''); };
  const setClip = (key: ClipKey, id: string | undefined) => { const clips = { ...settings.clips }; if (id) clips[key] = id; else delete clips[key]; save({ ...settings, clips }); };
  const play = (key: ClipKey, text: string) => speakLine(key, text, { ...settings, enabled: true });
  const thai = voices.some(voice => voice.lang.toLowerCase().startsWith('th'));
  const allRecorded = (['ready', 'next', 'done', 'video'] as ClipKey[]).every(key => settings.clips[key]) && (!settings.countNumbers || (['n1', 'n2', 'n3'] as ClipKey[]).every(key => settings.clips[key]));
  const line = (key: keyof VoiceTexts, label: string) => <div className="voice-line"><span>{label}</span>
    <input value={settings.texts[key]} maxLength={160} onChange={event => save({ ...settings, texts: { ...settings.texts, [key]: event.target.value } })} aria-label={label} />
    <button type="button" className="camera-secondary" onClick={() => play(key, settings.texts[key].replace('{n}', '2'))}>{th ? '▶ ฟัง' : '▶ Play'}</button>
    <ClipControls th={th} clip={settings.clips[key]} onClip={id => setClip(key, id)} onError={setError} /></div>;
  return <section className="storage-settings voice-settings">
    <div><strong>{th ? 'เสียงนำแขก' : 'Voice guide'}</strong><Explain th={th} text={th ? 'บูธพูดนำแขก: นับ 3-2-1 บอกภาพถัดไป และบอกให้สแกน QR' : 'The booth talks guests through the round: 3-2-1, next photo, scan the QR.'} more={th ? 'อัดเสียงตัวเองทีละประโยคได้ (ฟังเป็นธรรมชาติกว่า) ประโยคที่ไม่ได้อัดจะใช้เสียงอ่านของเครื่อง' : 'Record your own voice for each line (sounds more natural); lines without a recording use the computer\'s voice.'} />
      {settings.enabled && !thai && !allRecorded && <p className="voice-warning" role="note">{th
        ? `เครื่องนี้ยังไม่มีเสียงอ่านภาษาไทย ประโยคที่ไม่ได้อัดจะออกเสียงไม่ถูก แนะนำให้อัดเสียงเองทุกประโยค${window.koko.isMacOS ? ' หรือเพิ่มเสียง Thai (Kanya) ที่ System Settings → Accessibility → Spoken Content' : ''}`
        : `This computer has no Thai reading voice, so lines without a recording will not sound right. Record each line yourself${window.koko.isMacOS ? ', or add the Thai (Kanya) voice in System Settings → Accessibility → Spoken Content' : ''}.`}</p>}
    </div>
    <label className="audio-toggle"><input type="checkbox" checked={settings.enabled} onChange={event => save({ ...settings, enabled: event.target.checked })} /> <span>{settings.enabled ? (th ? 'เปิดอยู่' : 'On') : (th ? 'ปิดอยู่' : 'Off')}</span></label>
    {settings.enabled && <div className="voice-options">
      {line('ready', th ? 'ก่อนภาพแรก' : 'Before the first photo')}
      {line('next', th ? 'ก่อนภาพถัดไป ({n} = เลขภาพ)' : 'Before the next photo ({n} = number)')}
      {line('video', th ? 'เริ่มอัดวิดีโอ' : 'Video starts')}
      {line('done', th ? 'จบรอบ' : 'Round finished')}
      <label className="voice-check"><input type="checkbox" checked={settings.countNumbers} onChange={event => save({ ...settings, countNumbers: event.target.checked })} />{th ? 'นับเลข 3-2-1 ออกเสียง' : 'Count 3-2-1 out loud'}</label>
      {settings.countNumbers && (['n3', 'n2', 'n1'] as ClipKey[]).map(key => <div className="voice-line" key={key}><span>{th ? `เลข ${key.slice(1)}` : `Number ${key.slice(1)}`}</span><span />
        <button type="button" className="camera-secondary" onClick={() => play(key, key.slice(1))}>{th ? '▶ ฟัง' : '▶ Play'}</button>
        <ClipControls th={th} clip={settings.clips[key]} onClip={id => setClip(key, id)} onError={setError} /></div>)}
      {error && <p className="voice-warning" role="alert">{error}</p>}
      <details className="voice-advanced"><summary>{th ? 'เสียงอ่านของเครื่อง' : 'Computer voice'}</summary>
        <label>{th ? 'เสียง' : 'Voice'}<select value={settings.voiceURI} onChange={event => save({ ...settings, voiceURI: event.target.value })}>
          <option value="">{th ? 'อัตโนมัติ (ภาษาไทยถ้ามี)' : 'Automatic (Thai if available)'}</option>
          {voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}</select></label>
        <label>{th ? 'ความเร็ว' : 'Speed'}<input type="range" min={0.6} max={1.5} step={0.1} value={settings.rate} onChange={event => save({ ...settings, rate: Number(event.target.value) })} /></label>
      </details>
      <label>{th ? 'ความดัง' : 'Volume'}<input type="range" min={0} max={1} step={0.1} value={settings.volume} onChange={event => save({ ...settings, volume: Number(event.target.value) })} /></label>
      <button type="button" className="text-link" onClick={() => save({ ...settings, texts: DEFAULT_VOICE_TEXTS })}>{th ? 'ใช้ข้อความเริ่มต้น' : 'Reset the lines'}</button>
      <small>{th ? 'ประโยคก่อนภาพจะพูดเมื่อนับถอยหลังตั้งแต่ 5 วินาทีขึ้นไป (นับ 3 วินาทีจะนับเลขอย่างเดียว) อัดได้ประโยคละไม่เกิน 8 วินาที' : 'The line before a photo plays when the countdown is 5 seconds or longer (a 3-second countdown only counts). Recordings are up to 8 seconds.'}</small>
    </div>}
  </section>;
}
