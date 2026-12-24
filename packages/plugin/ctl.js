import {Command, CommandTree, CommandError} from "@clusterio/lib";
import {LibraryCommand} from "./index.js";

export const commands = new CommandTree({name: "asset-library", description: "Manage Clusterio Asset Library"});
for (const [action, help] of [["status", "Show pack coverage"], ["rebuild", "Reconcile the selected pack"]]) {
  commands.add(new Command({
    definition: [action + " <pack>", help, y => y.positional("pack", {type: "number", describe: "Mod pack ID"})],
    handler: async ({pack}, ctl) => {
      if (!Number.isSafeInteger(pack)) throw new CommandError("Expected a numeric pack ID");
      const result = await ctl.send(new LibraryCommand(action, pack));
      ctl.output.result(result, () => console.log(JSON.stringify(result, null, 2)));
    },
  }));
}

export default async function({hooks, plugin}) {
  hooks.addCommands.attach(plugin.name, async root => { root.add(commands); });
}
