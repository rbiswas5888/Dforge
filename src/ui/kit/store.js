/**
 * Shell store: how the app tells UI surfaces that something changed.
 *
 *   notifyUI('profile', 'projects')       bump those topics
 *   subscribeTopic('profile', fn)         re-render when 'profile' changes
 *   setShellValue('editor.dialog', {...}) small shared values (+ 'value:<key>' topic)
 *
 * Data lives in the app's own stores; surfaces read it through controllers
 * and redraw when a topic they follow is notified.
 */

const revisions = new Map();
const values = new Map();
const listeners = new Map();

function listenersFor(topic) {
  let set = listeners.get(topic);
  if (!set) { set = new Set(); listeners.set(topic, set); }
  return set;
}

function emit(topic) {
  for (const fn of [...(listeners.get(topic) || [])]) fn(topic);
  for (const fn of [...(listeners.get('*') || [])]) fn(topic);
}

export function notifyUI(...topics) {
  for (const topic of topics) {
    revisions.set(topic, (revisions.get(topic) ?? 0) + 1);
    emit(topic);
  }
}

export const getRevision = (topic) => revisions.get(topic) ?? 0;

export function subscribeTopic(topic, fn) {
  const set = listenersFor(topic);
  set.add(fn);
  return () => set.delete(fn);
}

/** Subscribe to several topics; returns one unsubscribe function. */
export function subscribeTopics(topics, fn) {
  const offs = topics.map(t => subscribeTopic(t, fn));
  return () => offs.forEach(off => off());
}

export function setShellValue(key, value) {
  values.set(key, value);
  notifyUI(`value:${key}`);
}

export const getShellValue = (key) => values.get(key);

export function onShellValue(key, fn) {
  return subscribeTopic(`value:${key}`, () => fn(values.get(key)));
}

export function setStatus(scope, message, kind = 'info') {
  setShellValue(`status:${scope}`, message ? { message, kind, at: Date.now() } : null);
}

export const getStatus = (scope) => values.get(`status:${scope}`) ?? null;
