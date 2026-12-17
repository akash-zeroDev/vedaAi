export function accountDestination(value?: string | null) {
  if (!value) return '/';
  try {
    const base = 'https://local.foolscap.invalid';
    const url = new URL(value, base);
    if (!value.startsWith('/') || url.origin !== base) return '/';
    if (url.pathname === '/' || url.pathname === '/create' || url.pathname.startsWith('/dashboard/') || url.pathname.startsWith('/toolkit/')) {
      return url.pathname + url.search + url.hash;
    }
  } catch {
    // Invalid return addresses use the Writing Desk.
  }
  return '/';
}
