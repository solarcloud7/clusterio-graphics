// Started by the Clusterio plugin. The parent sends its options over the private process channel, so no
// token appears on a command line. The library only answers this computer and stops with its parent.
import {listen, openService} from "../src/index.js";
import {describe} from "../src/refusal.js";

process.once("message", async ({service, credentials}) => {
  let api, server;
  const stop = async () => {
    void server?.close();
    await api?.close();
    process.exit();
  };
  process.once("disconnect", stop);
  process.once("SIGTERM", stop);
  try {
    api = await openService({prepareIcons: true, ...service, program: "embedded.js"});
    server = await listen(api, {...credentials, host: "127.0.0.1", port: 0});
    process.send({url: server.url});
  } catch (error) {
    process.send({error: describe(error)}, () => process.exit(1));
  }
});
