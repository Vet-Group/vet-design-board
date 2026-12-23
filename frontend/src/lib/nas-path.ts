/** A path on the NAS a browser does not open (`core.design_order.is_nas_link`): a Windows path or an smb link. */
export const NAS_PATH = /^(?:\\\\|smb:\/\/)/i

/** The first such path among links typed one a line (or separated by spaces); null when there is none. */
export const nasPathOf = (links: string | null | undefined): string | null => (links ?? '').split(/\s+/).find((part) => NAS_PATH.test(part)) ?? null
