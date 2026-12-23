import {buffer} from "node:stream/consumers";
import {ZipFile} from "yazl";

// Generated with the Clusterio 2.1.2 public ModPack serializer. The controller
// suite checks both values against the installed serializer on every run.
export const startupKey = "sample-replace-icon";
export function settings(value) {
  const base64 = value
    ? "AgABABkAAAAABQADAAAAAAdzdGFydHVwBQABAAAAABNzYW1wbGUtcmVwbGFjZS1pY29uBQABAAAAAAV2YWx1ZQEAAQAOcnVudGltZS1nbG9iYWwFAAAAAAAAEHJ1bnRpbWUtcGVyLXVzZXIFAAAAAAA="
    : "AgABABkAAAAABQADAAAAAAdzdGFydHVwBQABAAAAABNzYW1wbGUtcmVwbGFjZS1pY29uBQABAAAAAAV2YWx1ZQEAAAAOcnVudGltZS1nbG9iYWwFAAAAAAAAEHJ1bnRpbWUtcGVyLXVzZXIFAAAAAAA=";
  return Buffer.from(base64, "base64");
}

export const sample = {name: "sample", version: "1.0.0"};

// Both the offline and controller acceptance checks use this small, trusted mod.
export function sampleArchive(game, metadata = sample) {
  const zip = new ZipFile();
  const bytes = buffer(zip.outputStream);
  const add = (file, content) => zip.addBuffer(Buffer.from(content), "sample_1.0.0/" + file);
  add("info.json", JSON.stringify({...metadata, title: "Synthetic", author: "Test",
    factorio_version: game.split(".").slice(0, 2).join(".")}));
  add("settings.lua", 'data:extend({{type="bool-setting",name="' + startupKey
    + '",setting_type="startup",default_value=false}})');
  add("data.lua", 'if settings.startup["' + startupKey + '"].value then '
    + 'data.raw.item["iron-plate"].icon = data.raw.item["copper-plate"].icon end');
  zip.end();
  return bytes;
}
