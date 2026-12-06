// Results page (UI plan U6): rounds grouped by event, newest event first, with a count of rounds and pictures.
// Pure logic, tested in tests/results-groups.test.cjs.

export type GroupableSession = { id: string; eventId: string | null; photoIds: string[]; compositionPhotoId?: string; videoIds?: string[]; status: string; createdAt: string };
export type SessionGroup<T> = { key: string; eventId: string | null; name: string; sessions: T[]; finished: number; pictures: number; lastAt: string };

/** Groups rounds by event; rounds without an event (or of a deleted event) go to one group at the end. */
export function groupSessionsByEvent<T extends GroupableSession>(sessions: readonly T[], eventNames: Record<string, string>, noEventName: string): SessionGroup<T>[] {
  const groups = new Map<string, SessionGroup<T>>();
  for (const session of sessions) {
    const known = session.eventId && eventNames[session.eventId] !== undefined;
    const key = known ? session.eventId as string : '';
    let group = groups.get(key);
    if (!group) { group = { key, eventId: known ? session.eventId : null, name: known ? eventNames[session.eventId as string] : noEventName, sessions: [], finished: 0, pictures: 0, lastAt: '' }; groups.set(key, group); }
    group.sessions.push(session);
    if (session.status === 'confirmed') group.finished += 1;
    group.pictures += session.photoIds.length + (session.videoIds?.length ?? 0);
    if (session.createdAt > group.lastAt) group.lastAt = session.createdAt;
  }
  for (const group of groups.values()) group.sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...groups.values()].sort((a, b) => (a.key === '' ? 1 : 0) - (b.key === '' ? 1 : 0) || b.lastAt.localeCompare(a.lastAt));
}

/** Which rounds the event chips keep: 'all', '' (no event) or an event id. */
export function sessionsForEvent<T extends GroupableSession>(sessions: readonly T[], eventFilter: string, eventNames: Record<string, string>): T[] {
  if (eventFilter === 'all') return [...sessions];
  if (eventFilter === '') return sessions.filter(session => !session.eventId || eventNames[session.eventId] === undefined);
  return sessions.filter(session => session.eventId === eventFilter);
}
