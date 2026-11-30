// Call at the user action boundary, before changing a draft, selection, or saved data.
export function confirmDelete(action: string, target?: string | number): boolean {
  return window.confirm(target === undefined ? `${action}?` : `${action} · ${target}?`);
}
