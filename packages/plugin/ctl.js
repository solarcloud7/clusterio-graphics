import {Command, CommandTree, CommandError} from "@clusterio/lib";
import {GraphicsCommand} from "./index.js";

export const commands = new CommandTree({name: "graphics", description: "Manage Clusterio Asset Library catalogs"});
for (const [action, help] of [["status", "Show catalog status"], ["rebuild", "Queue a complete rebuild"]]) {
  commands.add(new Command({
    definition: [action + " <pack>", help, y => y.positional("pack", {type: "number", describe: "Mod pack ID"})],
    handler: async ({pack}, ctl) => {
      if (!Number.isSafeInteger(pack)) throw new CommandError("Expected a numeric pack ID");
      const result = await ctl.send(new GraphicsCommand(action, pack));
      ctl.output.result(result, () => console.log(JSON.stringify(result, null, 2)));
    },
  }));
}

export default async function({hooks, plugin}) {
  hooks.addCommands.attach(plugin.name, async root => { root.add(commands); });
}
