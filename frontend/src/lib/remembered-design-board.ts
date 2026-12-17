/**
 * The first view of the design board, by the roles of the person: a Creative Lead the tasks waiting for a decision, a
 * Designer their own work, a Seller, Customer Support, HR or other staff member the tasks they asked for. A screen of the
 * board (`board-scope.ts`) may change what the Lead and the Designer start from. The person's last choice between that view
 * and "all" is remembered per person and per screen on this browser; only the word `all` or `preset` is stored.
 */
const KEY_PREFIX = 'vet.design.board.preset:'

/** The role that reviews the work of the board: its first view, and the keys and lightbox buttons that decide a round. */
export const REVIEW_ROLE = 'VET Creative Lead'

/** The roles that ask for designs; every staff member is one, for the company's own work. */
const REQUESTER_ROLES = ['VET Seller', 'VET CS', 'VET HR', 'VET Staff']

/** `queue`: the open tasks of a screen where a designer takes the work nobody holds (order and video): theirs and the unheld ones. */
export type BoardPresetId = 'review' | 'mine' | 'queue' | 'requested'
export type PresetChoice = 'all' | 'preset'

/** What a screen starts from for each kind of role; `null` is the board with no view of its own. */
export interface ScreenPresets {
  lead: BoardPresetId | null
  designer: BoardPresetId
  requester: BoardPresetId | null
}

/** The board itself, and the screens that do not change it. */
export const BOARD_PRESETS: ScreenPresets = { lead: 'review', designer: 'mine', requester: 'requested' }

/**
 * The first role that matches, in this order: Creative Lead, Designer, then Seller, Customer Support, HR and Staff. A role
 * whose view the screen leaves out hands over to the next one: a Lead who is also a Designer starts as a Designer.
 */
export function presetFor(roles: readonly string[], screen: ScreenPresets = BOARD_PRESETS): BoardPresetId | null {
  if (roles.includes(REVIEW_ROLE) && screen.lead) return screen.lead
  if (roles.includes('VET Designer')) return screen.designer
  if (REQUESTER_ROLES.some((role) => roles.includes(role))) return screen.requester
  return null
}

/** One choice per screen: the board's own keeps the key it always had. */
const keyOf = (user: string, scope?: string) => KEY_PREFIX + user + (scope ? `:${scope}` : '')

export function readPresetChoice(user: string, scope?: string): PresetChoice {
  try {
    const stored = window.localStorage.getItem(keyOf(user, scope))
    if (!scope || stored === 'all' || stored === 'preset') return stored === 'all' ? 'all' : 'preset'
    // The first read of a screen takes the choice made on the board before the screens had their own, and keeps it as its own.
    const seeded = window.localStorage.getItem(keyOf(user)) === 'all' ? 'all' : 'preset'
    window.localStorage.setItem(keyOf(user, scope), seeded)
    return seeded
  } catch {
    // Storage blocked: the view of the role is the default.
    return 'preset'
  }
}

export function writePresetChoice(user: string, choice: PresetChoice, scope?: string): void {
  try {
    // A screen keeps both words: no word would read as "not chosen yet" and take the board's choice again.
    if (choice === 'all' || scope) window.localStorage.setItem(keyOf(user, scope), choice)
    else window.localStorage.removeItem(keyOf(user))
  } catch {
    // A preference that cannot be saved is not worth an error message; the next visit opens the view of the role.
  }
}
