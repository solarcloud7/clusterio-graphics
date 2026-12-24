import {syncBuiltinESMExports} from "node:module";

// An error like the ones of the system, which name the file in their message.
export const fault = (code, syscall, path) => Object.assign(new Error(code + ": failed, " + syscall + " '" + path + "'"), {code, syscall, path});

// Replace a function of Node for every module, until the returned function is called or the test ends.
export function replace(t, owner, name, method) {
  const {mock} = t.mock.method(owner, name, method);
  syncBuiltinESMExports();
  const restore = () => { mock.restore(); syncBuiltinESMExports(); };
  t.after(restore);
  return restore;
}

// Let one function fail for the files that `matches` accepts.
export function failing(t, owner, name, matches, code) {
  const real = owner[name];
  return replace(t, owner, name, async (file, ...rest) => {
    if (matches(String(file).replaceAll("\\", "/"))) throw fault(code, name, file);
    return real(file, ...rest);
  });
}
