/** A cell for a spreadsheet: quoted when it must be, and never run as a formula. */
export const csvCell = (v: string): string => { const s = /^[=+\-@\t]/.test(v) ? `'${v}` : v; return /[",;\n\r\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
