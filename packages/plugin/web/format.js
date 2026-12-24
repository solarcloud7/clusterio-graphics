export const count = value => value.toLocaleString("en-US");
export const plural = (value, one, many = one + "s") => count(value) + " " + (value === 1 ? one : many);

export function bytes(size) {
  const exact = plural(size, "byte");
  if (size < 1024) return exact;
  const [value, unit] = size < 1024 ** 2 ? [size / 1024, "KiB"] : [size / 1024 ** 2, "MiB"];
  return value.toFixed(1) + " " + unit + " (" + exact + ")";
}

export function megabytes(size) {
  return size < 1000 ** 3 ? Math.round(size / 1000 ** 2) + " MB" : (size / 1000 ** 3).toFixed(2) + " GB";
}

export const marks = {passed: "✓", failed: "✕", untested: "–", pending: "…"};
export const stateNames = {passed: "Passed", failed: "Failed", untested: "Untested", pending: "Checking"};
