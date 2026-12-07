// The apple-app-site-association file (architecture §10.4, ADR 0110): invite
// links `/i/*` open the app when it is installed. Nothing else is a universal
// link; there is no `/m/*` any more.

/** The app target's bundle ID (`ios/project.yml`). */
export const APP_BUNDLE_ID = 'dev.myhumblecoder.nailspa'

// Apple team IDs are ten upper-case letters and digits. Anything else would
// publish an app ID that matches no app, and iOS caches the file it fetched,
// so a wrong file is worse than none.
const TEAM_ID = /^[A-Z0-9]{10}$/

export type Aasa = {
  applinks: { details: { appIDs: string[]; components: { '/': string; comment: string }[] }[] }
}

/** The file for this team, or null when the team ID is missing or malformed. */
export function aasaFor(teamId: string | undefined): Aasa | null {
  const team = teamId?.trim() ?? ''
  if (!TEAM_ID.test(team)) return null
  return {
    applinks: {
      details: [{ appIDs: [`${team}.${APP_BUNDLE_ID}`], components: [{ '/': '/i/*', comment: 'Invite links' }] }],
    },
  }
}
