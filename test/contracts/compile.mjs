import {resolve} from "node:path";
import ts from "typescript";

const options = {noEmit: true, strict: true, target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.NodeNext, types: ["node"]};

// Compile lines of TypeScript as one module in this folder. Returns each error with the number of its line.
export function compile(lines) {
  const file = resolve(import.meta.dirname, "generated.mts").replaceAll("\\", "/");
  const host = ts.createCompilerHost(options), {getSourceFile, fileExists} = host;
  host.fileExists = path => path === file || fileExists(path);
  host.getSourceFile = (path, ...rest) => path === file ? ts.createSourceFile(path, lines.join("\n"), ...rest) : getSourceFile(path, ...rest);
  return ts.getPreEmitDiagnostics(ts.createProgram([file], options, host)).map(({file: source, start, messageText}) => ({
    line: source?.fileName === file ? source.getLineAndCharacterOfPosition(start).line : undefined,
    message: ts.flattenDiagnosticMessageText(messageText, " "),
  }));
}

// The names that a type file exports. `type` says whether it is one, with its number of parameters.
export function exported(path) {
  const program = ts.createProgram([path], options), checker = program.getTypeChecker();
  return checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(path))).map(symbol => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return {name: symbol.name, type: !!(target.flags & ts.SymbolFlags.Type), parameters: target.declarations[0].typeParameters?.length ?? 0};
  });
}

// Write a real value as TypeScript source. The compiler then reports each member that is missing, wrong or untyped.
function literal(value) {
  if (typeof value === "function" || Buffer.isBuffer(value)) return "null as any";
  if (Array.isArray(value)) return "[" + value.map(literal).join(", ") + "]";
  if (value === null || typeof value !== "object") return String(JSON.stringify(value));
  return "{" + Object.entries(value).map(([key, item]) => JSON.stringify(key) + ": " + literal(item)).join(", ") + "}";
}

// Each row is the name of a type and a value that has to fit it.
export function problems(rows) {
  const lines = rows.map(([type, value], i) => `export const value${i}: ${type} = ${literal(value)};`);
  return compile(['import type * as library from "@solarcloud7/clusterio-asset-library";', ...lines])
    .map(({line, message}) => (rows[line - 1]?.[0] ?? "") + ": " + message);
}
