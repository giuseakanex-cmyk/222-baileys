export * from './calls.js'
export async function loadVoip() {
  return import('baileys-voip')
}
