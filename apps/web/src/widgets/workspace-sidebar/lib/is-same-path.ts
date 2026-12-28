function isSamePath(pathname: string | null, href: string): boolean {
  if (pathname === null) return false;
  const normalize = (value: string) =>
    value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
  return normalize(pathname) === normalize(href);
}

export { isSamePath };
