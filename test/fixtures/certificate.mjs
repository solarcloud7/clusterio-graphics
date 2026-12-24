import {generateKeyPairSync, sign} from "node:crypto";

// Node can't make a certificate, and a key doesn't belong in Git. So write the few fields of X.509 that a test needs.
function field(tag, ...parts) {
  const body = Buffer.concat(parts), {length} = body;
  const size = length < 128 ? [length] : length < 256 ? [0x81, length] : [0x82, length >> 8, length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
}
const list = (...parts) => field(0x30, ...parts);
const id = hex => field(0x06, Buffer.from(hex, "hex"));
const time = date => field(0x17, Buffer.from(date.toISOString().replace(/^..|[-:T]|\.\d+/g, "")));

// A key and a certificate for localhost that is valid for a day.
export function certificate() {
  const {privateKey, publicKey} = generateKeyPairSync("ec", {namedCurve: "P-256"});
  const number = value => field(0x02, Buffer.from([value])), ecdsaWithSha256 = list(id("2a8648ce3d040302"));
  const name = list(field(0x31, list(id("550403"), field(0x0c, Buffer.from("Asset Library test")))));
  const day = 24 * 60 * 60_000, now = Date.now();
  const host = list(id("551d11"), field(0x04, list(field(0x82, Buffer.from("localhost")))));
  const contents = list(field(0xa0, number(2)), number(1), ecdsaWithSha256, name, list(time(new Date(now - day)), time(new Date(now + day))),
    name, publicKey.export({type: "spki", format: "der"}), field(0xa3, list(host)));
  const signature = field(0x03, Buffer.from([0]), sign("sha256", contents, privateKey));
  const bytes = list(contents, ecdsaWithSha256, signature);
  return {key: privateKey.export({type: "pkcs8", format: "pem"}),
    cert: "-----BEGIN CERTIFICATE-----\n" + bytes.toString("base64").replace(/.{64}/g, "$&\n") + "\n-----END CERTIFICATE-----\n"};
}
