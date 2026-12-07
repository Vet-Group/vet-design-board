/**
 * The first view of the design board, by the roles of the person: a Creative Lead the tasks waiting for a decision, a
 * Designer their own work, a Seller, Customer Support, HR or other staff member the tasks they asked for. The person's last choice between that
 * view and "all" is remembered per person on this browser; only the word `all` or `preset` is stored.
 */
const KEY_PREFIX = 'vet.design.board.preset:'

/** The role that reviews the work of the board: its first view, and the keys and lightbox buttons that decide a round. */
export const REVIEW_ROLE = 'VET Creative Lead'

/** The roles that ask for designs; every staff member is one, for the company's own work. */
const REQUESTER_ROLES = ['VET Seller', 'VET CS', 'VET HR', 'VET Staff']

export type BoardPresetId = 'review' | 'mine' | 'requested'
export type PresetChoice = 'all' | 'preset'

/** The first role that matches, in this order: Creative Lead, Designer, then Seller, Customer Support, HR and Staff. */
export function presetFor(roles: readonly string[]): BoardPresetId | null {
  if (roles.includes(REVIEW_ROLE)) return 'review'
  if (roles.includes('VET Designer')) return 'mine'
  if (REQUESTER_ROLES.some((role) => roles.includes(role))) return 'requested'
  return null
}

export function readPresetChoice(user: string): PresetChoice {
  try {
    return window.localStorage.getItem(KEY_PREFIX + user) === 'all' ? 'all' : 'preset'
  } catch {
    // Storage blocked: the view of the role is the default.
    return 'preset'
  }
}

export function writePresetChoice(user: string, choice: PresetChoice): void {
  try {
    if (choice === 'all') window.localStorage.setItem(KEY_PREFIX + user, 'all')
    else window.localStorage.removeItem(KEY_PREFIX + user)
  } catch {
    // A preference that cannot be saved is not worth an error message; the next visit opens the view of the role.
  }
}
